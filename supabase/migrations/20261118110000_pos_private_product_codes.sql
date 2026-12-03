-- Deploy the storefront's explicit product projection before applying this
-- migration. Wildcard selects on products will require access to barcode.
do $$
declare
  v_columns text;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum)
    into v_columns
    from pg_attribute
    where attrelid = 'public.products'::regclass
      and attnum > 0 and not attisdropped and attname <> 'barcode';

  revoke select on table public.products from public, anon, authenticated;
  revoke select (barcode) on table public.products from public, anon, authenticated;
  execute format('grant select (%s) on public.products to anon, authenticated', v_columns);
end;
$$;

comment on column public.products.barcode is 'Internal product code (SKU), readable only through trusted server paths.';
