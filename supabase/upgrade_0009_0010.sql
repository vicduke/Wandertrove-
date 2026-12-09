-- WanderTrove: upgrade for a database that already has migrations 0001 to 0008.
-- Paste all of this into the Supabase SQL editor and press Run. Run it once only, together with updating the app.
begin;

-- ===================== 0009_route_and_stop_types.sql =====================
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

-- ===================== 0010_days_photos_map.sql =====================
-- Trips without dates ("Day 1, Day 2" instead), photos on stops, and pins for the trips map.

-- ========== 1. Dates are optional ==========
-- A trip can be posted as an idea before (or without) picking dates. Both dates, or neither.
alter table public.trips
  alter column start_date drop not null,
  alter column end_date drop not null,
  add constraint trips_dates_both_or_neither check ((start_date is null) = (end_date is null));

-- ========== 2. Stops say "Day 1", "Day 2" instead of a calendar date ==========
alter table public.stop_points add column day_number smallint check (day_number between 1 and 366);

update public.stop_points s
   set day_number = (s.stop_date - t.start_date) + 1
  from public.trips t
 where t.id = s.trip_id and s.stop_date is not null
   and (s.stop_date - t.start_date) between 0 and 365;

alter table public.stop_points drop column stop_date;

-- ========== 3. Photos on stops ==========
-- Each photo is a file in the "trip-photos" bucket, stored as <user id>/<random id>.jpg.
-- A stop keeps the paths of up to 6 photos.
alter table public.stop_points
  add column photos text[] not null default '{}',
  add constraint stop_points_photos_max check (cardinality(photos) <= 6),
  add constraint stop_points_photos_shape check (
    array_to_string(photos, ' ') ~ '^([0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)( |$))*$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-photos', 'trip-photos', true, 3145728, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- Anyone with a photo's address can view it (the address is long and random);
-- these policies control who can upload and remove.
create policy "trip_photos_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'trip-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "trip_photos_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "trip_photos_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- p_stops example:
--   [{"name":"Naivasha","type":"food","lat":-0.717,"lng":36.431,"day":1,"notes":"Lunch by the lake","photos":["<user id>/<id>.jpg"]}]
create or replace function public.replace_trip_stops(p_trip_id uuid, p_stops jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 50 then
    raise exception 'A trip can have at most 50 stops' using errcode = '23514';
  end if;

  delete from public.stop_points where trip_id = p_trip_id;

  insert into public.stop_points (trip_id, position, name, type, lat, lng, day_number, notes, photos)
  select p_trip_id, (s.ord - 1)::int, s.elem ->> 'name', btrim(s.elem ->> 'type'),
         (s.elem ->> 'lat')::double precision, (s.elem ->> 'lng')::double precision,
         nullif(s.elem ->> 'day', '')::smallint, nullif(s.elem ->> 'notes', ''),
         coalesce((select array_agg(p.path order by p.n)
                     from jsonb_array_elements_text(case when jsonb_typeof(s.elem -> 'photos') = 'array' then s.elem -> 'photos' else '[]'::jsonb end)
                          with ordinality as p(path, n)), '{}')
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);
end $$;

-- ========== 4. Share links and copies ==========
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
        'day_number', s.day_number, 'notes', s.notes, 'photos', to_jsonb(s.photos)) order by s.position)
      from public.stop_points s where s.trip_id = t.id), '[]'::jsonb))
  from public.trip_shares sh
  join public.trips t on t.id = sh.trip_id
  join public.locations l on l.id = t.location_id
  join public.profiles p on p.id = t.user_id
  where sh.token = p_token
$$;

-- A copy keeps the route and the plan, but not the other person's photos.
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

  insert into public.stop_points (trip_id, position, name, type, lat, lng, day_number, notes, photos)
  select v_new, position, name, type, lat, lng, day_number, notes,
         case when v_src.user_id = v_uid then photos else '{}' end
  from public.stop_points where trip_id = p_trip_id;

  return v_new;
end $$;

-- ========== 5. Explore: a cover photo, how many days, and trips without dates ==========
drop function public.search_public_trips(text, text, date, date, text, integer, integer, boolean);

create function public.search_public_trips(
  p_query text default '', p_sort text default 'newest',
  p_from date default null, p_to date default null,
  p_username text default null, p_limit integer default 10, p_offset integer default 0,
  p_connections boolean default false
) returns table (
  id uuid, name text, start_date date, end_date date, location_name text,
  user_id uuid, username text, display_name text, avatar_updated_at timestamptz,
  posted_at timestamptz, notes_preview text, stop_count bigint,
  like_count bigint, comment_count bigint, liked_by_me boolean,
  cover_photo text, day_count integer, total_count bigint
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    -- % and _ are wildcards in ILIKE; escape them so they are searched for literally.
    select '%' || replace(replace(replace(trim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
           trim(coalesce(p_query, '')) = '' as is_empty
  ), found as (
    select t.id, t.name, t.start_date, t.end_date, l.name as location_name,
           t.user_id, p.username, p.display_name, p.avatar_updated_at,
           t.posted_at, left(t.notes, 280) as notes_preview,
           (select count(*) from public.stop_points s where s.trip_id = t.id) as stop_count,
           (select count(*) from public.trip_likes k where k.trip_id = t.id) as like_count,
           (select count(*) from public.trip_comments c where c.trip_id = t.id) as comment_count,
           exists (select 1 from public.trip_likes k where k.trip_id = t.id and k.user_id = auth.uid()) as liked_by_me,
           (select s.photos[1] from public.stop_points s
             where s.trip_id = t.id and cardinality(s.photos) > 0 order by s.position limit 1) as cover_photo,
           coalesce(t.end_date - t.start_date + 1,
                    (select max(s.day_number) from public.stop_points s where s.trip_id = t.id))::integer as day_count
    from public.trips t
    join public.locations l on l.id = t.location_id
    join public.profiles p on p.id = t.user_id
    cross join q
    where t.is_public
      and (q.is_empty
           or t.name ilike q.pattern
           or l.name ilike q.pattern
           or exists (select 1 from public.stop_points s where s.trip_id = t.id and s.name ilike q.pattern))
      and (p_from is null or t.end_date >= p_from)
      and (p_to is null or t.start_date <= p_to)
      and (p_username is null or lower(p.username) = lower(p_username))
      and (not coalesce(p_connections, false)
           or exists (select 1 from public.connections c
                      where c.status = 'accepted'
                        and ((c.requester_id = auth.uid() and c.addressee_id = t.user_id)
                          or (c.addressee_id = auth.uid() and c.requester_id = t.user_id))))
  )
  select f.*, count(*) over ()
  from found f
  order by
    case when p_sort = 'soonest' then f.start_date end asc nulls last,
    case when p_sort = 'latest' then f.start_date end desc nulls last,
    case when p_sort = 'popular' then f.like_count end desc,
    f.posted_at desc, f.id
  limit least(greatest(coalesce(p_limit, 10), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- ========== 6. Pins for the trips map ==========
-- One pin per trip: its start point if that is on the map, otherwise its first stop that is.
-- p_mine = true: the caller's own trips. Otherwise: public trips. Runs with the caller's permissions.
create function public.trip_map_pins(p_mine boolean default false) returns table (
  id uuid, name text, location_name text, username text, lat double precision, lng double precision, stop_count bigint
)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.name, l.name, p.username,
         coalesce(t.start_lat, fs.lat), coalesce(t.start_lng, fs.lng),
         (select count(*) from public.stop_points s where s.trip_id = t.id)
  from public.trips t
  join public.locations l on l.id = t.location_id
  join public.profiles p on p.id = t.user_id
  left join lateral (
    select s.lat, s.lng from public.stop_points s
     where s.trip_id = t.id and s.lat is not null order by s.position limit 1) fs on true
  where case when coalesce(p_mine, false) then t.user_id = auth.uid() else t.is_public end
    and coalesce(t.start_lat, fs.lat) is not null
  order by t.created_at desc
  limit 500
$$;

-- ========== 7. Who may call what ==========
revoke execute on function public.search_public_trips(text, text, date, date, text, integer, integer, boolean) from public;
grant execute on function public.search_public_trips(text, text, date, date, text, integer, integer, boolean) to anon, authenticated;
revoke execute on function public.trip_map_pins(boolean) from public;
grant execute on function public.trip_map_pins(boolean) to anon, authenticated;

commit;
