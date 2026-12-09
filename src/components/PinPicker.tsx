import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'
import { KENYA_CENTER, KENYA_ZOOM, TILE_OPTIONS, TILE_URL } from '../lib/kenya'

interface Props {
  /** The stop's current position, if it has one. */
  value: { lat: number; lng: number } | null
  /** Where to open the map when the stop has no position yet (for example the previous stop). */
  near: { lat: number; lng: number } | null
  label: string
  onChange: (lat: number, lng: number) => void
}

const round = (n: number) => Math.round(n * 1e6) / 1e6

/**
 * A small map for placing a stop by hand: tap the map, drag the pin, or (with a keyboard) move the
 * map with the arrow keys and press "Pin the centre of the map".
 * This file pulls in Leaflet, so the trip form loads it lazily.
 */
export default function PinPicker({ value, near, label, onChange }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.Marker | null>(null)
  // Always call the latest onChange without re-creating the map.
  const emit = useRef(onChange)
  useEffect(() => {
    emit.current = onChange
  }, [onChange])

  useEffect(() => {
    if (!container.current) return
    const start = value ?? near
    const m = L.map(container.current, { scrollWheelZoom: false }).setView(start ? [start.lat, start.lng] : KENYA_CENTER, start ? (value ? 13 : 9) : KENYA_ZOOM)
    L.tileLayer(TILE_URL, TILE_OPTIONS).addTo(m)
    m.on('click', (e) => emit.current(round(e.latlng.lat), round(e.latlng.wrap().lng)))
    map.current = m
    return () => {
      m.remove()
      map.current = null
      marker.current = null
    }
    // The map is created once; later changes to the position are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Show the pin wherever the stop currently is.
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) {
      marker.current?.remove()
      marker.current = null
      return
    }
    if (!marker.current) {
      const pin = L.marker([value.lat, value.lng], {
        draggable: true,
        keyboard: false,
        title: label,
        icon: L.divIcon({ className: 'stop-pin', html: '&bull;', iconSize: [28, 28], iconAnchor: [14, 14] }),
      }).addTo(m)
      pin.on('dragend', () => {
        const at = pin.getLatLng().wrap()
        emit.current(round(at.lat), round(at.lng))
      })
      marker.current = pin
    } else {
      marker.current.setLatLng([value.lat, value.lng])
    }
    if (!m.getBounds().contains([value.lat, value.lng])) m.panTo([value.lat, value.lng])
  }, [value, label])

  function pinCentre() {
    const c = map.current?.getCenter().wrap()
    if (c) onChange(round(c.lat), round(c.lng))
  }

  return (
    <div className="mt-2">
      <p className="mb-1 text-sm text-stone-600">Tap the map to place the pin, or drag the pin to adjust it.</p>
      <div ref={container} role="application" aria-label={`Map for placing ${label}. Arrow keys move the map, plus and minus zoom.`} className="card z-0 h-56 w-full sm:h-64" />
      <button type="button" onClick={pinCentre} className="btn btn-sm btn-secondary mt-2">
        Pin the centre of the map
      </button>
    </div>
  )
}
