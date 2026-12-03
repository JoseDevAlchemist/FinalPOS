begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

insert into auth.users (id, email) values
  ('bf410000-0000-4000-8000-000000000001', 'size-manager@pedigree.local'),
  ('bf410000-0000-4000-8000-000000000002', 'size-cashier@pedigree.local');
update public.pos_users set auth_user_id = 'bf410000-0000-4000-8000-000000000001'
  where id = 'a1c9f1e2-0000-4000-8000-000000000002';
update public.pos_users set auth_user_id = 'bf410000-0000-4000-8000-000000000002'
  where id = 'a1c9f1e2-0000-4000-8000-000000000001';

insert into public.products (id,name,slug,category,base_price,barcode,active,publish_to_pos,is_website_published) values
  ('bf410000-0000-4000-8000-000000000010','Size fixture','size-fixture','shoe',100,'SIZE-FIXTURE',true,true,false),
  ('bf410000-0000-4000-8000-000000000011','Hidden fixture','hidden-size-fixture','shoe',100,null,true,false,true);
insert into public.product_colors (id,product_id,color_name,color_hex,stock_quantity) values
  ('bf410000-0000-4000-8000-000000000020','bf410000-0000-4000-8000-000000000010','Tan','#a06040',3),
  ('bf410000-0000-4000-8000-000000000021','bf410000-0000-4000-8000-000000000010','Black','#000000',0),
  ('bf410000-0000-4000-8000-000000000022','bf410000-0000-4000-8000-000000000011','Other','#333333',2);

create function pg_temp.allocate(first_size integer default 1) returns uuid language sql as $$
  select public.pos_manager_enable_size_tracking(
    'bf410000-0000-4000-8000-000000000030','bf410000-0000-4000-8000-000000000010',
    jsonb_build_array(
      jsonb_build_object('color_id','bf410000-0000-4000-8000-000000000020','size_system','EU','size_label','40','stock_quantity',first_size),
      '{"color_id":"bf410000-0000-4000-8000-000000000020","size_system":"EU","size_label":"41","stock_quantity":2}'::jsonb,
      '{"color_id":"bf410000-0000-4000-8000-000000000021","size_system":"EU","size_label":"40","stock_quantity":0}'::jsonb
    )
  )
$$;

create function pg_temp.cart(p_label text, p_color uuid default 'bf410000-0000-4000-8000-000000000020')
returns jsonb language sql as $$
  select jsonb_build_object('product_id','bf410000-0000-4000-8000-000000000010',
    'color_id',p_color,'size_id',s.id,'quantity',1,'price_at_sale',100)
  from (select 1) fixture left join public.product_color_sizes s
    on s.color_id=p_color and s.size_label=p_label;
$$;

create function pg_temp.sale(p_id uuid, p_cart jsonb, p_total integer default 100)
returns boolean language sql as $$
  select public.pos_record_sale(p_id,'a1c9f1e2-0000-4000-8000-000000000002',p_total,'cash',p_total,p_cart)
$$;

select ok(not has_table_privilege('service_role','public.product_color_sizes','update'), 'shared service writes use RPCs');
select ok(not has_function_privilege('authenticated','public.pos_change_variant_stock(uuid,uuid,uuid,integer,boolean)','execute'),
  'staff cannot bypass the movement ledger');
select throws_ok($$insert into public.products(name,slug,category,base_price,barcode)
  values('Duplicate','size-fixture-copy','shoe',100,'SIZE-FIXTURE')$$, '23505', null, 'the internal code is unique');

select set_config('request.jwt.claim.sub','bf410000-0000-4000-8000-000000000002',true);
set local role authenticated;
select throws_ok($$select pg_temp.allocate()$$,'42501','not_authorized','cashier cannot allocate stock');
reset role;
select set_config('request.jwt.claim.sub','bf410000-0000-4000-8000-000000000001',true);
set local role authenticated;
select throws_ok($$select pg_temp.allocate(2)$$,'23514','size_stock_reconciliation_required','incorrect allocation rolls back');
select is(pg_temp.allocate(),'bf410000-0000-4000-8000-000000000010'::uuid,'correct allocation can reuse the rejected UUID');
select is(pg_temp.allocate(),'bf410000-0000-4000-8000-000000000010'::uuid,'exact allocation replay is idempotent');
select is((select count(*)::int from product_color_sizes where color_id in ('bf410000-0000-4000-8000-000000000020','bf410000-0000-4000-8000-000000000021')),3,'zero-count size is retained without duplicates');
select is((select stock_quantity from products where id='bf410000-0000-4000-8000-000000000010'),3,'allocation preserves physical stock');
select throws_ok($$select public.pos_manager_adjust_stock('bf410000-0000-4000-8000-000000000031',
  'bf410000-0000-4000-8000-000000000010','bf410000-0000-4000-8000-000000000020',1,'Ambiguous')$$,
  '23514','size_stock_requires_size_id','legacy adjustment cannot alter a sized colour');
select throws_ok($$select pg_temp.sale('bf410000-0000-4000-8000-000000000032',
  jsonb_build_array(pg_temp.cart('40'),pg_temp.cart('40','bf410000-0000-4000-8000-000000000021')),200)$$,
  '23514','insufficient_stock:Size fixture','a zero-stock sibling cancels the transaction');
select is((select stock_quantity from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020' and size_label='40'),1,
  'rollback restores the first size after the second line fails');
select ok(pg_temp.sale('bf410000-0000-4000-8000-000000000032',jsonb_build_array(pg_temp.cart('40'),pg_temp.cart('41')),200),
  'same colour, two sizes can be purchased in one sale');
select ok(not pg_temp.sale('bf410000-0000-4000-8000-000000000032',jsonb_build_array(pg_temp.cart('40'),pg_temp.cart('41')),200),
  'cash replay leaves stock unchanged');
select is(pg_temp.allocate(),'bf410000-0000-4000-8000-000000000010'::uuid,'replaying the opening allocation after a sale never reapplies stock');
select is((select stock_quantity from products where id='bf410000-0000-4000-8000-000000000010'),1,'size deltas project to the product once');

create function pg_temp.return_one() returns uuid language sql as $$
  select public.pos_process_return('bf410000-0000-4000-8000-000000000033',s.id,'Fixture return',
    jsonb_build_array(jsonb_build_object('sale_item_id',i.id,'quantity',1)))
  from public.pos_sales s join public.pos_sale_items i on i.sale_id=s.id
  where s.client_uuid='bf410000-0000-4000-8000-000000000032' and i.size_label='40'
$$;
select ok(pg_temp.return_one() is not null,'return restores the original size');
select is(pg_temp.return_one(),(select id from pos_returns where client_uuid='bf410000-0000-4000-8000-000000000033'),'return replay finds the persisted return');
select is((select stock_quantity from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020' and size_label='40'),1,
  'size 40 returns once');
select is((select stock_quantity from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020' and size_label='41'),1,
  'size 41 stays unchanged by the return');

create function pg_temp.adjust_one() returns integer language sql as $$
  select public.pos_manager_adjust_size_stock('bf410000-0000-4000-8000-000000000034',
    'bf410000-0000-4000-8000-000000000010',s.color_id,s.id,3,'Fixture stock')
  from public.product_color_sizes s where s.color_id='bf410000-0000-4000-8000-000000000021'
$$;
select is(pg_temp.adjust_one(),3,'a zero-stock size accepts a positive adjustment');
select is(pg_temp.adjust_one(),3,'adjustment replay returns the original result');
select is((select count(*)::int from pos_stock_adjustments where reference_uuid='bf410000-0000-4000-8000-000000000034'
  and size_label='40' and quantity_before=0 and quantity_after=3),1,'adjustment audit records the exact size and balance');
select lives_ok($$select public.pos_prepare_mpesa_sale('bf410000-0000-4000-8000-000000000035',200,
  jsonb_build_array(pg_temp.cart('40'),pg_temp.cart('41')))$$,'M-Pesa inventory snapshot accepts two sizes');
select lives_ok($$select public.pos_prepare_mpesa_sale('bf410000-0000-4000-8000-000000000035',200,
  jsonb_build_array(pg_temp.cart('41'),pg_temp.cart('40')))$$,'M-Pesa snapshot replay canonicalizes size order');
select lives_ok($$select public.pos_prepare_card_sale('bf410000-0000-4000-8000-000000000036',200,
  jsonb_build_array(pg_temp.cart('40'),pg_temp.cart('41')))$$,'card inventory snapshot accepts two sizes');
select lives_ok($$select public.pos_mark_card_opened('bf410000-0000-4000-8000-000000000036')$$,'open the synthetic card draft');
reset role;

select throws_ok($$delete from public.product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020' and size_label='40'$$,
  '23503',null,'sale history protects the size foreign key');
select throws_ok($$delete from public.product_colors where id='bf410000-0000-4000-8000-000000000020'$$,
  null,null,'size inventory protects the original colour UUID');
select is((select stock_quantity from product_colors where id='bf410000-0000-4000-8000-000000000020'),2,
  'size balances project once to their original colour');
select is((select stock_quantity from products where id='bf410000-0000-4000-8000-000000000010'),5,
  'the product total equals both colour projections');

set local role anon;
select is((select count(*)::int from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020'),0,
  'website drafts hide sizes from anonymous readers');
reset role;
update public.products set is_website_published=true where id='bf410000-0000-4000-8000-000000000010';
set local role anon;
select is((select count(*)::int from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000020'),2,
  'published active products expose their sellable sizes');
reset role;
select ok((select publish_to_pos from products where id='bf410000-0000-4000-8000-000000000010'),
  'website publication leaves the POS visibility flag intact');

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.pos_finalize_card('bf410000-0000-4000-8000-000000000036','910001',
  'POS-CARD-bf410000-0000-4000-8000-000000000036',200),'completed','verified test card commits both sizes');
select is(public.pos_finalize_card('bf410000-0000-4000-8000-000000000036','910001',
  'POS-CARD-bf410000-0000-4000-8000-000000000036',200),'completed','verified card retry commits no extra stock');
reset role;
select is((select count(*)::int from pos_sale_items where sale_id='bf410000-0000-4000-8000-000000000036'
  and size_system='EU' and size_label in ('40','41')),2,'card sale persists size snapshots');
select is((select stock_quantity from products where id='bf410000-0000-4000-8000-000000000010'),3,
  'only the two captured size units left inventory');


select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
select is(public.pos_manager_save_size('bf410000-0000-4000-8000-000000000037',
  'bf410000-0000-4000-8000-000000000010','bf410000-0000-4000-8000-000000000020','EU','40',true),
  (pg_temp.cart('40')->>'size_id')::uuid,'archiving a sold size keeps its historical UUID');
select is((select count(*)::int from pos_sale_items where sale_id='bf410000-0000-4000-8000-000000000036' and size_label='40'),
  1,'archiving leaves the sale snapshot intact');
reset role;

set local role authenticated;
select lives_ok($$select public.pos_prepare_mpesa_sale('bf410000-0000-4000-8000-000000000038',100,
  jsonb_build_array(pg_temp.cart('40','bf410000-0000-4000-8000-000000000021')))$$,'prepare a separate sized M-Pesa draft');
reset role;
insert into public.pos_mpesa_transactions(
  id,sale_id,merchant_request_id,checkout_request_id,phone_number,amount,status,callback_token_hash,
  callback_checkout_id,callback_merchant_id,callback_result_code,callback_amount,callback_phone,callback_receipt)
values ('bf410000-0000-4000-8000-000000000039','bf410000-0000-4000-8000-000000000038',
  'size-fixture-merchant','size-fixture-checkout','254700000001',100,'pending',repeat('a',64),
  'size-fixture-checkout','size-fixture-merchant',0,100,'254700000001','SIZEFIX001');
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.pos_apply_mpesa_callback('bf410000-0000-4000-8000-000000000039',0),'success',
  'synthetic verified M-Pesa evidence commits the captured size');
select is(public.pos_apply_mpesa_callback('bf410000-0000-4000-8000-000000000039',0),'success',
  'M-Pesa verification retry commits no extra stock');
reset role;
select is((select stock_quantity from product_color_sizes where color_id='bf410000-0000-4000-8000-000000000021'),2,
  'M-Pesa decrements only the captured size once');
select is((select size_label from pos_sale_items where sale_id='bf410000-0000-4000-8000-000000000038'), '40',
  'M-Pesa history keeps the size label');

select results_eq(
  $$select c.color_name,s.size_label,s.stock_quantity
    from public.product_color_sizes s join public.product_colors c on c.id=s.color_id
    where c.product_id='bf410000-0000-4000-8000-000000000010'
    order by c.color_name,s.size_label$$,
  $$values ('Black'::text,'40'::text,2),('Tan','40',0),('Tan','41',0)$$,
  'final balances include the sold-out archived size and untouched sibling identity');
select results_eq(
  $$select color_name,stock_quantity from public.product_colors
    where product_id='bf410000-0000-4000-8000-000000000010' order by color_name$$,
  $$values ('Black'::text,2),('Tan',0)$$,
  'final colour totals match their size balances');
select is((select stock_quantity from public.products where id='bf410000-0000-4000-8000-000000000010'),
  2,'final product total equals the two colour totals');
select ok(exists (
  select 1 from public.pos_return_items r
  join public.pos_sale_items i on i.id=r.sale_item_id
  join public.pos_returns ret on ret.id=r.return_id
  join public.stock_movements m on m.reference_uuid=ret.id and m.size_id=r.size_id
  where ret.client_uuid='bf410000-0000-4000-8000-000000000033'
    and (r.color_id,r.size_id,r.size_system,r.size_label) = (i.color_id,i.size_id,i.size_system,i.size_label)
    and (m.color_id,m.size_system,m.size_label,m.delta,m.quantity_after) = (i.color_id,i.size_system,i.size_label,1,1)
), 'return line and movement retain the original sale variant and post-return balance');
select ok(exists (
  select 1 from public.pos_stock_adjustments a join public.stock_movements m on m.id=a.stock_movement_id
  where a.reference_uuid='bf410000-0000-4000-8000-000000000034'
    and (a.color_id,a.size_id,a.size_system,a.size_label) = (m.color_id,m.size_id,m.size_system,m.size_label)
    and a.color_id='bf410000-0000-4000-8000-000000000021'
    and a.delta=3 and a.quantity_after=3 and m.quantity_after=3
), 'adjustment audit preserves the exact movement and size despite later sales');

select * from finish();
rollback;
