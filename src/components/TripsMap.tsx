import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { KENYA_CENTER, KENYA_ZOOM, TILE_OPTIONS, TILE_URL } from '../lib/kenya'
import type { TripPin } from '../lib/trips'

/**
 * Many trips on one map, one pin each. Opens on Kenya; tapping a pin shows the trip's name with a link to open it.
 * This file pulls in Leaflet, so pages load it lazily.
 */
export default function TripsMap({ pins, label, showAuthor = true }: { pins: TripPin[]; label: string; showAuthor?: boolean }) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const navigate = useNavigate()
  // Always use the latest navigate without re-creating the map.
  const go = useRef(navigate)
  useEffect(() => {
    go.current = navigate
  }, [navigate])
  const signature = JSON.stringify(pins)

  useEffect(() => {
    if (!container.current) return
    const pins: TripPin[] = JSON.parse(signature)
    const m = L.map(container.current, { scrollWheelZoom: false }).setView(KENYA_CENTER, KENYA_ZOOM)
    L.tileLayer(TILE_URL, TILE_OPTIONS).addTo(m)
    pins.forEach((p) => {
      // Names are typed by users: put them in as text, never as HTML.
      const popup = document.createElement('div')
      const link = document.createElement('a')
      link.href = `/trips/${p.id}`
      link.textContent = p.name
      link.className = 'link font-semibold'
      link.addEventListener('click', (e) => {
        e.preventDefault()
        go.current(`/trips/${p.id}`)
      })
      const detail = document.createElement('div')
      const stops = Number(p.stop_count)
      detail.textContent = [p.location_name, showAuthor ? `@${p.username}` : '', stops > 0 ? `${stops} ${stops === 1 ? 'stop' : 'stops'}` : ''].filter(Boolean).join(' · ')
      popup.append(link, detail)
      L.marker([p.lat, p.lng], {
        title: p.name,
        alt: p.name,
        icon: L.divIcon({ className: 'stop-pin pin-trip', html: '&#9679;', iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -13] }),
      })
        .bindPopup(popup)
        .addTo(m)
    })
    // Stay on Kenya unless none of the trips are there; then show wherever they are.
    if (pins.length > 0 && !pins.some((p) => m.getBounds().contains([p.lat, p.lng]))) {
      m.fitBounds(L.latLngBounds(pins.map((p): L.LatLngTuple => [p.lat, p.lng])), { padding: [32, 32], maxZoom: 10 })
    }
    map.current = m
    return () => {
      m.remove()
      map.current = null
    }
  }, [signature, showAuthor])

  function fitAll() {
    const m = map.current
    if (m && pins.length > 0) m.fitBounds(L.latLngBounds(pins.map((p): L.LatLngTuple => [p.lat, p.lng])), { padding: [32, 32], maxZoom: 12 })
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => map.current?.setView(KENYA_CENTER, KENYA_ZOOM)} className="btn btn-sm btn-secondary">
          Show Kenya
        </button>
        <button type="button" onClick={fitAll} disabled={pins.length === 0} className="btn btn-sm btn-secondary">
          Show all trips
        </button>
      </div>
      <div ref={container} role="region" aria-label={label} className="card z-0 h-[26rem] w-full overflow-hidden sm:h-[32rem]" />
    </div>
  )
}
