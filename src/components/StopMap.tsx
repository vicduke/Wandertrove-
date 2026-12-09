import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { formatKm } from '../lib/distance'
import { TILE_OPTIONS, TILE_URL } from '../lib/kenya'
import { routeProgress } from '../lib/progress'
import type { MapPoint } from '../lib/route'

type Locating = { state: 'off' } | { state: 'looking' } | { state: 'on'; lat: number; lng: number } | { state: 'failed'; text: string }

/**
 * A map of a trip's route: start (S), numbered stops and end (E), joined by a line in travel order.
 * It can be opened full screen, and can show where you are right now so you can follow your progress.
 * Tiles come from OpenStreetMap. This file pulls in Leaflet, so pages load it lazily (see TripDetailPage).
 */
export default function StopMap({ stops, label = 'Map of the stops' }: { stops: MapPoint[]; label?: string }) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const meMarker = useRef<L.CircleMarker | null>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [locating, setLocating] = useState<Locating>({ state: 'off' })
  // The map is only re-drawn when a pin or its name actually changes, not every time the page around it re-draws.
  const signature = JSON.stringify(stops)

  useEffect(() => {
    const stops: MapPoint[] = JSON.parse(signature)
    if (!container.current || stops.length === 0) return
    // Scroll-wheel zoom is off so the map does not hijack scrolling down the page.
    const m = L.map(container.current, { scrollWheelZoom: false })
    L.tileLayer(TILE_URL, TILE_OPTIONS).addTo(m)

    const points = stops.map((s) => L.latLng(s.lat, s.lng))
    stops.forEach((s, i) => {
      // Place names are typed by users: put them in as text, never as HTML.
      const popup = document.createElement('span')
      popup.textContent = s.label
      L.marker(points[i], {
        title: s.label,
        alt: s.label,
        icon: L.divIcon({ className: `stop-pin pin-${s.kind}`, html: s.pin, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] }),
      })
        .bindPopup(popup)
        .addTo(m)
    })
    if (points.length > 1) L.polyline(points, { color: '#92400e', weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(m)

    if (points.length === 1) m.setView(points[0], 12)
    else m.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: 14 })
    map.current = m

    return () => {
      m.remove()
      map.current = null
      meMarker.current = null
    }
  }, [signature])

  // Opening or closing full screen changes the map's size; tell Leaflet, and let the wheel zoom when it fills the screen.
  useEffect(() => {
    const m = map.current
    if (!m) return
    m.invalidateSize()
    if (expanded) m.scrollWheelZoom.enable()
    else m.scrollWheelZoom.disable()
    if (!expanded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('keydown', onKey)
    // Stop the page behind from scrolling while the map fills the screen.
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [expanded])

  // Follow the person's position while "Show where I am" is on.
  const watching = locating.state !== 'off' && locating.state !== 'failed'
  useEffect(() => {
    if (!watching) return
    const id = navigator.geolocation.watchPosition(
      (pos) => setLocating({ state: 'on', lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) =>
        setLocating({
          state: 'failed',
          text: err.code === err.PERMISSION_DENIED ? 'Location is switched off for this site. Allow it in your browser to see where you are.' : 'Could not find where you are. Try again outdoors or with location switched on.',
        }),
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [watching])

  // Draw (or move, or remove) the blue dot.
  const me = locating.state === 'on' ? locating : null
  const meLat = me?.lat
  const meLng = me?.lng
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (meLat == null || meLng == null) {
      meMarker.current?.remove()
      meMarker.current = null
      return
    }
    if (!meMarker.current) {
      meMarker.current = L.circleMarker([meLat, meLng], { radius: 9, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).bindPopup('You are here').addTo(m)
      // The first time, show the person and the route together.
      const all: L.LatLngExpression[] = [[meLat, meLng], ...(JSON.parse(signature) as MapPoint[]).map((s): L.LatLngExpression => [s.lat, s.lng])]
      m.fitBounds(L.latLngBounds(all), { padding: [32, 32], maxZoom: 15 })
    } else {
      meMarker.current.setLatLng([meLat, meLng])
    }
  }, [meLat, meLng, signature])

  function toggleLocation() {
    if (watching) return setLocating({ state: 'off' })
    if (!('geolocation' in navigator)) return setLocating({ state: 'failed', text: 'This browser cannot tell where you are.' })
    setLocating({ state: 'looking' })
  }

  const progress = me ? routeProgress(me, stops) : null

  return (
    <div className={expanded ? 'fixed inset-0 z-50 flex flex-col bg-white p-2 sm:p-3' : ''} role={expanded ? 'dialog' : undefined} aria-modal={expanded ? true : undefined} aria-label={expanded ? label : undefined}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button ref={expandButton} type="button" aria-pressed={expanded} onClick={() => setExpanded((e) => !e)} className="btn btn-sm btn-secondary">
          {expanded ? 'Close full screen' : 'Expand map'}
        </button>
        <button type="button" aria-pressed={watching} onClick={toggleLocation} className="btn btn-sm btn-secondary">
          {watching ? 'Hide where I am' : 'Show where I am'}
        </button>
      </div>
      <div ref={container} role="region" aria-label={label} className={`card z-0 w-full overflow-hidden ${expanded ? 'min-h-0 flex-1' : 'h-64 sm:h-80'}`} />
      <p aria-live="polite" data-progress className={`text-sm ${locating.state === 'failed' ? 'text-red-700' : 'text-stone-600'} ${locating.state === 'off' ? '' : 'mt-2'}`}>
        {locating.state === 'looking' && 'Finding where you are...'}
        {locating.state === 'failed' && locating.text}
        {progress && (
          <>
            You are <strong>{formatKm(progress.km)}</strong> from {progress.nearest.label.replace(/^Start: /, 'the start, ').replace(/^End: /, 'the end, ')}
            {progress.remaining > 0 ? ` · ${progress.remaining} more ${progress.remaining === 1 ? 'place' : 'places'} after it` : ' · the last place on the route'}.
          </>
        )}
      </p>
    </div>
  )
}
