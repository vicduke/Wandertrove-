import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { lazy, useEffect } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthProvider'
import { GuestRoute, ProtectedRoute } from './auth/ProtectedRoute'
import { Layout } from './components/Layout'
import { persistOptions, queryClient } from './lib/queryClient'
import { HomePage } from './pages/HomePage'
import { NotFoundPage } from './pages/NotFoundPage'

// Each screen is downloaded when it is first opened, so the first visit stays quick.
const ConversationPage = lazy(() => import('./pages/ConversationPage').then((m) => ({ default: m.ConversationPage })))
const EditTripPage = lazy(() => import('./pages/EditTripPage').then((m) => ({ default: m.EditTripPage })))
const ExplorePage = lazy(() => import('./pages/ExplorePage').then((m) => ({ default: m.ExplorePage })))
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })))
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })))
const NewTripPage = lazy(() => import('./pages/NewTripPage').then((m) => ({ default: m.NewTripPage })))
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })))
const SharedTripPage = lazy(() => import('./pages/SharedTripPage').then((m) => ({ default: m.SharedTripPage })))
const SignUpPage = lazy(() => import('./pages/SignUpPage').then((m) => ({ default: m.SignUpPage })))
const TripDetailPage = lazy(() => import('./pages/TripDetailPage').then((m) => ({ default: m.TripDetailPage })))
const TripsPage = lazy(() => import('./pages/TripsPage').then((m) => ({ default: m.TripsPage })))
const UserPage = lazy(() => import('./pages/UserPage').then((m) => ({ default: m.UserPage })))

/** Once the first screen is up and the browser is idle, fetch the screens people open next, so moving around is instant. */
function useWarmScreens() {
  useEffect(() => {
    const warm = () => {
      void import('./pages/ExplorePage')
      void import('./pages/TripsPage')
      void import('./pages/TripDetailPage')
      void import('./pages/LoginPage')
    }
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warm, { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = setTimeout(warm, 1500)
    return () => clearTimeout(id)
  }, [])
}

export default function App() {
  useWarmScreens()
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<HomePage />} />
              <Route path="explore" element={<ExplorePage />} />
              <Route path="u/:username" element={<UserPage />} />
              {/* Visible without logging in; the database only returns public trips (or your own). */}
              <Route path="trips/:id" element={<TripDetailPage />} />
              {/* A trip opened from its share link. */}
              <Route path="s/:token" element={<SharedTripPage />} />
              {/* Reached from the emailed link, which signs the person in just long enough to pick a new password. */}
              <Route path="reset-password" element={<ResetPasswordPage />} />
              <Route element={<GuestRoute />}>
                <Route path="login" element={<LoginPage />} />
                <Route path="signup" element={<SignUpPage />} />
                <Route path="forgot-password" element={<ForgotPasswordPage />} />
              </Route>
              <Route element={<ProtectedRoute />}>
                <Route path="trips" element={<TripsPage />} />
                <Route path="trips/new" element={<NewTripPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="messages/:username" element={<ConversationPage />} />
                <Route path="trips/:id/edit" element={<EditTripPage />} />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </PersistQueryClientProvider>
  )
}
