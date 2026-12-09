import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { Avatar } from '../components/Avatar'
import { Field } from '../components/Field'
import { Spinner } from '../components/Spinner'
import { validateAvatarFile } from '../lib/avatar'
import { avatarUrl, deleteAccount, getProfile, removeAvatar, updateProfile, uploadAvatar } from '../lib/profile'
import { passwordSchema, profileSchema, type PasswordValues, type ProfileValues } from '../lib/schemas'
import { supabase } from '../lib/supabase'
import { usePageTitle } from '../lib/usePageTitle'

export function ProfilePage() {
  const { user } = useAuth()
  const userId = user!.id
  usePageTitle('Profile')
  const { data: profile, isPending, error } = useQuery({ queryKey: ['profile', userId], queryFn: () => getProfile(userId) })

  if (isPending) return <Spinner />
  if (error) return <p role="alert" className="text-red-700">Could not load your profile: {error.message}</p>

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="page-title">Profile</h1>
        <Link to={`/u/${profile.username}`} className="link text-sm">
          View your public page
        </Link>
      </div>
      <AvatarSection userId={userId} name={profile.display_name} url={avatarUrl(userId, profile.avatar_updated_at)} />
      <DetailsForm userId={userId} email={user?.email} initial={{ username: profile.username, displayName: profile.display_name }} />
      <PasswordForm />
      <DeleteAccount userId={userId} username={profile.username} />
    </div>
  )
}

function AvatarSection({ userId, name, url }: { userId: string; name: string; url: string | null }) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setMessage(null)
    try {
      await action()
      await queryClient.invalidateQueries({ queryKey: ['profile', userId] })
      setMessage({ ok: true, text: success })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong' })
    } finally {
      setBusy(false)
    }
  }

  function onPick(file: File | undefined) {
    if (!file) return
    const problem = validateAvatarFile(file)
    if (problem) return setMessage({ ok: false, text: problem })
    void run(() => uploadAvatar(userId, file), 'Picture updated.')
    if (input.current) input.current.value = ''
  }

  return (
    <section aria-labelledby="avatar-h" className="flex items-center gap-4">
      <Avatar name={name} url={url} size={96} />
      <div>
        <h2 id="avatar-h" className="font-semibold">
          Profile picture
        </h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="peer sr-only" id="avatar-file" disabled={busy} onChange={(e) => onPick(e.target.files?.[0])} />
          <label htmlFor="avatar-file" className="btn btn-sm btn-secondary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-amber-700">
            {busy ? 'Working...' : 'Choose picture'}
          </label>
          {url && (
            <button type="button" disabled={busy} onClick={() => run(() => removeAvatar(userId), 'Picture removed.')} className="btn btn-sm btn-danger">
              Remove
            </button>
          )}
        </div>
        {message && (
          <p role={message.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${message.ok ? 'text-green-800' : 'text-red-700'}`}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  )
}

function DetailsForm({ userId, email, initial }: { userId: string; email?: string; initial: ProfileValues }) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileValues>({ resolver: zodResolver(profileSchema), defaultValues: initial })

  async function onSubmit(values: ProfileValues) {
    setMessage(null)
    try {
      await updateProfile(userId, values)
      await queryClient.invalidateQueries({ queryKey: ['profile', userId] })
      setMessage({ ok: true, text: 'Saved.' })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'Could not save' })
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="max-w-sm space-y-4" aria-labelledby="details-h">
      <h2 id="details-h" className="font-semibold">
        Your details
      </h2>
      <Field label="Name" autoComplete="name" error={errors.displayName} {...register('displayName')} />
      <Field label="Username" autoComplete="username" autoCapitalize="none" spellCheck={false} error={errors.username} {...register('username')} />
      <p className="text-sm break-words text-stone-600">Email: {email} (only you can see this)</p>
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-green-800' : 'text-red-700'}`}>
          {message.text}
        </p>
      )}
      <button disabled={isSubmitting} className="btn btn-primary">
        {isSubmitting ? 'Saving...' : 'Save details'}
      </button>
    </form>
  )
}

function PasswordForm() {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PasswordValues>({ resolver: zodResolver(passwordSchema) })

  async function onSubmit(values: PasswordValues) {
    setMessage(null)
    const { error } = await supabase.auth.updateUser({ password: values.password })
    if (error) return setMessage({ ok: false, text: error.message })
    reset()
    setMessage({ ok: true, text: 'Password changed.' })
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="max-w-sm space-y-4" aria-labelledby="password-h">
      <h2 id="password-h" className="font-semibold">
        Change password
      </h2>
      <Field label="New password" type="password" autoComplete="new-password" error={errors.password} {...register('password')} />
      <Field label="Confirm new password" type="password" autoComplete="new-password" error={errors.confirm} {...register('confirm')} />
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-green-800' : 'text-red-700'}`}>
          {message.text}
        </p>
      )}
      <button disabled={isSubmitting} className="btn btn-primary">
        {isSubmitting ? 'Changing...' : 'Change password'}
      </button>
    </form>
  )
}

function DeleteAccount({ userId, username }: { userId: string; username: string }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = typed.trim().toLowerCase() === username.toLowerCase()

  async function onDelete() {
    setBusy(true)
    setError(null)
    try {
      await deleteAccount(userId)
      navigate('/', { replace: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the account')
      setBusy(false)
    }
  }

  return (
    <div className="max-w-sm border-t border-stone-300 pt-6">
      <h2 id="delete-h" className="font-semibold">
        Delete account
      </h2>
      <p className="mt-1 text-sm text-stone-600">Removes your account, profile picture, and every trip, stop and share link you have made. This cannot be undone.</p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="btn btn-danger mt-3">
          Delete my account
        </button>
      ) : (
        <form
          aria-labelledby="delete-h"
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (matches && !busy) void onDelete()
          }}
        >
          <div>
            <label htmlFor="delete-confirm" className="block text-sm font-medium">
              Type your username ({username}) to confirm
            </label>
            <input id="delete-confirm" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} className="input" />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button disabled={!matches || busy} className="btn bg-red-700 text-white hover:bg-red-800">
              {busy ? 'Deleting...' : 'Delete everything for good'}
            </button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setTyped('') }} className="btn btn-secondary">
              Keep my account
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
