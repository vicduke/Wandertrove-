import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { Pager } from '../components/Pager'
import { PostTrip } from '../components/PostTrip'
import { PublicTripList } from '../components/PublicTripList'
import { Spinner } from '../components/Spinner'
import { TripsOnMap } from '../components/TripsOnMap'
import { isIsoDate } from '../lib/dates'
import { parsePage, parseSort, SORT_LABELS, SORTS, totalPages, type Sort } from '../lib/search'
import { listPublicTrips } from '../lib/trips'
import { usePageTitle } from '../lib/usePageTitle'

interface Filters {
  q: string
  sort: Sort
  from: string | null
  to: string | null
  /** Only people I am connected with. */
  mine: boolean
  page: number
  /** Trips as a list (the feed) or as pins on a map. */
  view: 'list' | 'map'
}

export function ExplorePage() {
  // Everything lives in the address bar, so a search can be shared or bookmarked and Back works.
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const from = params.get('from')
  const to = params.get('to')
  const filters: Filters = {
    q: params.get('q') ?? '',
    sort: parseSort(params.get('sort')),
    from: isIsoDate(from) ? from : null,
    to: isIsoDate(to) ? to : null,
    mine: !!user && params.get('show') === 'connections',
    page: parsePage(params.get('page')),
    view: params.get('view') === 'map' ? 'map' : 'list',
  }
  const { q: query, sort, page } = filters
  usePageTitle(query ? `Trips matching "${query}"` : 'Explore trips')

  const { data, isPending, isPlaceholderData, error } = useQuery({
    // The signed-in user is part of the key because each row says whether they liked it.
    queryKey: ['explore', filters, user?.id ?? null],
    queryFn: () => listPublicTrips({ query, page, sort, from: filters.from, to: filters.to, connectionsOnly: filters.mine }),
    placeholderData: (previous) => previous,
    enabled: filters.view === 'list',
  })

  /** Change some filters. Anything except a page change goes back to page 1. */
  function go(change: Partial<Filters>) {
    const next = { ...filters, page: 1, ...change }
    const p = new URLSearchParams()
    if (next.q) p.set('q', next.q)
    if (next.sort !== 'newest') p.set('sort', next.sort)
    if (next.from) p.set('from', next.from)
    if (next.to) p.set('to', next.to)
    if (next.mine) p.set('show', 'connections')
    if (next.page > 1) p.set('page', String(next.page))
    if (next.view === 'map') p.set('view', 'map')
    setParams(p)
  }

  const pages = data ? totalPages(data.count) : 1
  const filtered = !!(filters.from || filters.to)
  const empty = !!data && data.trips.length === 0

  return (
    <div>
      <h1 className="page-title">Explore trips</h1>
      <p className="mb-4 text-stone-600">Trips people have posted. Like them, comment, share them, or post your own.</p>
      {user && <PostTrip userId={user.id} />}
      <nav aria-label="How to show the trips" className="tabs">
        <button type="button" aria-current={filters.view === 'list' ? 'page' : undefined} onClick={() => go({ view: 'list', page })} className="tab cursor-pointer">
          List
        </button>
        <button type="button" aria-current={filters.view === 'map' ? 'page' : undefined} onClick={() => go({ view: 'map' })} className="tab cursor-pointer">
          Map
        </button>
      </nav>
      {filters.view === 'map' ? <TripsOnMap mine={false} userId={user?.id ?? null} /> : <>
      <SearchForm query={query} onSearch={(q) => go({ q })} />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <label htmlFor="sort" className="block text-sm font-medium">
            Sort by
          </label>
          <select id="sort" value={sort} onChange={(e) => go({ sort: parseSort(e.target.value) })} className="input">
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="from" className="block text-sm font-medium">
            Happening from
          </label>
          <input id="from" type="date" value={filters.from ?? ''} max={filters.to ?? undefined} onChange={(e) => go({ from: e.target.value || null })} className="input" />
        </div>
        <div>
          <label htmlFor="to" className="block text-sm font-medium">
            Happening until
          </label>
          <input id="to" type="date" value={filters.to ?? ''} min={filters.from ?? undefined} onChange={(e) => go({ to: e.target.value || null })} className="input" />
        </div>
      </div>

      {user && (
        <label className="mb-4 flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={filters.mine} onChange={(e) => go({ mine: e.target.checked })} />
          Only people I am connected with
        </label>
      )}

      {isPending && <Spinner />}
      {error && (
        <p role="alert" className="text-red-700">
          Could not load trips: {error.message}
        </p>
      )}
      {empty && (
        <p className="empty">
          {page > 1
            ? `There is no page ${page}. `
            : query
              ? `No public trips found for "${query}"${filtered ? ' in those dates' : ''}. `
              : filtered
                ? 'No public trips in those dates. '
                : filters.mine
                  ? 'The people you are connected with have not posted any trips yet.'
                  : 'No public trips yet. Be the first: post one of your trips.'}
          {(page > 1 || filtered) && (
            <button type="button" onClick={() => go(page > 1 ? { page: 1 } : { from: null, to: null })} className="link cursor-pointer">
              {page > 1 ? 'Go to the first page' : 'Clear the dates'}
            </button>
          )}
        </p>
      )}

      {data && <PublicTripList trips={data.trips} busy={isPlaceholderData} />}
      {!empty && <Pager page={page} pages={pages} onPage={(p) => go({ page: p })} />}
      </>}
    </div>
  )
}

function SearchForm({ query, onSearch }: { query: string; onSearch: (q: string) => void }) {
  const [text, setText] = useState(query)
  // When the search in the address bar changes (Back button, a shared link), show it in the box.
  const [shown, setShown] = useState(query)
  if (shown !== query) {
    setShown(query)
    setText(query)
  }
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        onSearch(text.trim())
      }}
      className="mb-3 flex gap-2"
    >
      <label htmlFor="q" className="sr-only">
        Search trips, places and stops
      </label>
      <input id="q" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search trips, places and stops" className="input mt-0 min-w-0" />
      <button className="btn btn-primary">Search</button>
    </form>
  )
}
