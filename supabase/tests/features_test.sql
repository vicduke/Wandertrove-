-- Checks stop details, safe editing, share links, copying, search and account deletion.
-- Run after all migrations. Everything is rolled back at the end.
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

-- ---------- stop details ----------
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.create_trip('Rift Valley weekend', 'Nakuru', '2027-01-10', '2027-01-12', 'private notes', false,
  '[{"name":"Naivasha","type":"food","day":2,"notes":"Lunch by the lake"},
    {"name":"Hidden_Falls 100%","type":"sight","day":"","notes":""}]', '{"name":" Nairobi ","lat":-1.286,"lng":36.817}', '{"name":"Nakuru town"}') as trip_id \gset
select set_config('t.trip', :'trip_id', true);
select pg_temp.expect('stop day and note saved',
  (select day_number = 2 and notes = 'Lunch by the lake' from public.stop_points where name = 'Naivasha'));
select pg_temp.expect('empty details are stored as nothing',
  (select day_number is null and notes is null from public.stop_points where name like 'Hidden%'));
select pg_temp.expect('start point saved with its position, end point with a name only',
  (select start_name = 'Nairobi' and start_lat = -1.286 and start_lng = 36.817 and end_name = 'Nakuru town' and end_lat is null and end_lng is null
   from public.trips where id = :'trip_id'));
do $$ begin
  perform public.create_trip('Half a pin', 'Nakuru', '2027-01-10', '2027-01-12', null, false, '[]', '{"name":"x","lat":1}');
  raise notice 'FAIL : start point with half a position accepted';
exception when check_violation then raise notice 'PASS : a start point needs a whole position or none'; end $$;
select public.create_trip('Own words', 'Nakuru', '2027-01-10', '2027-01-12', null, false, '[{"name":"Hot springs","type":" Swimming spot "}]') as custom_id \gset
select pg_temp.expect('a stop type can be typed in, and is trimmed', (select type = 'Swimming spot' from public.stop_points where trip_id = :'custom_id'));
do $$ begin
  perform public.create_trip('No type', 'Nakuru', '2027-01-10', '2027-01-12', null, false, '[{"name":"x","type":"  "}]');
  raise notice 'FAIL : empty stop type accepted';
exception when check_violation then raise notice 'PASS : a stop type cannot be empty'; end $$;
do $$ begin
  perform public.create_trip('Long type', 'Nakuru', '2027-01-10', '2027-01-12', null, false, jsonb_build_array(jsonb_build_object('name', 'x', 'type', repeat('a', 41))));
  raise notice 'FAIL : 41-character stop type accepted';
exception when check_violation then raise notice 'PASS : a stop type is at most 40 characters'; end $$;
delete from public.trips where id = :'custom_id';

-- ---------- safe editing ----------
select updated_at as loaded_at from public.trips where id = :'trip_id' \gset
select public.update_trip(:'trip_id', 'Rift Valley weekend', 'Nakuru', '2027-01-10', '2027-01-12', 'private notes', false,
  '[{"name":"Naivasha","type":"food"},{"name":"Hidden_Falls 100%","type":"sight"}]', :'loaded_at',
  '{"name":"Nairobi","lat":-1.286,"lng":36.817}', '{"name":"Nakuru town"}');
select pg_temp.expect('edit with the current version succeeds', (select updated_at > :'loaded_at' from public.trips where id = :'trip_id'));
select set_config('t.stale', :'loaded_at', true);
do $$ begin
  perform public.update_trip(current_setting('t.trip')::uuid, 'Overwritten', 'Nakuru', '2027-01-10', '2027-01-12', null, false, '[]', current_setting('t.stale')::timestamptz);
  raise notice 'FAIL : stale edit overwrote newer changes';
exception when sqlstate 'WT409' then raise notice 'PASS : stale edit refused'; end $$;
select pg_temp.expect('stale edit changed nothing', (select name = 'Rift Valley weekend' from public.trips where id = :'trip_id') and (select count(*) from public.stop_points) = 2);

-- ---------- share links ----------
insert into public.trip_shares (trip_id) values (:'trip_id');
select token as share_token from public.trip_shares where trip_id = :'trip_id' \gset
select set_config('t.token', :'share_token', true);
savepoint s1;
do $$ begin
  insert into public.trip_shares (trip_id, token) values (gen_random_uuid(), '00000000-0000-0000-0000-000000000001');
  raise notice 'FAIL : chose own share token';
exception when insufficient_privilege then raise notice 'PASS : share tokens cannot be chosen by the user'; end $$;
rollback to s1;

reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect('private trip still hidden from others', (select count(*) from public.trips) = 0);
select pg_temp.expect('others cannot read share tokens', (select count(*) from public.trip_shares) = 0);
select pg_temp.expect('link opens the trip', (select public.get_shared_trip(:'share_token') ->> 'name') = 'Rift Valley weekend');
select pg_temp.expect('link includes stops in order', (select jsonb_array_length(public.get_shared_trip(:'share_token') -> 'stop_points')) = 2);
select pg_temp.expect('link includes the start point', (select public.get_shared_trip(:'share_token') ->> 'start_name') = 'Nairobi');
select pg_temp.expect('wrong link opens nothing', public.get_shared_trip(gen_random_uuid()) is null);
savepoint s2;
do $$ begin
  insert into public.trip_shares (trip_id) values (current_setting('t.trip')::uuid);
  raise notice 'FAIL : other user created a share link';
exception when insufficient_privilege or unique_violation then raise notice 'PASS : other user cannot create a share link'; end $$;
rollback to s2;
with d as (delete from public.trip_shares returning 1) select pg_temp.expect('other user cannot turn the link off', (select count(*) from d) = 0);

reset role; set local role anon; select set_config('request.jwt.claims', '{}', true);
select pg_temp.expect('link works without logging in', (select public.get_shared_trip(:'share_token') ->> 'name') = 'Rift Valley weekend');

-- ---------- copying ----------
do $$ begin
  perform public.copy_trip(current_setting('t.trip')::uuid, current_setting('t.token')::uuid);
  raise notice 'FAIL : anonymous visitor copied a trip';
exception when insufficient_privilege then raise notice 'PASS : must be logged in to copy'; end $$;

reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
do $$ begin
  perform public.copy_trip(current_setting('t.trip')::uuid);
  raise notice 'FAIL : copied a private trip without its link';
exception when insufficient_privilege then raise notice 'PASS : cannot copy a private trip without its link'; end $$;
select public.copy_trip(:'trip_id', :'share_token') as copy_id \gset
select pg_temp.expect('copy belongs to the copier, is private and renamed',
  (select user_id = '00000000-0000-0000-0000-00000000000b' and not is_public and name = 'Copy of Rift Valley weekend' from public.trips where id = :'copy_id'));
select pg_temp.expect('copy keeps the start and end points', (select start_name = 'Nairobi' and start_lat = -1.286 and end_name = 'Nakuru town' from public.trips where id = :'copy_id'));
select pg_temp.expect('copy has the stops', (select count(*) from public.stop_points where trip_id = :'copy_id') = 2);

-- ---------- search ----------
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect('private trips are never in search', (select count(*) from public.search_public_trips('Rift')) = 0);
update public.trips set is_public = true where id = :'trip_id';
select public.create_trip('Coast run', 'Mombasa', '2027-06-01', '2027-06-05', null, true, '[]');
reset role; set local role anon; select set_config('request.jwt.claims', '{}', true);
select pg_temp.expect('search by trip name', (select count(*) from public.search_public_trips('rift valley')) = 1);
select pg_temp.expect('search by location', (select count(*) from public.search_public_trips('NAKURU')) = 1);
select pg_temp.expect('search by stop name', (select count(*) from public.search_public_trips('naivasha')) = 1);
select pg_temp.expect('wildcards are literal', (select count(*) from public.search_public_trips('%')) = 1 and (select count(*) from public.search_public_trips('Hidden_Falls')) = 1 and (select count(*) from public.search_public_trips('HiddenXFalls')) = 0);
select pg_temp.expect('empty search lists everything public, with a total', (select count(*) = 2 and min(total_count) = 2 from public.search_public_trips()));
select pg_temp.expect('date filter', (select string_agg(name, ',') from public.search_public_trips('', 'newest', '2027-05-01', null)) = 'Coast run');
select pg_temp.expect('sort by soonest start', (select string_agg(name, ',') from public.search_public_trips('', 'soonest')) = 'Rift Valley weekend,Coast run');
select pg_temp.expect('sort by latest start', (select string_agg(name, ',') from public.search_public_trips('', 'latest')) = 'Coast run,Rift Valley weekend');
select pg_temp.expect('filter by author, any case', (select count(*) from public.search_public_trips('', 'newest', null, null, 'AMY')) = 2 and (select count(*) from public.search_public_trips('', 'newest', null, null, 'bob')) = 0);
select pg_temp.expect('paging', (select count(*) = 1 and min(total_count) = 2 from public.search_public_trips('', 'newest', null, null, null, 1, 1)));

-- ---------- delete account ----------
do $$ begin
  perform public.delete_account();
  raise notice 'FAIL : anonymous delete_account ran';
exception when insufficient_privilege then raise notice 'PASS : must be logged in to delete an account'; end $$;
reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.delete_account();
reset role;
select pg_temp.expect('account, profile, trips, stops and links are gone',
  (select count(*) from auth.users where id = '00000000-0000-0000-0000-00000000000a') = 0
  and (select count(*) from public.profiles where username = 'amy') = 0
  and (select count(*) from public.trips where user_id = '00000000-0000-0000-0000-00000000000a') = 0
  and (select count(*) from public.trip_shares) = 0);
select pg_temp.expect('other people''s data is untouched', (select count(*) from public.trips where user_id = '00000000-0000-0000-0000-00000000000b') = 1);

rollback;
