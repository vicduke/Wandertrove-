import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { Pager } from '../components/Pager'
import { Spinner } from '../components/Spinner'
import { TripsOnMap } from '../components/TripsOnMap'
import { formatRange, todayIso } from '../lib/dates'
import { parsePage, totalPages } from '../lib/search'
import { countMyTrips, listMyTrips, type TripsTab } from '../lib/trips'
import { usePageTitle } from '../lib/usePageTitle'

const TABS: { id: TripsTab; label: string }[] = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
]

export function TripsPage() {
  const { user } = useAuth()
  const userId = user!.id
  usePageTitle('My trips')
  const [params, setParams] = useSearchParams()
  const onMap = params.get('show') === 'map'
  const tab: TripsTab = params.get('show') === 'past' ? 'past' : 'upcoming'
  const page = parsePage(params.get('page'))
  const today = todayIso()

  const counts = useQuery({ queryKey: ['trips', userId, 'counts', today], queryFn: () => countMyTrips(userId, today) })
  const { data, isPending, isPlaceholderData, error } = useQuery({
    queryKey: ['trips', userId, tab, page, today],
    queryFn: () => listMyTrips({ userId, tab, page, today }),
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[2] === tab ? previous : undefined),
    enabled: !onMap,
  })

  function go(nextTab: TripsTab, nextPage = 1) {
    const p = new URLSearchParams()
    if (nextTab === 'past') p.set('show', 'past')
    if (nextPage > 1) p.set('page', String(nextPage))
    setParams(p)
  }

  const noTripsAtAll = counts.data ? counts.data.upcoming + counts.data.past === 0 : false
  const other: TripsTab = tab === 'upcoming' ? 'past' : 'upcoming'

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">My trips</h1>
        <Link to="/trips/new" className="btn btn-primary">
          Add trip
        </Link>
      </div>

      {!noTripsAtAll && (
        <nav aria-label="Which trips to show" className="tabs">
          {TABS.map((t) => (
            <Link
              key={t.id}
              to={t.id === 'past' ? '/trips?show=past' : '/trips'}
              aria-current={!onMap && tab === t.id ? 'page' : undefined}
              className="tab"
            >
              {t.label}
              {counts.data ? ` (${counts.data[t.id]})` : ''}
            </Link>
          ))}
          <Link to="/trips?show=map" aria-current={onMap ? 'page' : undefined} className="tab">
            Map
          </Link>
        </nav>
      )}

      {onMap && !noTripsAtAll && <TripsOnMap mine userId={userId} />}

      {!onMap && isPending && <Spinner />}
      {error && (
        <p role="alert" className="text-red-700">
          Could not load your trips: {error.message}
        </p>
      )}
      {noTripsAtAll && <p className="empty">No trips yet. Plan your first one with &ldquo;Add trip&rdquo;.</p>}
      {!onMap && !noTripsAtAll && data && data.trips.length === 0 && (
        <p className="empty">
          {page > 1 ? `There is no page ${page}. ` : tab === 'upcoming' ? 'Nothing coming up. ' : 'No past trips. '}
          {page > 1 ? (
            <button type="button" onClick={() => go(tab)} className="link cursor-pointer">
              Go to the first page
            </button>
          ) : (
            counts.data &&
            counts.data[other] > 0 && (
              <button type="button" onClick={() => go(other)} className="link cursor-pointer">
                See your {other} trips
              </button>
            )
          )}
        </p>
      )}
      <ul aria-busy={isPlaceholderData} className={`space-y-3 ${isPlaceholderData ? 'opacity-60' : ''}`}>
        {!onMap && data?.trips.map((t) => (
          <li key={t.id}>
            <Link to={`/trips/${t.id}`} className="card card-link block p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 font-semibold break-words">{t.name}</h2>
                {t.is_public && <span className="badge-public">Public</span>}
              </div>
              <p className="text-sm text-stone-600">
                {t.locations?.name} &middot; {formatRange(t.start_date, t.end_date)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      {!onMap && data && data.trips.length > 0 && <Pager page={page} pages={totalPages(data.count)} onPage={(p) => go(tab, p)} />}
    </div>
  )
}
