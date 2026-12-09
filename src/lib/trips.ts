import { isUuid } from './ids'
import { PAGE_SIZE, pageRange, type Sort } from './search'
import type { TripFormValues } from './schemas'
import { supabase } from './supabase'

const STOP_COLUMNS = 'id, position, name, type, lat, lng, day_number, notes, photos'
// Each related table is named together with the link to follow ("!<foreign key>"). Without that, the
// database API refuses the request as ambiguous, because trips and profiles are also linked through
// likes, comments and messages.
const TRIP_SELECT = `*, locations!trips_location_id_fkey(name), profiles!trips_user_id_fkey(username, display_name), stop_points!stop_points_trip_id_fkey(${STOP_COLUMNS})`

export interface TripStop {
  id: number
  position: number
  name: string
  type: string
  lat: number | null
  lng: number | null
  day_number: number | null
  notes: string | null
  photos: string[]
}

/** A trip with everything needed to show it. Both getTrip and getSharedTrip return this shape. */
export interface TripDetail {
  id: string
  user_id: string
  name: string
  start_date: string | null
  end_date: string | null
  notes: string | null
  is_public: boolean
  updated_at: string
  start_name: string | null
  start_lat: number | null
  start_lng: number | null
  end_name: string | null
  end_lat: number | null
  end_lng: number | null
  locations: { name: string } | null
  profiles: { username: string; display_name: string } | null
  stop_points: TripStop[]
}

/** Thrown when a save is refused because the trip changed since it was opened. */
export class TripChangedError extends Error {
  constructor() {
    super('This trip was changed somewhere else since you opened it.')
    this.name = 'TripChangedError'
  }
}

export type TripsTab = 'upcoming' | 'past'

/** Upcoming also holds trips without dates yet. */
const upcomingFilter = (today: string) => `end_date.gte.${today},end_date.is.null`

/** One page of the signed-in user's trips. Upcoming = not finished yet, soonest first; past = most recent first. */
export async function listMyTrips({ userId, tab, page, today }: { userId: string; tab: TripsTab; page: number; today: string }) {
  const [from, to] = pageRange(page)
  let q = supabase
    .from('trips')
    .select('id, name, start_date, end_date, is_public, locations!trips_location_id_fkey(name)', { count: 'exact' })
    .eq('user_id', userId)
  q = tab === 'upcoming' ? q.or(upcomingFilter(today)).order('start_date', { ascending: true, nullsFirst: false }) : q.lt('end_date', today).order('start_date', { ascending: false })
  const { data, error, count } = await q.order('created_at', { ascending: false }).range(from, to)
  if (error) throw error
  return { trips: data, count: count ?? 0 }
}

/** How many trips are in each tab, for the tab labels and the "no trips at all" message. */
export async function countMyTrips(userId: string, today: string) {
  const count = async (tab: TripsTab) => {
    const q = supabase.from('trips').select('id', { count: 'exact', head: true }).eq('user_id', userId)
    const { count, error } = await (tab === 'upcoming' ? q.or(upcomingFilter(today)) : q.lt('end_date', today))
    if (error) throw error
    return count ?? 0
  }
  const [upcoming, past] = await Promise.all([count('upcoming'), count('past')])
  return { upcoming, past }
}

export async function getTrip(id: string): Promise<TripDetail | null> {
  // A malformed id in the address bar is simply "not found", not a database error.
  if (!isUuid(id)) return null
  const { data, error } = await supabase.from('trips').select(TRIP_SELECT).eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  return { ...data, stop_points: [...data.stop_points].sort((a, b) => a.position - b.position) }
}

/** A start or end point as the database expects it, or null when it was left empty. */
function toPoint(p: TripFormValues['start']) {
  const name = p.name.trim()
  return name || p.lat != null ? { name, lat: p.lat, lng: p.lng } : null
}

function toRpcArgs(v: TripFormValues) {
  return {
    p_start_point: toPoint(v.start),
    p_end_point: toPoint(v.end),
    p_name: v.name.trim(),
    p_location: v.location.trim(),
    p_start: v.startDate || null,
    p_end: v.endDate || null,
    p_notes: v.notes.trim() || null,
    p_is_public: v.isPublic,
    p_stops: v.stops.map((s) => ({
      name: s.name.trim(),
      type: s.type.trim(),
      lat: s.lat,
      lng: s.lng,
      day: s.day ? Number(s.day) : null,
      notes: s.notes.trim() || null,
      photos: s.photos,
    })),
  }
}

export async function createTrip(values: TripFormValues): Promise<string> {
  const { data, error } = await supabase.rpc('create_trip', toRpcArgs(values))
  if (error) throw error
  return data
}

/** expectedUpdatedAt is the trip's updated_at when the form was opened; the save is refused if it has moved on. */
export async function updateTrip(id: string, values: TripFormValues, expectedUpdatedAt?: string): Promise<void> {
  const { error } = await supabase.rpc('update_trip', { p_trip_id: id, ...toRpcArgs(values), p_expected_updated_at: expectedUpdatedAt ?? null })
  if (error) {
    if (error.code === 'WT409') throw new TripChangedError()
    throw error
  }
}

export async function deleteTrip(id: string): Promise<void> {
  const { error } = await supabase.from('trips').delete().eq('id', id)
  if (error) throw error
}

export function tripToFormValues(t: TripDetail): TripFormValues {
  return {
    name: t.name,
    location: t.locations?.name ?? '',
    startDate: t.start_date ?? '',
    endDate: t.end_date ?? '',
    notes: t.notes ?? '',
    isPublic: t.is_public,
    start: { name: t.start_name ?? '', lat: t.start_lat, lng: t.start_lng },
    end: { name: t.end_name ?? '', lat: t.end_lat, lng: t.end_lng },
    stops: t.stop_points.map((s) => ({
      name: s.name,
      type: s.type,
      lat: s.lat,
      lng: s.lng,
      day: s.day_number ? String(s.day_number) : '',
      notes: s.notes ?? '',
      photos: s.photos ?? [],
    })),
  }
}

export async function setTripPublic(id: string, isPublic: boolean): Promise<void> {
  const { error } = await supabase.from('trips').update({ is_public: isPublic }).eq('id', id)
  if (error) throw error
}

export interface PublicTripSearch {
  query?: string
  page?: number
  sort?: Sort
  from?: string | null
  to?: string | null
  /** Only trips by this person. */
  username?: string | null
  /** Only trips by people the signed-in user is connected with. */
  connectionsOnly?: boolean
}

/** Public trips matching a search of trip names, locations and stop names. */
export async function listPublicTrips({ query = '', page = 1, sort = 'newest', from = null, to = null, username = null, connectionsOnly = false }: PublicTripSearch) {
  const [offset] = pageRange(page)
  const { data, error } = await supabase.rpc('search_public_trips', {
    p_query: query.trim(),
    p_sort: sort,
    p_from: from,
    p_to: to,
    p_username: username,
    p_limit: PAGE_SIZE,
    p_offset: offset,
    p_connections: connectionsOnly,
  })
  if (error) throw error
  // The total comes back on every row. A page past the end has no rows, so the total is unknown there.
  return { trips: data, count: data.length ? Number(data[0].total_count) : 0 }
}

export type PublicTrip = Awaited<ReturnType<typeof listPublicTrips>>['trips'][number]

/** The signed-in user's trips for a picker (posting to Explore, sending in a message), newest first. */
export async function listMyTripChoices(userId: string, onlyPrivate = false) {
  let q = supabase.from('trips').select('id, name, start_date, end_date, is_public, locations!trips_location_id_fkey(name)').eq('user_id', userId)
  if (onlyPrivate) q = q.eq('is_public', false)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  return data
}

/** Saves a private copy of a trip into the signed-in user's list and returns the new trip's id. */
export async function copyTrip(id: string, shareToken?: string): Promise<string> {
  const { data, error } = await supabase.rpc('copy_trip', { p_trip_id: id, p_share_token: shareToken ?? null })
  if (error) throw error
  return data
}

// ---------- Share by link ----------

/** The owner's share token for a trip, or null if link sharing is off. */
export async function getShareToken(tripId: string): Promise<string | null> {
  const { data, error } = await supabase.from('trip_shares').select('token').eq('trip_id', tripId).maybeSingle()
  if (error) throw error
  return data?.token ?? null
}

export async function enableShareLink(tripId: string): Promise<string> {
  const { data, error } = await supabase.from('trip_shares').insert({ trip_id: tripId }).select('token').single()
  if (error) throw error
  return data.token
}

/** Turns the link off. Turning it on again later makes a new link; the old one stays dead. */
export async function disableShareLink(tripId: string): Promise<void> {
  const { error } = await supabase.from('trip_shares').delete().eq('trip_id', tripId)
  if (error) throw error
}

export function shareUrl(token: string): string {
  return `${window.location.origin}/s/${token}`
}

/** Opens a trip from its share link. Null if the link is wrong or has been turned off. */
export async function getSharedTrip(token: string): Promise<TripDetail | null> {
  if (!isUuid(token)) return null
  const { data, error } = await supabase.rpc('get_shared_trip', { p_token: token })
  if (error) throw error
  return (data as TripDetail | null) ?? null
}

// ---------- Trips on a map ----------

/** One pin per trip that has a place on the map. mine = the signed-in user's trips; otherwise public trips. */
export async function listTripPins(mine: boolean) {
  const { data, error } = await supabase.rpc('trip_map_pins', { p_mine: mine })
  if (error) throw error
  return data
}

export type TripPin = Awaited<ReturnType<typeof listTripPins>>[number]
