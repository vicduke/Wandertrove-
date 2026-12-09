import { supabase } from './supabase'

export const PHOTO_MAX_SIDE = 1600
export const PHOTO_MAX_INPUT_BYTES = 20 * 1024 * 1024
const BUCKET = 'trip-photos'

/** The size to shrink a w x h picture to so its longer side is at most `max`. Small pictures are left alone. */
export function fitWithin(w: number, h: number, max = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

export function validatePhotoFile(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith('image/')) return 'Choose a picture.'
  if (file.size > PHOTO_MAX_INPUT_BYTES) return 'That picture is too large (20 MB maximum).'
  return null
}

/** Shrinks a picture and saves it as JPEG, so uploads are quick even on a slow connection. */
async function shrink(file: File): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Could not read that picture. Try a JPEG or PNG.')
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  if (!blob) throw new Error('Could not process that picture')
  return blob
}

/** Uploads one picture into the signed-in user's folder and returns its path, which is what a stop stores. */
export async function uploadStopPhoto(userId: string, file: File): Promise<string> {
  const problem = validatePhotoFile(file)
  if (problem) throw new Error(problem)
  const blob = await shrink(file)
  const path = `${userId}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw new Error('Could not upload the picture. Check your connection and try again.')
  return path
}

/** Best effort: removes a picture that was uploaded but then taken off the stop before saving. */
export async function removeStopPhoto(path: string): Promise<void> {
  await supabase.storage.from(BUCKET).remove([path])
}

/** The address of a stored picture. Only ever points at our own storage. */
export function photoUrl(path: string): string {
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}
