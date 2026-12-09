-- WanderTrove: complete database setup (migrations 0001 to 0010 in order).
-- Paste all of this into the Supabase SQL editor of a NEW, empty project and press Run. Run it once only.

-- ===================== 0001_init.sql =====================
-- WanderTrove: initial schema, security rules and helper functions (Postgres / Supabase)

-- ========== Tables ==========

-- Public profile info only. Email stays private in auth.users.
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null unique check (username ~ '^[A-Za-z0-9_]{3,30}$'),
  display_name text not null check (char_length(display_name) between 1 and 100),
  avatar_url   text,
  created_at   timestamptz not null default now()
);

create table public.locations (
  id         bigint generated always as identity primary key,
  name       text not null check (char_length(name) between 1 and 255),
  created_at timestamptz not null default now()
);
create unique index locations_name_lower_key on public.locations (lower(name));

create table public.trips (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  location_id bigint not null references public.locations (id),
  name        text not null check (char_length(name) between 1 and 255),
  start_date  date not null,
  end_date    date not null,
  notes       text check (char_length(notes) <= 5000),
  is_public   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (end_date >= start_date)
);
create index trips_user_id_idx on public.trips (user_id);
create index trips_public_idx  on public.trips (created_at desc) where is_public;

create table public.stop_points (
  id       bigint generated always as identity primary key,
  trip_id  uuid not null references public.trips (id) on delete cascade,
  position integer not null check (position >= 0),
  name     text not null check (char_length(name) between 1 and 255),
  type     text not null check (type in ('fuel', 'food', 'sleep', 'sight', 'other'))
);
create index stop_points_trip_id_idx on public.stop_points (trip_id, position);

-- ========== Triggers ==========

create function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger trips_set_updated_at before update on public.trips
for each row execute function public.set_updated_at();

-- Create a profile automatically when someone signs up.
-- Pass username and display_name in the sign-up call's options.data.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    new.raw_user_meta_data ->> 'username',
    coalesce(new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'username')
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ========== Row Level Security ==========

alter table public.profiles    enable row level security;
alter table public.locations   enable row level security;
alter table public.trips       enable row level security;
alter table public.stop_points enable row level security;

-- profiles: readable by everyone (needed to show trip authors); users edit only their own
create policy "profiles are public"   on public.profiles for select using (true);
create policy "edit own profile"      on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- locations: shared lookup list; signed-in users may add, nobody edits or deletes
create policy "locations are public"  on public.locations for select using (true);
create policy "add locations"         on public.locations for insert to authenticated with check (true);

-- trips: owner sees everything of theirs; everyone sees public trips
create policy "read own or public trips" on public.trips for select
  using (is_public or (select auth.uid()) = user_id);
create policy "create own trips"      on public.trips for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "update own trips"      on public.trips for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own trips"      on public.trips for delete to authenticated
  using ((select auth.uid()) = user_id);

-- stop_points: visibility follows the parent trip (the subquery is itself filtered by trips' policies)
create policy "read stops of visible trips" on public.stop_points for select
  using (exists (select 1 from public.trips t where t.id = trip_id));
create policy "write stops of own trips" on public.stop_points for all to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())))
  with check (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

-- ========== Save a trip and its stops in one transaction ==========
-- Runs with the caller's permissions (security invoker), so the policies above still apply.
-- p_stops example: [{"name":"Naivasha","type":"food"},{"name":"Nanyuki","type":"sleep"}]

create function public.create_trip(
  p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]'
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

  insert into public.stop_points (trip_id, position, name, type)
  select v_trip_id, (s.ord - 1)::int, s.elem ->> 'name', s.elem ->> 'type'
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);

  return v_trip_id;
end $$;

-- ===================== 0002_update_trip.sql =====================
-- Edit a trip and replace its stops in one transaction.
-- Runs with the caller's permissions (security invoker), so Row Level Security still applies:
-- anyone but the owner changes zero rows and gets an error.

create function public.update_trip(
  p_trip_id uuid, p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]'
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_location_id bigint;
begin
  insert into public.locations (name) values (trim(p_location))
  on conflict (lower(name)) do nothing;

  select id into v_location_id from public.locations where lower(name) = lower(trim(p_location));

  update public.trips
     set location_id = v_location_id, name = p_name, start_date = p_start, end_date = p_end,
         notes = p_notes, is_public = p_is_public
   where id = p_trip_id;

  if not found then
    raise exception 'Trip not found or not yours' using errcode = '42501';
  end if;

  delete from public.stop_points where trip_id = p_trip_id;

  insert into public.stop_points (trip_id, position, name, type)
  select p_trip_id, (s.ord - 1)::int, s.elem ->> 'name', s.elem ->> 'type'
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);
end $$;

-- ===================== 0003_avatars.sql =====================
-- Avatars: a public Storage bucket where each user may write only inside their own folder,
-- plus a rule that profiles.avatar_url must be an https link.

alter table public.profiles
  add constraint profiles_avatar_url_https check (avatar_url is null or avatar_url ~ '^https://');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- Files are stored as <user id>/avatar.webp. Anyone can view them through the public URL;
-- these policies control who can upload, replace and remove.
create policy "avatars_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ===================== 0004_explicit_grants.sql =====================
-- Explicit, minimal table and function permissions for the API roles.
-- Row Level Security still decides which rows each person can touch; these grants only decide
-- which operations are possible at all. Being explicit means the app keeps working even if
-- Supabase stops granting access to new tables automatically.

grant usage on schema public to anon, authenticated;

-- Visitors who are not logged in: read-only (RLS limits this to public trips).
grant select on public.profiles, public.locations, public.trips, public.stop_points to anon;

-- Logged-in users
grant select on public.profiles, public.locations, public.trips, public.stop_points to authenticated;
grant update (username, display_name, avatar_url) on public.profiles to authenticated;
grant insert on public.locations to authenticated;
grant insert, update, delete on public.trips, public.stop_points to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Functions: only logged-in users may save or edit trips; nobody calls the sign-up trigger directly.
revoke execute on function public.create_trip(text, text, date, date, text, boolean, jsonb) from public, anon;
revoke execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb) from public, anon;
grant execute on function public.create_trip(text, text, date, date, text, boolean, jsonb) to authenticated;
grant execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ===================== 0005_stop_coordinates_and_hardening.sql =====================
-- Phase 5: coordinates for the stop map, plus three small hardening fixes.

-- ========== 1. Optional coordinates on stops ==========
-- Both empty (stop is not on the map) or both set and inside the valid range.
alter table public.stop_points
  add column lat double precision,
  add column lng double precision,
  add constraint stop_points_coords_valid check (
    (lat is null and lng is null)
    or (lat is not null and lng is not null and lat between -90 and 90 and lng between -180 and 180)
  );

-- ========== 2. Save and edit functions: store coordinates, cap the number of stops ==========
-- Same signatures as before, so the permissions from 0004 still apply.
-- p_stops example: [{"name":"Naivasha","type":"food","lat":-0.717,"lng":36.431},{"name":"Nanyuki","type":"sleep"}]

create or replace function public.create_trip(
  p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_location_id bigint;
  v_trip_id uuid;
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 50 then
    raise exception 'A trip can have at most 50 stops' using errcode = '23514';
  end if;

  insert into public.locations (name) values (trim(p_location))
  on conflict (lower(name)) do nothing;

  select id into v_location_id from public.locations where lower(name) = lower(trim(p_location));

  insert into public.trips (location_id, name, start_date, end_date, notes, is_public)
  values (v_location_id, p_name, p_start, p_end, p_notes, p_is_public)
  returning id into v_trip_id;

  insert into public.stop_points (trip_id, position, name, type, lat, lng)
  select v_trip_id, (s.ord - 1)::int, s.elem ->> 'name', s.elem ->> 'type',
         (s.elem ->> 'lat')::double precision, (s.elem ->> 'lng')::double precision
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);

  return v_trip_id;
end $$;

create or replace function public.update_trip(
  p_trip_id uuid, p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]'
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_location_id bigint;
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 50 then
    raise exception 'A trip can have at most 50 stops' using errcode = '23514';
  end if;

  insert into public.locations (name) values (trim(p_location))
  on conflict (lower(name)) do nothing;

  select id into v_location_id from public.locations where lower(name) = lower(trim(p_location));

  update public.trips
     set location_id = v_location_id, name = p_name, start_date = p_start, end_date = p_end,
         notes = p_notes, is_public = p_is_public
   where id = p_trip_id;

  if not found then
    raise exception 'Trip not found or not yours' using errcode = '42501';
  end if;

  delete from public.stop_points where trip_id = p_trip_id;

  insert into public.stop_points (trip_id, position, name, type, lat, lng)
  select p_trip_id, (s.ord - 1)::int, s.elem ->> 'name', s.elem ->> 'type',
         (s.elem ->> 'lat')::double precision, (s.elem ->> 'lng')::double precision
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);
end $$;

-- ========== 3. Usernames are unique regardless of case ==========
-- Without this, "Amy" and "amy" could both exist and pass for each other.
-- (If this fails on an existing database, two accounts already differ only by case: rename one first.)
create unique index profiles_username_lower_key on public.profiles (lower(username));

-- ========== 4. Avatar links: also allow http on this machine ==========
-- A local Supabase (`supabase start`) serves files from http://127.0.0.1, which the https-only
-- rule from 0003 rejected, so picture uploads failed in local development and in CI.
alter table public.profiles drop constraint profiles_avatar_url_https;
alter table public.profiles
  add constraint profiles_avatar_url_https check (
    avatar_url is null
    or avatar_url ~ '^https://'
    or avatar_url ~ '^http://(127\.0\.0\.1|localhost)(:[0-9]+)?/'
  );

-- ===================== 0006_trip_features.sql =====================
-- Richer stops, safe editing, copying and link sharing.

-- ========== 1. Stops: optional date, note and link ==========
alter table public.stop_points
  add column stop_date date,
  add column notes text check (char_length(notes) <= 1000),
  add column url text check (char_length(url) <= 2000 and url ~ '^https?://[^[:space:]]+$');

-- One place that writes a trip's stops, used by create_trip and update_trip.
-- Runs with the caller's permissions, so only the trip's owner can change anything.
-- p_stops example:
--   [{"name":"Naivasha","type":"food","lat":-0.717,"lng":36.431,
--     "stop_date":"2027-01-10","notes":"Lunch by the lake","url":"https://example.com"}]
create function public.replace_trip_stops(p_trip_id uuid, p_stops jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_stops) <> 'array' or jsonb_array_length(p_stops) > 50 then
    raise exception 'A trip can have at most 50 stops' using errcode = '23514';
  end if;

  delete from public.stop_points where trip_id = p_trip_id;

  insert into public.stop_points (trip_id, position, name, type, lat, lng, stop_date, notes, url)
  select p_trip_id, (s.ord - 1)::int, s.elem ->> 'name', s.elem ->> 'type',
         (s.elem ->> 'lat')::double precision, (s.elem ->> 'lng')::double precision,
         nullif(s.elem ->> 'stop_date', '')::date, nullif(s.elem ->> 'notes', ''), nullif(s.elem ->> 'url', '')
  from jsonb_array_elements(p_stops) with ordinality as s(elem, ord);
end $$;

create or replace function public.create_trip(
  p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]'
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

  perform public.replace_trip_stops(v_trip_id, p_stops);
  return v_trip_id;
end $$;

-- ========== 2. Editing: refuse to overwrite changes made somewhere else ==========
-- The app sends the updated_at it loaded. If the trip has changed since (another tab, another
-- device), the save is refused with code WT409 instead of silently wiping those changes.
drop function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb);

create function public.update_trip(
  p_trip_id uuid, p_name text, p_location text, p_start date, p_end date,
  p_notes text default null, p_is_public boolean default false,
  p_stops jsonb default '[]', p_expected_updated_at timestamptz default null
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

  perform public.replace_trip_stops(p_trip_id, p_stops);
end $$;

-- updated_at must move on every edit, even two in the same transaction.
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = clock_timestamp();
  return new;
end $$;

-- ========== 3. Share by link ==========
-- A trip with a row here can be opened by anyone who has the link, without being listed on Explore.
-- The token is only readable by the trip's owner; visitors go through get_shared_trip below.
create table public.trip_shares (
  trip_id    uuid primary key references public.trips (id) on delete cascade,
  token      uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
alter table public.trip_shares enable row level security;

create policy "owner manages share link" on public.trip_shares for all to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())))
  with check (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

-- Start from nothing, so the token column can never be written directly even if tables get broad default permissions.
revoke all on public.trip_shares from anon, authenticated;
grant select, delete on public.trip_shares to authenticated;
grant insert (trip_id) on public.trip_shares to authenticated;   -- the token is always generated by the database

-- Runs with elevated permissions (security definer) because the visitor has no right to read the
-- trip directly. It returns exactly one trip, and only for a matching token.
create function public.get_shared_trip(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'name', t.name, 'start_date', t.start_date, 'end_date', t.end_date,
    'notes', t.notes, 'is_public', t.is_public, 'updated_at', t.updated_at,
    'locations', jsonb_build_object('name', l.name),
    'profiles', jsonb_build_object('username', p.username, 'display_name', p.display_name),
    'stop_points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'position', s.position, 'name', s.name, 'type', s.type, 'lat', s.lat, 'lng', s.lng,
        'stop_date', s.stop_date, 'notes', s.notes, 'url', s.url) order by s.position)
      from public.stop_points s where s.trip_id = t.id), '[]'::jsonb))
  from public.trip_shares sh
  join public.trips t on t.id = sh.trip_id
  join public.locations l on l.id = t.location_id
  join public.profiles p on p.id = t.user_id
  where sh.token = p_token
$$;

-- ========== 4. Copy a trip into your own list ==========
-- Works for your own trips, public trips, and trips you hold a share link for.
-- Security definer so that link-shared trips can be read; every check is written out below,
-- and the copy always belongs to the caller and starts private.
create function public.copy_trip(p_trip_id uuid, p_share_token uuid default null) returns uuid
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

  insert into public.trips (user_id, location_id, name, start_date, end_date, notes, is_public)
  values (v_uid, v_src.location_id, left('Copy of ' || v_src.name, 255), v_src.start_date, v_src.end_date, v_src.notes, false)
  returning id into v_new;

  insert into public.stop_points (trip_id, position, name, type, lat, lng, stop_date, notes, url)
  select v_new, position, name, type, lat, lng, stop_date, notes, url
  from public.stop_points where trip_id = p_trip_id;

  return v_new;
end $$;

-- ========== 5. Who may call what ==========
revoke execute on function public.replace_trip_stops(uuid, jsonb) from public, anon;
revoke execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb, timestamptz) from public, anon;
revoke execute on function public.copy_trip(uuid, uuid) from public, anon;
revoke execute on function public.get_shared_trip(uuid) from public;
grant execute on function public.replace_trip_stops(uuid, jsonb) to authenticated;
grant execute on function public.update_trip(uuid, text, text, date, date, text, boolean, jsonb, timestamptz) to authenticated;
grant execute on function public.copy_trip(uuid, uuid) to authenticated;
grant execute on function public.get_shared_trip(uuid) to anon, authenticated;

-- ===================== 0007_accounts_and_search.sql =====================
-- Profile pictures that can only point at our own storage, account deletion, and the Explore search.

-- ========== 1. Profile pictures ==========
-- Before: profiles.avatar_url held a full link, which a user could point at any website.
-- Now: the picture always lives at avatars/<user id>/avatar.webp and the app builds the link itself.
-- avatar_updated_at says whether a picture exists (and changes when it does, so browsers re-fetch it).
alter table public.profiles add column avatar_updated_at timestamptz;
update public.profiles set avatar_updated_at = now() where avatar_url is not null;
alter table public.profiles drop column avatar_url;
grant update (avatar_updated_at) on public.profiles to authenticated;

-- ========== 2. Delete my account ==========
-- Removes the signed-in user. Their profile, trips, stops and share links go with it
-- (each table is linked with "on delete cascade"). The app removes the picture file first.
-- Security definer because ordinary users cannot touch auth.users; it can only ever delete the caller.
create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not logged in' using errcode = '42501';
  end if;
  delete from auth.users where id = v_uid;
end $$;

revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;

-- ========== 3. Explore search ==========
-- Matches the trip name, its location, or any of its stops. Optional date range, author and sort.
-- Runs with the caller's permissions and also filters on is_public, so it can only ever return public trips.
create function public.search_public_trips(
  p_query text default '', p_sort text default 'newest',
  p_from date default null, p_to date default null,
  p_username text default null, p_limit integer default 10, p_offset integer default 0
) returns table (
  id uuid, name text, start_date date, end_date date, location_name text,
  user_id uuid, username text, display_name text, avatar_updated_at timestamptz, total_count bigint
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    -- % and _ are wildcards in ILIKE; escape them so they are searched for literally.
    select '%' || replace(replace(replace(trim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
           trim(coalesce(p_query, '')) = '' as is_empty
  )
  select t.id, t.name, t.start_date, t.end_date, l.name, t.user_id, p.username, p.display_name, p.avatar_updated_at, count(*) over ()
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
  order by
    case when p_sort = 'soonest' then t.start_date end asc,
    case when p_sort = 'latest' then t.start_date end desc,
    t.created_at desc, t.id
  limit least(greatest(coalesce(p_limit, 10), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

revoke execute on function public.search_public_trips(text, text, date, date, text, integer, integer) from public;
grant execute on function public.search_public_trips(text, text, date, date, text, integer, integer) to anon, authenticated;

-- ===================== 0008_social.sql =====================
-- Social features: a feed of posted trips with likes and comments, connections between two
-- people, and private messages between connected people (which can carry a trip).

-- ========== 0. Slow-down guard ==========
-- Used as a trigger: refuses a new row when the same person has added too many in the last minute.
-- Arguments: the column holding the author, and the most rows allowed per minute.
create function public.limit_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  execute format('select count(*) from public.%I where %I = $1 and created_at > now() - interval ''1 minute''', tg_table_name, tg_argv[0])
    into v_count using (select auth.uid());
  if v_count >= tg_argv[1]::integer then
    raise exception 'Too many in a short time. Wait a minute and try again.' using errcode = 'WT429';
  end if;
  return new;
end $$;
revoke execute on function public.limit_rate() from public, anon, authenticated;

-- ========== 1. When a trip was posted ==========
-- posted_at is set by the database the moment a trip becomes public, and cleared when it is made
-- private again. Nobody can set it by hand, so nobody can pin their trip to the top of the feed.
alter table public.trips add column posted_at timestamptz;
update public.trips set posted_at = created_at where is_public;

create function public.set_posted_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not new.is_public then
    new.posted_at = null;
  elsif tg_op = 'INSERT' or not old.is_public then
    new.posted_at = clock_timestamp();
  else
    new.posted_at = old.posted_at;
  end if;
  return new;
end $$;
revoke execute on function public.set_posted_at() from public, anon, authenticated;

create trigger trips_set_posted_at before insert or update on public.trips
for each row execute function public.set_posted_at();

drop index public.trips_public_idx;
create index trips_posted_idx on public.trips (posted_at desc) where is_public;

-- ========== 2. Likes ==========
create table public.trip_likes (
  trip_id    uuid not null references public.trips (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index trip_likes_user_id_idx on public.trip_likes (user_id);
alter table public.trip_likes enable row level security;

-- Likes are visible wherever the trip is (the subquery is filtered by the trips policies).
create policy "read likes of visible trips" on public.trip_likes for select
  using (exists (select 1 from public.trips t where t.id = trip_id));
create policy "like public trips as yourself" on public.trip_likes for insert to authenticated
  with check (user_id = (select auth.uid())
              and exists (select 1 from public.trips t where t.id = trip_id and t.is_public));
create policy "remove own like" on public.trip_likes for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.trip_likes from anon, authenticated;
grant select on public.trip_likes to anon, authenticated;
grant insert (trip_id), delete on public.trip_likes to authenticated;

-- ========== 3. Comments ==========
create table public.trip_comments (
  id         bigint generated always as identity primary key,
  trip_id    uuid not null references public.trips (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index trip_comments_trip_idx on public.trip_comments (trip_id, created_at);
create index trip_comments_user_idx on public.trip_comments (user_id, created_at);
alter table public.trip_comments enable row level security;

create policy "read comments of visible trips" on public.trip_comments for select
  using (exists (select 1 from public.trips t where t.id = trip_id));
create policy "comment on public trips as yourself" on public.trip_comments for insert to authenticated
  with check (user_id = (select auth.uid())
              and exists (select 1 from public.trips t where t.id = trip_id and t.is_public));
-- The writer can remove their comment; the trip's owner can remove any comment on their trip.
create policy "remove own comment or any on own trip" on public.trip_comments for delete to authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));

revoke all on public.trip_comments from anon, authenticated;
grant select on public.trip_comments to anon, authenticated;
grant insert (trip_id, body), delete on public.trip_comments to authenticated;

create trigger trip_comments_rate before insert on public.trip_comments
for each row execute function public.limit_rate('user_id', '10');

-- ========== 4. Connections ==========
-- One row per pair of people. The requester asks; the other person accepts (or deletes the row to decline).
create table public.connections (
  id           bigint generated always as identity primary key,
  requester_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  check (requester_id <> addressee_id)
);
-- Only one connection between two people, whichever of them asked.
create unique index connections_pair_key on public.connections (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index connections_addressee_idx on public.connections (addressee_id);
alter table public.connections enable row level security;

create policy "see own connections" on public.connections for select to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));
create policy "ask to connect as yourself" on public.connections for insert to authenticated
  with check (requester_id = (select auth.uid()) and status = 'pending');
create policy "accept a request sent to you" on public.connections for update to authenticated
  using (addressee_id = (select auth.uid()) and status = 'pending')
  with check (addressee_id = (select auth.uid()) and status = 'accepted');
create policy "either person can end it" on public.connections for delete to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

revoke all on public.connections from anon, authenticated;
-- Visitors get "select" only so the feed query (which mentions this table) runs for them; no policy lets them see a row.
grant select on public.connections to anon;
grant select, delete on public.connections to authenticated;
grant insert (addressee_id) on public.connections to authenticated;   -- always starts as a pending request from the caller
grant update (status) on public.connections to authenticated;

create function public.set_responded_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.responded_at = clock_timestamp();
  return new;
end $$;
revoke execute on function public.set_responded_at() from public, anon, authenticated;
create trigger connections_set_responded_at before update on public.connections
for each row execute function public.set_responded_at();

create trigger connections_rate before insert on public.connections
for each row execute function public.limit_rate('requester_id', '20');

-- ========== 5. Messages ==========
create table public.messages (
  id           bigint generated always as identity primary key,
  sender_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  body         text not null default '' check (char_length(body) <= 2000),
  -- A trip sent along with the message. If that trip is later deleted the message stays, without it.
  trip_id      uuid references public.trips (id) on delete set null,
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  check (sender_id <> recipient_id)
);
create index messages_pair_idx on public.messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc);
create index messages_unread_idx on public.messages (recipient_id) where read_at is null;
create index messages_trip_idx on public.messages (trip_id) where trip_id is not null;
create index messages_sender_idx on public.messages (sender_id, created_at);
alter table public.messages enable row level security;

create policy "read own messages" on public.messages for select to authenticated
  using ((select auth.uid()) in (sender_id, recipient_id));
-- You can only write to someone you are connected with, and only send a trip that is yours or public.
create policy "message your connections" on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (btrim(body) <> '' or trip_id is not null)
    and exists (select 1 from public.connections c
                where c.status = 'accepted'
                  and ((c.requester_id = sender_id and c.addressee_id = recipient_id)
                    or (c.requester_id = recipient_id and c.addressee_id = sender_id)))
    and (trip_id is null
         or exists (select 1 from public.trips t where t.id = trip_id and (t.is_public or t.user_id = (select auth.uid()))))
  );
create policy "unsend own messages" on public.messages for delete to authenticated
  using (sender_id = (select auth.uid()));

revoke all on public.messages from anon, authenticated;
grant select, delete on public.messages to authenticated;
grant insert (recipient_id, body, trip_id) on public.messages to authenticated;

create trigger messages_rate before insert on public.messages
for each row execute function public.limit_rate('sender_id', '30');

-- Sending someone one of your own private trips lets that person open it, for as long as the
-- message exists. Unsending the message takes the access away again.
-- The check lives in a security definer function because a policy on trips that read messages
-- directly would loop (the messages policy above reads trips). It only answers yes or no, for the caller.
create function public.trip_sent_to_me(p_trip_id uuid, p_owner_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m
                 where m.trip_id = p_trip_id and m.recipient_id = auth.uid() and m.sender_id = p_owner_id)
$$;
revoke execute on function public.trip_sent_to_me(uuid, uuid) from public, anon;
grant execute on function public.trip_sent_to_me(uuid, uuid) to authenticated;

create policy "read trips sent to me" on public.trips for select to authenticated
  using (public.trip_sent_to_me(id, user_id));

-- Marks everything one person sent me as read. Security definer because messages cannot be edited
-- directly; it only ever touches messages addressed to the caller.
create function public.mark_conversation_read(p_other uuid) returns void
language sql security definer set search_path = '' as $$
  update public.messages set read_at = now()
   where recipient_id = auth.uid() and sender_id = p_other and read_at is null
$$;

-- My conversations, most recent first: who with, the last message, and how many I have not read.
create function public.list_conversations() returns table (
  other_id uuid, username text, display_name text, avatar_updated_at timestamptz,
  last_body text, last_has_trip boolean, last_from_me boolean, last_at timestamptz, unread_count bigint
)
language sql stable security invoker set search_path = '' as $$
  with mine as (
    select m.*, case when m.sender_id = auth.uid() then m.recipient_id else m.sender_id end as other
    from public.messages m
    where auth.uid() in (m.sender_id, m.recipient_id)
  ), ranked as (
    select mine.*,
           row_number() over (partition by other order by created_at desc, id desc) as rn,
           count(*) filter (where recipient_id = auth.uid() and read_at is null) over (partition by other) as unread
    from mine
  )
  select r.other, p.username, p.display_name, p.avatar_updated_at,
         r.body, r.trip_id is not null, r.sender_id = auth.uid(), r.created_at, r.unread
  from ranked r
  join public.profiles p on p.id = r.other
  where r.rn = 1
  order by r.created_at desc, r.id desc
$$;

-- My connections and requests, with the other person's public details.
create function public.list_connections() returns table (
  id bigint, other_id uuid, username text, display_name text, avatar_updated_at timestamptz,
  status text, incoming boolean, created_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select c.id, p.id, p.username, p.display_name, p.avatar_updated_at,
         c.status, c.addressee_id = auth.uid(), c.created_at
  from public.connections c
  join public.profiles p on p.id = case when c.requester_id = auth.uid() then c.addressee_id else c.requester_id end
  where auth.uid() in (c.requester_id, c.addressee_id)
  order by c.status desc, c.created_at desc
$$;

-- ========== 6. The Explore feed ==========
-- Same search as before, now with what a feed needs: when it was posted, a preview of the notes,
-- like and comment counts, whether I liked it, a "most liked" order and "only my connections".
drop function public.search_public_trips(text, text, date, date, text, integer, integer);

create function public.search_public_trips(
  p_query text default '', p_sort text default 'newest',
  p_from date default null, p_to date default null,
  p_username text default null, p_limit integer default 10, p_offset integer default 0,
  p_connections boolean default false
) returns table (
  id uuid, name text, start_date date, end_date date, location_name text,
  user_id uuid, username text, display_name text, avatar_updated_at timestamptz,
  posted_at timestamptz, notes_preview text, stop_count bigint,
  like_count bigint, comment_count bigint, liked_by_me boolean, total_count bigint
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
           exists (select 1 from public.trip_likes k where k.trip_id = t.id and k.user_id = auth.uid()) as liked_by_me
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
    case when p_sort = 'soonest' then f.start_date end asc,
    case when p_sort = 'latest' then f.start_date end desc,
    case when p_sort = 'popular' then f.like_count end desc,
    f.posted_at desc, f.id
  limit least(greatest(coalesce(p_limit, 10), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- ========== 7. Who may call what ==========
revoke execute on function public.search_public_trips(text, text, date, date, text, integer, integer, boolean) from public;
grant execute on function public.search_public_trips(text, text, date, date, text, integer, integer, boolean) to anon, authenticated;
revoke execute on function public.mark_conversation_read(uuid) from public, anon;
revoke execute on function public.list_conversations() from public, anon;
revoke execute on function public.list_connections() from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
grant execute on function public.list_conversations() to authenticated;
grant execute on function public.list_connections() to authenticated;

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
