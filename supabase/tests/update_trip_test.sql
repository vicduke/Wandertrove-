-- Checks update_trip. Run after 0001 and 0002. Everything is rolled back at the end.
begin;

create function pg_temp.expect(label text, ok boolean) returns void language plpgsql as $$
begin raise notice '% : %', case when ok then 'PASS' else 'FAIL' end, label; end $$;
create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid)::text, true);
  execute 'set local role authenticated';
end $$;

reset role;
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '{"username":"amy","display_name":"Amy"}'),
  ('00000000-0000-0000-0000-00000000000b', '{"username":"bob","display_name":"Bob"}');

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.create_trip('Old name', 'Nairobi', '2027-01-01', '2027-01-03', null, false,
  '[{"name":"A","type":"food"},{"name":"B","type":"fuel"},{"name":"C","type":"sleep"}]') as trip_id \gset
select set_config('t.trip', :'trip_id', true);

select public.update_trip(:'trip_id', 'New name', 'Mombasa', '2027-02-01', '2027-02-05', 'hello', true,
  '[{"name":"C","type":"sleep"},{"name":"D","type":"sight"}]');
select pg_temp.expect('trip fields updated', (select name = 'New name' and start_date = '2027-02-01' and notes = 'hello' and is_public from public.trips));
select pg_temp.expect('location changed', (select l.name from public.trips t join public.locations l on l.id = t.location_id) = 'Mombasa');
select pg_temp.expect('stops replaced and re-ordered', (select string_agg(name, ',' order by position) from public.stop_points) = 'C,D');
select pg_temp.expect('no leftover stops', (select count(*) from public.stop_points) = 2);

-- a bad stop type rolls the whole edit back
savepoint s1;
do $$ begin
  perform public.update_trip(current_setting('t.trip')::uuid, 'Should not stick', 'Mombasa', '2027-02-01', '2027-02-05', null, true, '[{"name":"x","type":" "}]');
  raise notice 'FAIL : empty stop type accepted';
exception when check_violation then raise notice 'PASS : empty stop type rejected'; end $$;
rollback to s1;
select pg_temp.expect('failed edit changed nothing', (select name from public.trips) = 'New name' and (select count(*) from public.stop_points) = 2);

-- someone else cannot edit it, even though it is public
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
do $$ begin
  perform public.update_trip(current_setting('t.trip')::uuid, 'hacked', 'Nairobi', '2027-02-01', '2027-02-05', null, true, '[]');
  raise notice 'FAIL : other user edited the trip';
exception when insufficient_privilege then raise notice 'PASS : other user cannot edit'; end $$;
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('trip and stops untouched by the attempt', (select name from public.trips) = 'New name' and (select count(*) from public.stop_points) = 2);

rollback;
