// Looks up coordinates for a place name using OpenStreetMap's free Nominatim service.
// Its usage policy asks for at most one request a second and no search-as-you-type, so this is
// only called when someone presses "Find on map", and calls are spaced out.
// https://operations.osmfoundation.org/policies/nominatim/

export interface Place {
  lat: number
  lng: number
  /** The full name the map service gave back, e.g. "Naivasha, Nakuru, Kenya". */
  label: string
}

/**
 * The first two parts of a full place name: "Naivasha, Nakuru, Rift Valley, Kenya" -> "Naivasha, Nakuru".
 * Enough to recognise the place without filling the box with its whole address.
 */
export function shortPlaceName(label: string): string {
  const parts: string[] = []
  for (const part of label.split(',').map((p) => p.trim())) {
    if (part && !parts.some((p) => p.toLowerCase() === part.toLowerCase())) parts.push(part)
    if (parts.length === 2) break
  }
  return parts.join(', ').slice(0, 255)
}

const ENDPOINT = 'https://nominatim.openstreetmap.org/search'
const MIN_GAP_MS = 1100
let lastCall = 0

/** "Naivasha" + "Kenya" -> "Naivasha, Kenya"; the trip location is skipped if the stop already mentions it. */
export function placeQuery(stopName: string, tripLocation = ''): string {
  const stop = stopName.trim()
  const location = tripLocation.trim()
  if (!location || stop.toLowerCase().includes(location.toLowerCase())) return stop
  return `${stop}, ${location}`
}

export function parsePlace(results: unknown): Place | null {
  if (!Array.isArray(results) || results.length === 0) return null
  const first = results[0] as { lat?: unknown; lon?: unknown; display_name?: unknown }
  const lat = Number(first.lat)
  const lng = Number(first.lon)
  if (first.lat == null || first.lon == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat, lng, label: typeof first.display_name === 'string' ? first.display_name : '' }
}

/** The app is rolling out in Kenya, so places there are looked for first. */
export const HOME_COUNTRY = 'ke'

async function search(query: string, country?: string): Promise<Place | null> {
  const wait = lastCall + MIN_GAP_MS - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastCall = Date.now()

  const url = `${ENDPOINT}?${new URLSearchParams({ q: query, format: 'jsonv2', limit: '1', ...(country ? { countrycodes: country } : {}) })}`
  let response: Response
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' } })
  } catch {
    throw new Error('Could not reach the map search. Check your connection and try again.')
  }
  if (!response.ok) throw new Error('The map search is busy right now. Try again in a moment.')
  return parsePlace(await response.json())
}

/**
 * Find a stop on the map. Looks in Kenya first ("stop, trip location", then the stop name alone),
 * and only then anywhere in the world by the stop name.
 */
export async function findPlace(stopName: string, tripLocation = ''): Promise<Place | null> {
  const stop = stopName.trim()
  if (!stop) return null
  const full = placeQuery(stop, tripLocation)
  return (await search(full, HOME_COUNTRY)) ?? (full === stop ? null : await search(stop, HOME_COUNTRY)) ?? (await search(stop))
}
