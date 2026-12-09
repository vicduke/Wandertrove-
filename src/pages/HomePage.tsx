import { Link } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { usePageTitle } from '../lib/usePageTitle'

const FEATURES = [
  { icon: '🗺️', title: 'Plan the route', text: 'Set a start, an end and the stops in between. See the whole route and the distance on a map of Kenya.' },
  { icon: '📸', title: 'Keep the memories', text: 'Add pictures and notes to every stop, day by day.' },
  { icon: '🤝', title: 'Share and connect', text: 'Post trips or trip ideas, like and comment, and message the people you connect with.' },
]

export function HomePage() {
  const { user } = useAuth()
  usePageTitle()
  return (
    <div>
      <section className="rounded-2xl bg-gradient-to-br from-amber-900 via-amber-800 to-orange-700 px-5 py-10 text-center text-white shadow-md sm:px-10 sm:py-14">
        <img src="/logo.webp" alt="" width={160} height={170} className="mx-auto mb-4 h-28 w-auto rounded-2xl bg-white/95 p-2 shadow sm:h-32" />
        <h1 className="text-3xl font-extrabold sm:text-4xl">Your No. 1 trip planner</h1>
        <p className="mx-auto mt-3 max-w-xl text-amber-50">Plan trips, add stops and see them on a map. Post them for others to like and comment on, and message the people you connect with.</p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          {user ? (
            <Link to="/trips" className="btn bg-white text-amber-900 shadow hover:bg-amber-50">
              My trips
            </Link>
          ) : (
            <Link to="/signup" className="btn bg-white text-amber-900 shadow hover:bg-amber-50">
              Get started
            </Link>
          )}
          <Link to="/explore" className="btn border border-white/70 text-white hover:bg-white/10">
            Explore trips
          </Link>
          {!user && (
            <Link to="/login" className="btn border border-white/70 text-white hover:bg-white/10">
              Log in
            </Link>
          )}
        </div>
      </section>
      <ul className="mt-6 grid gap-3 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <li key={f.title} className="card p-4">
            <span aria-hidden="true" className="text-2xl">
              {f.icon}
            </span>
            <h2 className="mt-1 font-semibold">{f.title}</h2>
            <p className="mt-1 text-sm text-stone-600">{f.text}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
