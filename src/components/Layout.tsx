import { useQuery } from '@tanstack/react-query'
import { Suspense, useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { countIncomingRequests } from '../lib/connections'
import { countUnread } from '../lib/messages'
import { supabase } from '../lib/supabase'
import { ErrorBoundary } from './ErrorBoundary'
import { OfflineBanner } from './OfflineBanner'
import { Spinner } from './Spinner'

const navLink =
  'inline-flex min-h-11 items-center rounded-full px-3 text-stone-700 hover:bg-amber-50 hover:text-amber-900 aria-[current=page]:bg-amber-100 aria-[current=page]:font-semibold aria-[current=page]:text-amber-900 sm:min-h-9'
const navButton = 'inline-flex min-h-11 cursor-pointer items-center rounded-full border border-stone-300 bg-white px-4 text-stone-800 hover:border-amber-700 hover:bg-amber-50 sm:min-h-9'
const navCta = 'inline-flex min-h-11 cursor-pointer items-center rounded-full bg-amber-800 px-4 font-medium text-white hover:bg-amber-900 sm:min-h-9'

export function Layout() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const firstRender = useRef(true)
  // Unread messages plus connection requests waiting for an answer, checked every half minute.
  const inbox = useQuery({
    queryKey: ['inbox-count', user?.id],
    queryFn: async () => (await Promise.all([countUnread(user!.id), countIncomingRequests(user!.id)])).reduce((a, b) => a + b, 0),
    enabled: !!user,
    refetchInterval: 30_000,
  })
  const waiting = inbox.data ?? 0

  // After moving to another page, put keyboard and screen-reader focus at the top of the new content.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [pathname])

  async function logOut() {
    // Step onto a public page first. Otherwise, logging out from a protected page makes the route
    // guard remember that page, and the next login returns there instead of starting at My trips.
    navigate('/', { replace: true })
    await supabase.auth.signOut()
    navigate('/login', { replace: true })
  }

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-amber-900">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-stone-200 bg-white/95 shadow-sm backdrop-blur">
        <nav aria-label="Main" className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-4 px-4 py-1.5 sm:py-2.5">
          <Link to="/" className="inline-flex min-h-11 items-center gap-2 text-lg font-bold tracking-tight text-amber-900">
            <img src="/logo.webp" alt="" width={32} height={34} className="h-8 w-auto" />
            WanderTrove
          </Link>
          <div className="flex flex-wrap items-center gap-1 text-sm">
            <NavLink to="/explore" className={navLink}>
              Explore
            </NavLink>
            {user ? (
              <>
                <NavLink to="/trips" className={navLink}>
                  My trips
                </NavLink>
                <NavLink to="/messages" className={navLink}>
                  Messages
                  {waiting > 0 && (
                    <span className="ml-1 rounded-full bg-amber-800 px-1.5 text-xs font-bold text-white">
                      {waiting > 99 ? '99+' : waiting}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </NavLink>
                <NavLink to="/profile" className={navLink}>
                  Profile
                </NavLink>
                <button type="button" onClick={logOut} className={navButton}>
                  Log out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className={navLink}>
                  Log in
                </NavLink>
                <Link to="/signup" className={navCta}>
                  Sign up
                </Link>
              </>
            )}
          </div>
        </nav>
      </header>
      <OfflineBanner />
      <main id="main" ref={main} tabIndex={-1} className="mx-auto max-w-3xl px-4 pt-5 pb-16 outline-none">
        {/* The key gives every page a fresh boundary, so leaving a crashed page clears the error. */}
        <ErrorBoundary key={pathname}>
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
    </>
  )
}
