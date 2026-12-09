-- Checks the security rules. Run after 0001_init.sql.
-- Works on a local Supabase database, or on plain Postgres after loading ../local_stub.sql.
-- Every line should print PASS. Everything is rolled back at the end.
begin;

create function pg_temp.expect(label text, ok boolean) returns void language plpgsql as $$
begin raise notice '% : %', case when ok then 'PASS' else 'FAIL' end, label; end $$;

create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid)::text, true);
  execute 'set local role authenticated';
end $$;

-- two users (the trigger creates their profiles)
reset role;
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '{"username":"amy","display_name":"Amy"}'),
  ('00000000-0000-0000-0000-00000000000b', '{"username":"bob","display_name":"Bob"}');
select pg_temp.expect('profiles created by trigger', (select count(*) from public.profiles) = 2);

-- Amy saves a private trip with stops
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.create_trip('Laikipia loop', 'Nanyuki', '2027-01-10', '2027-01-12', 'notes', false,
  '[{"name":"Naivasha","type":"food"},{"name":"Nanyuki","type":"sleep"}]') as trip_id \gset
select pg_temp.expect('owner reads own trip', (select count(*) from public.trips) = 1);
select pg_temp.expect('stops saved in order', (select string_agg(name, ',' order by position) from public.stop_points) = 'Naivasha,Nanyuki');

-- Bob cannot see, change or delete it
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect('other user cannot read private trip', (select count(*) from public.trips) = 0);
select pg_temp.expect('other user cannot read its stops', (select count(*) from public.stop_points) = 0);
with u as (update public.trips set name = 'hacked' returning 1) select pg_temp.expect('other user cannot update', (select count(*) from u) = 0);
with d as (delete from public.trips returning 1) select pg_temp.expect('other user cannot delete', (select count(*) from d) = 0);
select set_config('t.trip', :'trip_id', true);
savepoint s0;
do $$ begin
  insert into public.stop_points (trip_id, position, name, type) values (current_setting('t.trip')::uuid, 9, 'x', 'food');
  raise notice 'FAIL : other user added a stop to someone else''s trip';
exception when insufficient_privilege then raise notice 'PASS : other user cannot add stops to it'; end $$;
rollback to s0;

-- Amy publishes; Bob can now read it, still cannot edit
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
update public.trips set is_public = true;
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect('public trip visible to others', (select count(*) from public.trips) = 1);
select pg_temp.expect('public trip stops visible to others', (select count(*) from public.stop_points) = 2);
with u as (update public.trips set name = 'hacked' returning 1) select pg_temp.expect('others still cannot edit public trip', (select count(*) from u) = 0);

-- Anonymous visitors see only public trips and cannot write
reset role; set local role anon; select set_config('request.jwt.claims', '{}', true);
select pg_temp.expect('anon sees public trips', (select count(*) from public.trips) = 1);

-- Bad data is rejected and nothing half-saved remains
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
savepoint s1;
do $$ begin
  perform public.create_trip('bad', 'Nairobi', '2027-02-02', '2027-02-01');
  raise notice 'FAIL : end before start accepted';
exception when check_violation then raise notice 'PASS : end before start rejected'; end $$;
rollback to s1;
do $$ begin
  perform public.create_trip('bad stop', 'Nairobi', '2027-02-01', '2027-02-02', null, false, '[{"name":"x","type":" "}]');
  raise notice 'FAIL : empty stop type accepted';
exception when check_violation then raise notice 'PASS : empty stop type rejected'; end $$;
rollback to s1;
select pg_temp.expect('failed save left no trip behind', (select count(*) from public.trips where user_id = '00000000-0000-0000-0000-00000000000b') = 0);

-- Same location name in a different case is reused
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.create_trip('Second', 'NANYUKI', '2027-03-01', '2027-03-02');
select pg_temp.expect('location reused case-insensitively', (select count(*) from public.locations) = 1);

rollback;
