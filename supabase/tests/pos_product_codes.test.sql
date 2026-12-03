begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(5);
select ok(not has_column_privilege('anon', 'public.products', 'barcode', 'select'), 'anonymous readers cannot access the product code');
select ok(not has_column_privilege('authenticated', 'public.products', 'barcode', 'select'), 'signed-in customers cannot access the product code');
select ok(has_column_privilege('anon', 'public.products', 'name', 'select'), 'public product fields are still readable');
select ok(has_column_privilege('service_role', 'public.products', 'barcode', 'select'), 'trusted server can read product codes');
set local role anon;
select throws_ok('select barcode from public.products', '42501', null, 'direct anonymous code query is rejected');
reset role;

select * from finish();
rollback;
