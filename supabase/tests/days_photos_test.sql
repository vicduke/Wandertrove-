-- Checks trips without dates, "Day 1 / Day 2" on stops, stop photos, the feed's cover photo and the map pins.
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

-- ---------- a trip without dates ----------
select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select public.create_trip('Coast idea', 'Mombasa', null, null, null, true,
  '[{"name":"Diani","type":"sight","lat":-4.28,"lng":39.59,"day":1,"photos":["00000000-0000-0000-0000-00000000000a/11111111-1111-1111-1111-111111111111.jpg","00000000-0000-0000-0000-00000000000a/22222222-2222-2222-2222-222222222222.webp"]},
    {"name":"Fort Jesus","type":"sight","day":3}]') as idea_id \gset
select pg_temp.expect('a trip can be saved without dates', (select start_date is null and end_date is null from public.trips where id = :'idea_id'));
select pg_temp.expect('stops keep their day number', (select array_agg(day_number order by position) = '{1,3}' from public.stop_points where trip_id = :'idea_id'));
select pg_temp.expect('photos are kept in order', (select cardinality(photos) = 2 and photos[2] like '%.webp' from public.stop_points where name = 'Diani'));
select pg_temp.expect('a stop without photos has none', (select photos = '{}' from public.stop_points where name = 'Fort Jesus'));

do $$ begin
  perform public.create_trip('Half dated', 'Mombasa', '2027-01-10', null);
  raise notice 'FAIL : a trip with only a start date was saved';
exception when check_violation then raise notice 'PASS : dates are both or neither'; end $$;
do $$ begin
  perform public.create_trip('Bad day', 'Mombasa', null, null, null, false, '[{"name":"x","type":"food","day":0}]');
  raise notice 'FAIL : day 0 was saved';
exception when check_violation then raise notice 'PASS : day numbers start at 1'; end $$;
do $$ begin
  perform public.create_trip('Bad photo', 'Mombasa', null, null, null, false, '[{"name":"x","type":"food","photos":["https://evil.example/x.jpg"]}]');
  raise notice 'FAIL : a photo outside our storage was saved';
exception when check_violation then raise notice 'PASS : photos must be paths in our own storage'; end $$;
do $$ begin
  perform public.create_trip('Many photos', 'Mombasa', null, null, null, false,
    jsonb_build_array(jsonb_build_object('name', 'x', 'type', 'food', 'photos',
      (select jsonb_agg('00000000-0000-0000-0000-00000000000a/11111111-1111-1111-1111-11111111111' || n || '.jpg') from generate_series(1, 7) n))));
  raise notice 'FAIL : 7 photos on one stop were saved';
exception when check_violation then raise notice 'PASS : at most 6 photos per stop'; end $$;

-- ---------- the feed and the map ----------
select pg_temp.expect('the feed gives the cover photo and the number of days',
  (select cover_photo like '%11111111.jpg' and day_count = 3 and start_date is null from public.search_public_trips('Coast')));
select pg_temp.expect('a date filter leaves undated trips out', (select count(*) = 0 from public.search_public_trips('Coast', 'newest', '2027-01-01', '2027-12-31')));
select public.create_trip('Private drive', 'Nakuru', '2027-01-10', '2027-01-12', null, false, '[]', '{"name":"Nairobi","lat":-1.286,"lng":36.817}') as private_id \gset
select public.create_trip('No pins', 'Nakuru', null, null, null, true, '[{"name":"x","type":"food"}]');
select pg_temp.expect('my map shows my trips that are on the map', (select count(*) = 2 from public.trip_map_pins(true)));
select pg_temp.expect('a pin uses the start point, else the first stop on the map',
  (select bool_and(case name when 'Private drive' then lat = -1.286 else lat = -4.28 end) from public.trip_map_pins(true)));

reset role; select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect('the public map shows only public trips', (select array_agg(name) = '{Coast idea}' from public.trip_map_pins()));
select pg_temp.expect('my map is empty when I have no trips', (select count(*) = 0 from public.trip_map_pins(true)));
select public.copy_trip(:'idea_id') as copy_id \gset
select pg_temp.expect('a copy of someone else''s trip keeps the days but not their photos',
  (select bool_and(photos = '{}') and max(day_number) = 3 from public.stop_points where trip_id = :'copy_id'));

reset role; select set_config('request.jwt.claims', '', true); set local role anon;
select pg_temp.expect('visitors can see the public map', (select count(*) = 1 from public.trip_map_pins()));
select pg_temp.expect('visitors asking for "mine" get nothing', (select count(*) = 0 from public.trip_map_pins(true)));

rollback;
