import { routeLegs } from './distance'

export interface RoutePlace {
  name: string
  lat: number | null
  lng: number | null
}

/** One pin on the route map. */
export interface MapPoint {
  /** What is written on the pin: "S" for the start, "E" for the end, otherwise the stop's number. */
  pin: string
  kind: 'start' | 'stop' | 'end'
  /** Shown when the pin is tapped, e.g. "Start: Nairobi" or "2. Naivasha". */
  label: string
  lat: number
  lng: number
}

export interface Route {
  /** Everything that has a map position, in travel order: start, stops, end. */
  points: MapPoint[]
  /** For each stop: kilometres from the previous place on the map (null if this stop or nothing before it is on the map). */
  stopLegs: (number | null)[]
  /** Kilometres from the last place on the map to the end point. */
  endLeg: number | null
  totalKm: number
  /** How many of the named places are on the map, and how many there are. */
  placed: number
  places: number
}

const isSet = (p: RoutePlace | null | undefined): p is RoutePlace => !!p && (p.name.trim() !== '' || p.lat != null)

/** Works out the route start -> stops -> end: the pins for the map and straight-line distances. */
export function buildRoute(start: RoutePlace | null | undefined, stops: RoutePlace[], end: RoutePlace | null | undefined): Route {
  const hasStart = isSet(start)
  const hasEnd = isSet(end)
  const sequence: RoutePlace[] = [...(hasStart ? [start] : []), ...stops, ...(hasEnd ? [end] : [])]
  const { legs, totalKm } = routeLegs(sequence)
  const offset = hasStart ? 1 : 0

  const points: MapPoint[] = []
  sequence.forEach((p, i) => {
    if (p.lat == null || p.lng == null) return
    const kind = hasStart && i === 0 ? 'start' : hasEnd && i === sequence.length - 1 ? 'end' : 'stop'
    const number = i - offset + 1
    const name = p.name.trim()
    points.push({
      kind,
      pin: kind === 'start' ? 'S' : kind === 'end' ? 'E' : String(number),
      label: kind === 'start' ? `Start: ${name}` : kind === 'end' ? `End: ${name}` : `${number}. ${name || `Stop ${number}`}`,
      lat: p.lat,
      lng: p.lng,
    })
  })

  return {
    points,
    stopLegs: legs.slice(offset, offset + stops.length),
    endLeg: hasEnd ? legs[legs.length - 1] : null,
    totalKm,
    placed: points.length,
    places: sequence.length,
  }
}
