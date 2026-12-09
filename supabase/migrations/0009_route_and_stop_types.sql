-- A start point and an end point for each trip, stop types you can type yourself,
-- and no more link on stops.

-- ========== 1. Where the trip starts and ends ==========
-- Both are optional. A point can have a name without a map position, but never half a position.
alter table public.trips
  add column start_name text check (char_length(start_name) between 1 and 255),
  add column start_lat  double precision check (start_lat between -90 and 90),
  add column start_lng  double precision check (start_lng between -180 and 180),
  add column end_name   text check (char_length(end_name) between 1 and 255),
  add column end_lat    double precision check (end_lat between -90 and 90),
  add column end_lng    double precision check (end_lng between -180 and 180),
  add constraint trips_start_position_whole check ((start_lat is null) = (start_lng is null)),
  add constraint trips_end_position_whole   check ((end_lat is null) = (end_lng is null));

-- ========== 2. Stop types: the usual ones, or your own words ==========
alter table public.stop_points drop constraint stop_points_type_check;
alter table public.stop_points add constraint stop_points_type_check check (char_length(btrim(type)) between 1 and 40);

-- ========== 3. Stops no longer carry a link ==========
alter table public.stop_points drop column url;

-- p_stops example:
--   [{"name":"Naivasha","type":"food","lat":-0.717,"lng":36.431,"stop_date":"2027-01-10","notes":"Lunch by the lake"}]
create or replace function public.replace_trip_stops(p_trip_id uuid, p_stops jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 50 then
    raise exception 'A trip can have at most 50 stops' using errcode = '23514';
  end if;

  delete from public.stop_points where trip_id = p_trip_id;

  insert into public.stop_points (trip_id, position, name, type, lat, lng, stop_date, notes)
  select p_trip_id, (s.ord - 1)::int, s.elem ->> 'name', btrim(s.elem ->> 'type'),
         (s.elem ->> 'lat')::double precision, (s.elem ->> 'lng')::double precision,
         nullif(s.elem ->> 'stop_date', '')::date, nullif(s.elem ->> 'notes', '')
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);
end $$;

-- ========== 4. Saving a trip, now with its start and end ==========
-- p_start_point / p_end_point example: {"name":"Nairobi","lat":-1.286,"lng":36.817}  (or null for none)
-- One place that writes them, used by create_trip and update_trip. Caller's permissions apply.
create function public.set_trip_route(p_trip_id uuid, p_start_point jsonb, p_end_point jsonb) returns void
language sql security invoker set search_path = '' as $$
  update public.trips
     set start_name = nullif(btrim(p_start_point ->> 'name'), ''),
         start_lat  = (p_start_point ->> 'lat')::double precision,
         start_lng  = (p_start_point ->> 'lng')::double precision,
         end_name   = nullif(btrim(p_end_point ->> 'name'), ''),
         end_lat    = (p_end_point ->> 'lat')::double precision,
         end_lng    = (p_end_point ->> 'lng')::double precision
   where id = p_trip_id
$$;

drop function public.create_trip(text, text, date, date, text, boolean, jsonb);
create function public.create_trip(
  p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]', p_start_point jsonb default null, p_end_point jsonb default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_location_id bigint;
  v_trip_id uuid;
begin
  insert into public.locations (name) values (trim(p_location))
  on conflict (lower(name)) do nothing;

  select id into v_location_id from public.locations where lower(name) = lower(trim(p_location));

  insert into public.trips (location_id, name, start_date, end_date, notes, is_public)
  values (v_location_id, p_name, p_start, p_end, p_notes, p_is_public)
  returning id into v_trip_id;

  perform public.set_trip_route(v_trip_id, p_start_point, p_end_point);
  perform public.replace_trip_stops(v_trip_id, p_stops);
  return v_trip_id;
end $$;

drop function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb, timestamptz);
create function public.update_trip(
  p_trip_id uuid, p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]', p_expected_updated_at timestamptz default null,
  p_start_point jsonb default null, p_end_point jsonb default null
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_location_id bigint;
  v_current timestamptz;
begin
  -- Lock the row so two saves at the same moment are handled one after the other.
  select updated_at into v_current from public.trips
   where id = p_trip_id and user_id = (select auth.uid()) for update;

  if not found then
    raise exception 'Trip not found or not yours' using errcode = '42501';
  end if;
  if p_expected_updated_at is not null and v_current <> p_expected_updated_at then
    raise exception 'This trip was changed somewhere else since you opened it' using errcode = 'WT409';
  end if;

  insert into public.locations (name) values (trim(p_location))
  on conflict (lower(name)) do nothing;

  select id into v_location_id from public.locations where lower(name) = lower(trim(p_location));

  update public.trips
     set location_id = v_location_id, name = p_name, start_date = p_start, end_date = p_end,
         notes = p_notes, is_public = p_is_public
   where id = p_trip_id;

  perform public.set_trip_route(p_trip_id, p_start_point, p_end_point);
  perform public.replace_trip_stops(p_trip_id, p_stops);
end $$;

-- ========== 5. Share links and copies carry the start and end too ==========
create or replace function public.get_shared_trip(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'name', t.name, 'start_date', t.start_date, 'end_date', t.end_date,
    'notes', t.notes, 'is_public', t.is_public, 'updated_at', t.updated_at,
    'start_name', t.start_name, 'start_lat', t.start_lat, 'start_lng', t.start_lng,
    'end_name', t.end_name, 'end_lat', t.end_lat, 'end_lng', t.end_lng,
    'locations', jsonb_build_object('name', l.name),
    'profiles', jsonb_build_object('username', p.username, 'display_name', p.display_name),
    'stop_points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'position', s.position, 'name', s.name, 'type', s.type, 'lat', s.lat, 'lng', s.lng,
        'stop_date', s.stop_date, 'notes', s.notes) order by s.position)
      from public.stop_points s where s.trip_id = t.id), '[]'::jsonb))
  from public.trip_shares sh
  join public.trips t on t.id = sh.trip_id
  join public.locations l on l.id = t.location_id
  join public.profiles p on p.id = t.user_id
  where sh.token = p_token
$$;

create or replace function public.copy_trip(p_trip_id uuid, p_share_token uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_src public.trips%rowtype;
  v_new uuid;
begin
  if v_uid is null then
    raise exception 'Log in to copy a trip' using errcode = '42501';
  end if;

  select t.* into v_src from public.trips t
   where t.id = p_trip_id
     and (t.is_public
          or t.user_id = v_uid
          or exists (select 1 from public.trip_shares sh where sh.trip_id = t.id and sh.token = p_share_token));
  if not found then
    raise exception 'Trip not found' using errcode = '42501';
  end if;

  insert into public.trips (user_id, location_id, name, start_date, end_date, notes, is_public,
                            start_name, start_lat, start_lng, end_name, end_lat, end_lng)
  values (v_uid, v_src.location_id, left('Copy of ' || v_src.name, 255), v_src.start_date, v_src.end_date, v_src.notes, false,
          v_src.start_name, v_src.start_lat, v_src.start_lng, v_src.end_name, v_src.end_lat, v_src.end_lng)
  returning id into v_new;

  insert into public.stop_points (trip_id, position, name, type, lat, lng, stop_date, notes)
  select v_new, position, name, type, lat, lng, stop_date, notes
  from public.stop_points where trip_id = p_trip_id;

  return v_new;
end $$;

-- ========== 6. Who may call what ==========
revoke execute on function public.set_trip_route(uuid, jsonb, jsonb) from public, anon;
revoke execute on function public.create_trip(text, text, date, date, text, boolean, jsonb, jsonb, jsonb) from public, anon;
revoke execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb, timestamptz, jsonb, jsonb) from public, anon;
grant execute on function public.set_trip_route(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.create_trip(text, text, date, date, text, boolean, jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb, timestamptz, jsonb, jsonb) to authenticated;
