-- POS web-orders page: reads, status changes and cancellation by POS staff.
--
-- FOR REVIEW. Not applied to any database. Install after
-- 20261117110000_pos_realtime_orders.sql. Install the storefront's
-- docs/sql/website-cancel-order.review.sql first if cancellation must release
-- reserved stock: pos_cancel_web_order delegates to website_cancel_order when it
-- exists and otherwise only records the cancellation.
--
-- Checked against the live schema (read-only catalog queries, 2026-12-18):
--   * orders.status allows pending_payment, paid, preparing, ready_for_delivery,
--     out_for_delivery, delivered, cancelled. There is no "collected" status;
--     the storefront and this POS show a picked-up `delivered` as Collected.
--   * orders has no updated_by column. order_status_history has no staff id.
--   * "POS staff read incoming web orders" covers only pending, pending_payment
--     and awaiting_payment. Staff can currently see later statuses only through
--     the storefront's legacy "Admins read all orders" policy (USING true).
--   * The legacy "Admins update orders" policy (USING true, WITH CHECK true)
--     lets ANY authenticated user update any column of any order. This file
--     blocks that for POS logins; dropping it for everyone else is a storefront
--     decision (its admin uses the service role and does not need it).
--   * website_cancel_order and its keep-cancelled trigger are not installed.
--
-- Design: POS staff never UPDATE orders directly. An UPDATE policy for active
-- staff would let any staff login, holding the short-lived JWT that the
-- Realtime bridge gives the browser, rewrite totals or payment status. Status
-- changes go through the two RPCs below, which check the staff row, lock the
-- order, allow only the next forward step, and record who and when.
begin;

-- Who changed it. `updated_at` (existing trigger) and the history row's
-- created_at record when. updated_by is the POS staff member behind the latest
-- POS status change; storefront writes leave it as it was.
alter table public.orders
  add column if not exists updated_by uuid references public.pos_users(id) on delete set null;
alter table public.order_status_history
  add column if not exists changed_by_staff_id uuid references public.pos_users(id) on delete set null;

-- Reads: every status for active cashiers and managers. Same name, so the
-- earlier pending-only version is replaced rather than left alongside.
drop policy if exists "POS staff read incoming web orders" on public.orders;
create policy "POS staff read incoming web orders"
on public.orders for select to authenticated
using (
  exists (
    select 1 from public.pos_users
    where auth_user_id = (select auth.uid()) and active and role in ('cashier', 'manager')
  )
);

drop policy if exists "POS staff read web order items" on public.order_items;
create policy "POS staff read web order items"
on public.order_items for select to authenticated
using (
  exists (
    select 1 from public.pos_users
    where auth_user_id = (select auth.uid()) and active and role in ('cashier', 'manager')
  )
);

-- Disabled POS logins cannot read line items through legacy broad policies.
drop policy if exists "POS order item reads require active staff" on public.order_items;
create policy "POS order item reads require active staff"
on public.order_items as restrictive for select to authenticated
using (
  not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid()))
  or exists (
    select 1 from public.pos_users
    where auth_user_id = (select auth.uid()) and active and role in ('cashier', 'manager')
  )
);

-- No direct writes from any POS login, active or not: only the RPCs below.
-- Other authenticated identities keep whatever the storefront grants them.
drop policy if exists "POS logins change orders only through RPCs" on public.orders;
create policy "POS logins change orders only through RPCs"
on public.orders as restrictive for update to authenticated
using (not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid())))
with check (not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid())));

drop policy if exists "POS logins write order history only through RPCs" on public.order_status_history;
create policy "POS logins write order history only through RPCs"
on public.order_status_history as restrictive for insert to authenticated
with check (not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid())));

drop policy if exists "POS logins edit order history only through RPCs" on public.order_status_history;
create policy "POS logins edit order history only through RPCs"
on public.order_status_history as restrictive for update to authenticated
using (not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid())))
with check (not exists (select 1 from public.pos_users where auth_user_id = (select auth.uid())));

-- Mirrors nextStatus() in lib/orders/status.ts: exactly one forward step.
-- pending_payment has none; payment is confirmed by the provider, not staff.
create or replace function public.pos_web_order_next_status(p_status text, p_method text)
returns text language sql immutable set search_path = '' as $$
  select case p_status
    when 'paid' then 'preparing'
    when 'preparing' then case when p_method = 'pickup' then 'ready_for_delivery' else 'out_for_delivery' end
    when 'ready_for_delivery' then case when p_method = 'pickup' then 'delivered' else 'out_for_delivery' end
    when 'out_for_delivery' then 'delivered'
    else null
  end;
$$;
revoke all on function public.pos_web_order_next_status(text, text) from public, anon, authenticated;

-- p_from_status is the status the staff member saw. A different current status
-- means someone else moved the order: refuse rather than act on stale state.
-- Retrying a change that already committed returns without a second history row.
create or replace function public.pos_set_web_order_status(
  p_order_id uuid, p_from_status text, p_to_status text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  staff public.pos_users%rowtype;
  saved public.orders%rowtype;
begin
  select * into staff from public.pos_users
  where auth_user_id = (select auth.uid()) and active and role in ('cashier', 'manager');
  if not found then raise exception 'pos_staff_required' using errcode = '42501'; end if;

  select * into saved from public.orders where id = p_order_id for update;
  if not found then raise exception 'web_order_not_found' using errcode = 'P0002'; end if;

  if saved.status = p_to_status and saved.updated_by = staff.id then return saved.status; end if;
  if saved.status is distinct from p_from_status then
    raise exception 'web_order_status_changed' using errcode = '40001';
  end if;
  if public.pos_web_order_next_status(saved.status, saved.delivery_method) is distinct from p_to_status then
    raise exception 'web_order_transition_not_allowed' using errcode = '23514';
  end if;

  update public.orders set status = p_to_status, updated_by = staff.id where id = saved.id;
  insert into public.order_status_history (order_id, from_status, to_status, changed_by_email, changed_by_staff_id)
  values (saved.id, saved.status, p_to_status, 'pos:' || staff.name, staff.id);
  return p_to_status;
end;
$$;
revoke all on function public.pos_set_web_order_status(uuid, text, text) from public, anon;
grant execute on function public.pos_set_web_order_status(uuid, text, text) to authenticated;

-- Mirrors canCancel(): cashiers (website "worker") before preparation, managers
-- (website "owner") until the order leaves the shop. Returns false when the
-- order was already cancelled, so a retried cancel is harmless.
create or replace function public.pos_cancel_web_order(
  p_order_id uuid, p_from_status text, p_reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  staff public.pos_users%rowtype;
  saved public.orders%rowtype;
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into staff from public.pos_users
  where auth_user_id = (select auth.uid()) and active and role in ('cashier', 'manager');
  if not found then raise exception 'pos_staff_required' using errcode = '42501'; end if;
  if reason is null or length(reason) < 3 or length(reason) > 500 then
    raise exception 'web_order_cancel_reason_required' using errcode = '22023';
  end if;

  select * into saved from public.orders where id = p_order_id for update;
  if not found then raise exception 'web_order_not_found' using errcode = 'P0002'; end if;
  if saved.status = 'cancelled' then return false; end if;
  if saved.status is distinct from p_from_status then
    raise exception 'web_order_status_changed' using errcode = '40001';
  end if;
  if not (
    saved.status in ('pending_payment', 'paid')
    or (staff.role = 'manager' and saved.status in ('preparing', 'ready_for_delivery'))
  ) then
    raise exception 'web_order_cancel_ineligible' using errcode = '23514';
  end if;

  if to_regprocedure('public.website_cancel_order(uuid,text,text,text)') is not null then
    -- Releases reserved stock and writes the history row in one transaction.
    perform public.website_cancel_order(
      saved.id, 'pos:' || staff.name,
      case staff.role when 'manager' then 'owner' else 'worker' end,
      reason
    );
    update public.orders set updated_by = staff.id where id = saved.id;
    update public.order_status_history set changed_by_staff_id = staff.id
    where id = (
      select h.id from public.order_status_history h
      where h.order_id = saved.id and h.to_status = 'cancelled'
      order by h.created_at desc limit 1
    );
  else
    update public.orders set status = 'cancelled', updated_by = staff.id where id = saved.id;
    insert into public.order_status_history (order_id, from_status, to_status, changed_by_email, changed_by_staff_id, note)
    values (saved.id, saved.status, 'cancelled', 'pos:' || staff.name, staff.id, reason);
  end if;
  return true;
end;
$$;
revoke all on function public.pos_cancel_web_order(uuid, text, text) from public, anon;
grant execute on function public.pos_cancel_web_order(uuid, text, text) to authenticated;

commit;
