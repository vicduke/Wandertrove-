import { QueryClient } from '@tanstack/react-query'
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister'
import type { PersistQueryClientProviderProps } from '@tanstack/react-query-persist-client'

const WEEK = 7 * 24 * 60 * 60 * 1000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Keep fetched data for a week so saved trips can be shown again when there is no connection.
      gcTime: WEEK,
      // What was fetched in the last half minute is shown as it is, without asking the server again.
      // Older data is still shown at once, and quietly refreshed behind it.
      staleTime: 30_000,
    },
  },
})

const STORAGE_KEY = 'wandertrove-saved-trips'

/**
 * Offline viewing: the signed-in user's own trip lists and trip pages are kept in this browser, so
 * they still open without a connection. Only successful ['trips', ...] and ['trip', id] results are
 * saved, and AuthProvider wipes them when someone logs out or a different person logs in.
 */
export const persistOptions: PersistQueryClientProviderProps['persistOptions'] = {
  persister: createSyncStoragePersister({ storage: typeof window === 'undefined' ? undefined : window.localStorage, key: STORAGE_KEY }),
  maxAge: WEEK,
  // Change this when the shape of saved data changes, to throw old copies away.
  buster: 'v2',
  dehydrateOptions: {
    shouldDehydrateQuery: (query) => query.state.status === 'success' && ['trips', 'trip', 'explore'].includes(String(query.queryKey[0])),
  },
}

/** Forget everything fetched for the previous user, in memory and in this browser's storage. */
export async function forgetSavedData() {
  await queryClient.resetQueries()
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage can be unavailable (private browsing); there is nothing saved to remove then.
  }
}
