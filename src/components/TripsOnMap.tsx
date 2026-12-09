import { useQuery } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { listTripPins } from '../lib/trips'
import { Spinner } from './Spinner'

// Leaflet is only downloaded when the map is opened.
const TripsMap = lazy(() => import('./TripsMap'))

/** Trips as pins on a map of Kenya. mine = the signed-in user's own trips; otherwise everything posted on Explore. */
export function TripsOnMap({ mine, userId }: { mine: boolean; userId: string | null }) {
  const { data, isPending, error } = useQuery({ queryKey: mine ? ['trips', userId, 'pins'] : ['explore', 'pins'], queryFn: () => listTripPins(mine), staleTime: 60_000 })
  if (isPending) return <Spinner />
  if (error) return <p role="alert" className="text-red-700">Could not load the map: {error.message}</p>
  return (
    <section aria-label={mine ? 'My trips on a map' : 'Posted trips on a map'}>
      <Suspense fallback={<Spinner />}>
        <TripsMap pins={data} label={mine ? 'Map of my trips' : 'Map of posted trips'} showAuthor={!mine} />
      </Suspense>
      <p data-pin-count className="mt-2 text-sm text-stone-600">
        {data.length === 0
          ? mine
            ? 'None of your trips are on the map yet. Give a trip a start point or put a stop on the map, and it appears here.'
            : 'No posted trips are on the map yet.'
          : `${data.length} ${data.length === 1 ? 'trip' : 'trips'} on the map. Tap a pin to see the trip, then its name to open it.`}
        {data.length > 0 && ' Trips without a start point or a stop on the map are not shown.'}
      </p>
    </section>
  )
}
