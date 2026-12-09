import { useContext, useId, useRef, useState } from 'react'
import { AuthContext } from '../auth/AuthContext'
import { photoUrl, removeStopPhoto, uploadStopPhoto } from '../lib/photos'
import { MAX_STOP_PHOTOS } from '../lib/schemas'

interface Props {
  /** "stop 2" - used in button names. */
  what: string
  photos: string[]
  onChange: (photos: string[]) => void
}

/** Pictures on one stop in the trip form: add from the phone or computer, see them, take them off. */
export function StopPhotos({ what, photos, onChange }: Props) {
  const userId = useContext(AuthContext)?.user?.id
  const inputId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState<string | null>(null)
  /** Pictures added since the form opened. Only these are deleted from storage when taken off again. */
  const fresh = useRef(new Set<string>())
  const room = MAX_STOP_PHOTOS - photos.length

  async function onPick(files: FileList | null) {
    if (!files || !userId) return
    const chosen = [...files].slice(0, room)
    setError(files.length > room ? `Only ${MAX_STOP_PHOTOS} pictures fit on a stop; the rest were left out.` : null)
    setBusy(chosen.length)
    const added: string[] = []
    for (const file of chosen) {
      try {
        const path = await uploadStopPhoto(userId, file)
        fresh.current.add(path)
        added.push(path)
        onChange([...photos, ...added])
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not upload the picture.')
      }
      setBusy((n) => n - 1)
    }
    if (input.current) input.current.value = ''
  }

  function onRemove(path: string) {
    onChange(photos.filter((p) => p !== path))
    if (fresh.current.delete(path)) void removeStopPhoto(path)
  }

  return (
    <div>
      <p className="text-sm font-medium">Pictures</p>
      {photos.length > 0 && (
        <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map((path, n) => (
            <li key={path} className="relative">
              <img src={photoUrl(path)} alt={`Picture ${n + 1} of ${what}`} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              <button type="button" onClick={() => onRemove(path)} aria-label={`Remove picture ${n + 1} of ${what}`} className="absolute top-1 right-1 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-black/70 text-lg leading-none text-white hover:bg-black">
                &times;
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className={`btn btn-sm btn-secondary ${room <= 0 || busy > 0 || !userId ? 'pointer-events-none opacity-60' : ''}`}>
          {busy > 0 ? `Uploading ${busy}...` : 'Add pictures'}
          <span className="sr-only"> to {what}</span>
        </label>
        <input ref={input} id={inputId} type="file" accept="image/*" multiple disabled={room <= 0 || busy > 0 || !userId} onChange={(e) => onPick(e.target.files)} className="sr-only" />
        <span className="text-sm text-stone-600">
          {photos.length} of {MAX_STOP_PHOTOS}
        </span>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}
