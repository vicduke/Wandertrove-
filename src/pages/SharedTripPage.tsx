import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { CopyTripButton } from '../components/CopyTripButton'
import { Spinner } from '../components/Spinner'
import { TripView } from '../components/TripView'
import { getSharedTrip } from '../lib/trips'
import { usePageTitle } from '../lib/usePageTitle'

/** A trip opened from its share link (/s/<token>). Works without logging in. */
export function SharedTripPage() {
  const { token = '' } = useParams()
  const { user } = useAuth()
  const { data: trip, isPending, error } = useQuery({ queryKey: ['shared', token], queryFn: () => getSharedTrip(token) })

  usePageTitle(trip ? trip.name : isPending ? 'Shared trip' : 'Link not found')

  if (isPending) return <Spinner />
  if (error) return <p role="alert" className="text-red-700">Could not load the trip: {error.message}</p>
  if (!trip) {
    return (
      <div className="mt-8 text-center">
        <h1 className="page-title">This share link does not work</h1>
        <p className="mt-2 text-stone-600">The owner may have turned it off, or the link may be incomplete.</p>
        <Link to="/" className="link mt-4 inline-block">
          Back to home
        </Link>
      </div>
    )
  }

  const isOwner = trip.user_id === user?.id
  return (
    <div>
      <TripView
        trip={trip}
        isOwner={isOwner}
        back={{ to: '/', label: 'Home' }}
        banner={<p className="mt-2 rounded bg-amber-100 px-3 py-2 text-sm text-amber-950">{isOwner ? 'This is how people with your share link see this trip.' : 'Shared with you by link.'}</p>}
      />
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {isOwner ? (
          <Link to={`/trips/${trip.id}`} className="btn btn-primary">
            Open your trip
          </Link>
        ) : (
          <CopyTripButton tripId={trip.id} shareToken={token} label="Save a copy to my trips" />
        )}
      </div>
    </div>
  )
}
