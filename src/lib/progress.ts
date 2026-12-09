import { distanceKm } from './distance'
import type { MapPoint } from './route'

export interface Progress {
  /** The place on the route closest to where the person is. */
  nearest: MapPoint
  km: number
  /** How many places come after it on the route. */
  remaining: number
}

/** Where someone is along a route: the closest place on it and how far away that is. Null for an empty route. */
export function routeProgress(me: { lat: number; lng: number }, points: MapPoint[]): Progress | null {
  let best: Progress | null = null
  points.forEach((p, i) => {
    const km = distanceKm(me, p)
    if (!best || km < best.km) best = { nearest: p, km, remaining: points.length - 1 - i }
  })
  return best
}
