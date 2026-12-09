import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { formatRange, timeAgo, todayIso } from '../lib/dates'
import { photoUrl } from '../lib/photos'
import { avatarUrl } from '../lib/profile'
import { getTrip, type PublicTrip } from '../lib/trips'
import { Avatar } from './Avatar'
import { LikeButton } from './LikeButton'
import { SendTripButton } from './SendTripButton'
import { ShareButton } from './ShareButton'

interface Props {
  trips: PublicTrip[]
  /** Dimmed while the next page is loading. */
  busy?: boolean
  /** Hide the author line when the whole list is one person's (their profile page). */
  showAuthor?: boolean
}

/** A trip can be posted before it happens (a plan), afterwards (a trip report), or with no dates at all (an idea). */
function status(t: PublicTrip, today: string): { text: string; style: string } {
  if (!t.start_date || !t.end_date) return { text: 'Trip idea', style: 'bg-violet-100 text-violet-900' }
  if (t.end_date < today) return { text: 'Done', style: 'bg-stone-200 text-stone-800' }
  return { text: t.start_date <= today ? 'Happening now' : 'Planned', style: 'bg-sky-100 text-sky-900' }
}

/** The feed: each posted trip with who posted it, a picture, a preview, and like / comment / share / send. */
export function PublicTripList({ trips, busy = false, showAuthor = true }: Props) {
  const today = todayIso()
  const queryClient = useQueryClient()
  // Start fetching a trip as soon as someone points at it, so it opens without a wait.
  const warm = (id: string) => void queryClient.prefetchQuery({ queryKey: ['trip', id], queryFn: () => getTrip(id), staleTime: 30_000 })
  return (
    <ul aria-busy={busy} className={`space-y-4 ${busy ? 'opacity-60' : ''}`}>
      {trips.map((t) => {
        const badge = status(t, today)
        const stops = Number(t.stop_count)
        return (
          <li key={t.id} data-post className="card overflow-hidden" onPointerEnter={() => warm(t.id)}>
            {t.cover_photo && (
              <Link to={`/trips/${t.id}`} tabIndex={-1} aria-hidden="true">
                <img src={photoUrl(t.cover_photo)} alt="" loading="lazy" decoding="async" className="aspect-[16/9] w-full bg-stone-200 object-cover" />
              </Link>
            )}
            <div className="p-4">
              {showAuthor && (
                <div className="mb-3 flex items-center gap-2">
                  <Avatar name={t.display_name} url={avatarUrl(t.user_id, t.avatar_updated_at)} size={36} />
                  <p className="min-w-0 text-sm break-words text-stone-600">
                    <span className="font-medium text-stone-900">{t.display_name}</span>{' '}
                    <Link to={`/u/${t.username}`} className="link">
                      @{t.username}
                    </Link>{' '}
                    &middot; {timeAgo(t.posted_at)}
                  </p>
                </div>
              )}
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 text-lg font-semibold break-words">
                  <Link to={`/trips/${t.id}`} className="hover:underline">
                    {t.name}
                  </Link>
                </h2>
                <span className={`badge mt-1 ${badge.style}`}>{badge.text}</span>
              </div>
              <p className="mt-1 text-sm break-words text-stone-600">
                {t.location_name} &middot; {formatRange(t.start_date, t.end_date)}
                {!t.start_date && t.day_count ? ` · ${t.day_count} ${t.day_count === 1 ? 'day' : 'days'}` : ''}
                {stops > 0 && ` · ${stops} ${stops === 1 ? 'stop' : 'stops'}`}
              </p>
              {t.notes_preview && <p className="mt-2 line-clamp-3 break-words whitespace-pre-wrap">{t.notes_preview}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
                <LikeButton tripId={t.id} liked={t.liked_by_me} count={Number(t.like_count)} />
                <Link
                  to={`/trips/${t.id}#comments`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 text-sm text-stone-700 shadow-sm hover:border-amber-700 sm:min-h-9"
                >
                  <span aria-hidden="true">💬</span>
                  <span className="sr-only">Comments:</span> {Number(t.comment_count)}
                </Link>
                <ShareButton path={`/trips/${t.id}`} title={t.name} />
                <SendTripButton tripId={t.id} />
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
