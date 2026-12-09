import { lazy, Suspense, useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { dateOfDay, formatDate, formatRange } from '../lib/dates'
import { photoUrl } from '../lib/photos'
import { formatKm } from '../lib/distance'
import { buildRoute } from '../lib/route'
import { stopTypeLabel } from '../lib/schemas'
import type { TripDetail } from '../lib/trips'
import { Spinner } from './Spinner'

// Leaflet is only downloaded when a trip actually has stops to show on a map.
const StopMap = lazy(() => import('./StopMap'))

interface Props {
  trip: TripDetail
  isOwner: boolean
  back: { to: string; label: string }
  /** Shown under the title, e.g. "Shared with you by link". */
  banner?: ReactNode
}

/** Everything about a trip that any viewer may see: details, stops, map and distances. */
export function TripView({ trip, isOwner, back, banner }: Props) {
  const route = useMemo(
    () =>
      buildRoute(
        { name: trip.start_name ?? '', lat: trip.start_lat, lng: trip.start_lng },
        trip.stop_points,
        { name: trip.end_name ?? '', lat: trip.end_lat, lng: trip.end_lng },
      ),
    [trip],
  )
  const mapStops = route.points
  const legs = route.stopLegs
  const totalKm = route.totalKm
  const unmapped = route.places - route.placed
  // For a trip without dates: how many days its stops are spread over.
  const days = Math.max(0, ...trip.stop_points.map((s) => s.day_number ?? 0))

  return (
    <>
      <Link to={back.to} className="link text-sm">
        &larr; {back.label}
      </Link>
      <div className="mt-2 flex items-start justify-between gap-2">
        <h1 className="page-title min-w-0 break-words">{trip.name}</h1>
        {trip.is_public && <span className="badge-public mt-1.5">Public</span>}
      </div>
      {!isOwner && trip.profiles && (
        <p className="text-sm text-stone-600">
          by{' '}
          <Link to={`/u/${trip.profiles.username}`} className="link">
            @{trip.profiles.username}
          </Link>
        </p>
      )}
      {banner}
      <dl className="mt-4 space-y-1">
        <div className="flex gap-2"><dt className="shrink-0 font-medium">Location:</dt><dd className="min-w-0 break-words">{trip.locations?.name}</dd></div>
        {trip.start_date && trip.end_date ? (
          <>
            <div className="flex gap-2"><dt className="shrink-0 font-medium">Start:</dt><dd>{formatDate(trip.start_date)}</dd></div>
            <div className="flex gap-2"><dt className="shrink-0 font-medium">End:</dt><dd>{formatDate(trip.end_date)}</dd></div>
          </>
        ) : (
          <div className="flex gap-2"><dt className="shrink-0 font-medium">Dates:</dt><dd data-no-dates>{formatRange(null, null)}{days ? ` · ${days} ${days === 1 ? 'day' : 'days'} planned` : ''}</dd></div>
        )}
        {trip.start_name && <div className="flex gap-2"><dt className="shrink-0 font-medium">Starts at:</dt><dd className="min-w-0 break-words" data-route-start>{trip.start_name}</dd></div>}
        {trip.end_name && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-medium">Ends at:</dt>
            <dd className="min-w-0 break-words" data-route-end>
              {trip.end_name}
              {route.endLeg != null && <span className="text-sm text-stone-600"> &middot; {formatKm(route.endLeg)} from the previous place on the map</span>}
            </dd>
          </div>
        )}
      </dl>
      {trip.notes && <p className="mt-4 break-words whitespace-pre-wrap">{trip.notes}</p>}

      <h2 className="mt-6 mb-2 text-lg font-semibold">Stop points</h2>
      {trip.stop_points.length === 0 ? (
        <p className="text-stone-600">No stop points.</p>
      ) : (
        <ol className="space-y-2">
          {trip.stop_points.map((s, i) => {
            return (
              <li key={s.id} className="card p-3 break-words">
                <span className="font-medium">
                  {i + 1}. <span data-stop-name>{s.name}</span>
                </span>{' '}
                <span className="text-sm text-stone-600">({stopTypeLabel(s.type)})</span>
                {(s.day_number || legs[i] != null) && (
                  <p className="text-sm text-stone-600">
                    {[s.day_number && `Day ${s.day_number}${trip.start_date ? ` (${formatDate(dateOfDay(trip.start_date, s.day_number))})` : ''}`, legs[i] != null && `${formatKm(legs[i]!)} from the previous place on the map`].filter(Boolean).join(' · ')}
                  </p>
                )}
                {s.notes && <p className="mt-1 text-sm whitespace-pre-wrap">{s.notes}</p>}
                {s.photos?.length > 0 && (
                  <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {s.photos.map((path, n) => (
                      <li key={path}>
                        <a href={photoUrl(path)} target="_blank" rel="noreferrer" className="block">
                          <img src={photoUrl(path)} alt={`Picture ${n + 1} of ${s.name}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover transition hover:opacity-90" />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {mapStops.length > 0 && (
        <section aria-labelledby="map-h" className="mt-6">
          <h2 id="map-h" className="mb-2 text-lg font-semibold">
            Route map
          </h2>
          <Suspense fallback={<Spinner />}>
            <StopMap stops={mapStops} />
          </Suspense>
          {mapStops.length > 1 && (
            <p className="mt-2 text-sm text-stone-600">
              About <strong>{formatKm(totalKm)}</strong> in total, measured in straight lines between the places on the map. Roads will be longer.
            </p>
          )}
          {unmapped > 0 && (
            <p className="mt-2 text-sm text-stone-600">
              {unmapped === 1 ? '1 place is' : `${unmapped} places are`} not on the map yet.
              {isOwner && ' Edit the trip to add them.'}
            </p>
          )}
        </section>
      )}
      {mapStops.length === 0 && route.places > 0 && isOwner && (
        <p className="mt-3 text-sm text-stone-600">Want a map and distances here? Edit the trip and put its start, stops and end on the map.</p>
      )}
    </>
  )
}
