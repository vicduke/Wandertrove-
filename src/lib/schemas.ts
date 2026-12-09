import { z } from 'zod'

export const loginSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
})

export const signUpSchema = z.object({
  email: z.email('Enter a valid email address'),
  username: z
    .string()
    .regex(/^[A-Za-z0-9_]{3,30}$/, '3-30 characters: letters, numbers and underscores only'),
  displayName: z.string().trim().min(1, 'Enter your name').max(100),
  password: z.string().min(8, 'Use at least 8 characters'),
})

export type LoginValues = z.infer<typeof loginSchema>
export type SignUpValues = z.infer<typeof signUpSchema>

export const STOP_TYPES = ['fuel', 'food', 'sleep', 'sight', 'other'] as const
/** The ready-made stop types. A stop can also have a type the user typed themselves. */
export const STOP_TYPE_LABELS: Record<string, string> = {
  fuel: 'Fuel',
  food: 'Food',
  sleep: 'Sleep',
  sight: 'Sight',
  other: 'Other',
}
export const MAX_STOPS = 50
export const STOP_TYPE_MAX = 40
export const MAX_STOP_PHOTOS = 6
export const MAX_DAY = 366

/** How a stop's type is shown: the ready-made label, or the user's own words as typed. */
export function stopTypeLabel(type: string): string {
  return STOP_TYPE_LABELS[type] ?? type
}

export function isPresetStopType(type: string): boolean {
  return (STOP_TYPES as readonly string[]).includes(type)
}

const HALF_POSITION = 'This place has half a map position. Find it on the map again.'

/** Where the trip starts or ends. Optional: an empty name with no position means "not set". */
const routePointSchema = z
  .object({
    name: z.string().trim().max(255, 'Keep the name under 255 characters'),
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
  })
  .refine((p) => (p.lat === null) === (p.lng === null), { path: ['name'], message: HALF_POSITION })
  .refine((p) => p.lat === null || p.name !== '', { path: ['name'], message: 'Name this place, or take it off the map' })

export const EMPTY_POINT = { name: '', lat: null, lng: null } as const

const stopSchema = z
  .object({
    name: z.string().trim().min(1, 'Name this stop').max(255),
    // One of STOP_TYPES, or anything the user typed.
    type: z.string().trim().min(1, 'Choose a type or type your own').max(STOP_TYPE_MAX, `Keep the type under ${STOP_TYPE_MAX} characters`),
    // Where the stop is on the map. Both empty means it has no pin.
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
    // Optional details. Empty text means "not set".
    // Which day of the trip: "" (not set) or "1", "2", ... A form field, so it is text.
    day: z.string().regex(/^(|[1-9]\d{0,2})$/, 'Type a day number, like 1 or 2').refine((d) => d === '' || Number(d) <= MAX_DAY, `Day ${MAX_DAY} is the highest`),
    notes: z.string().max(1000, 'Stop notes are limited to 1000 characters'),
    // Paths of uploaded photos in our own storage.
    photos: z.array(z.string()).max(MAX_STOP_PHOTOS, `A stop can have at most ${MAX_STOP_PHOTOS} photos`),
  })
  .refine((s) => (s.lat === null) === (s.lng === null), { path: ['name'], message: HALF_POSITION })

/** A new, empty stop for the trip form. */
export const EMPTY_STOP = { name: '', type: 'food', lat: null, lng: null, day: '', notes: '', photos: [] as string[] }

/** How many days a dated trip covers (1 for a day trip), or null when it has no (valid) dates. */
export function tripDays(start: string | null | undefined, end: string | null | undefined): number | null {
  if (!start || !end || end < start) return null
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1
  return Number.isFinite(days) ? days : null
}

export const tripSchema = z
  .object({
    name: z.string().trim().min(1, 'Give your trip a name').max(255, 'Keep the name under 255 characters'),
    location: z.string().trim().min(1, 'Enter a location').max(255, 'Keep the location under 255 characters'),
    // Dates are optional: a trip can be an idea with "Day 1, Day 2" and no dates yet. Both or neither.
    startDate: z.string(),
    endDate: z.string(),
    notes: z.string().max(5000, 'Notes are limited to 5000 characters'),
    isPublic: z.boolean(),
    start: routePointSchema,
    end: routePointSchema,
    stops: z.array(stopSchema).max(MAX_STOPS, `A trip can have at most ${MAX_STOPS} stops`),
  })
  .refine((t) => !!t.startDate || !t.endDate, { path: ['startDate'], message: 'Pick a start date too, or clear the end date' })
  .refine((t) => !t.startDate || !!t.endDate, { path: ['endDate'], message: 'Pick an end date too, or clear the start date' })
  .refine((t) => !t.startDate || !t.endDate || t.endDate >= t.startDate, {
    path: ['endDate'],
    message: 'End date cannot be before the start date',
  })
  .superRefine((t, ctx) => {
    const days = tripDays(t.startDate, t.endDate)
    if (days == null) return
    t.stops.forEach((s, i) => {
      if (/^\d+$/.test(s.day) && Number(s.day) > days) {
        ctx.addIssue({ code: 'custom', path: ['stops', i, 'day'], message: days === 1 ? 'This trip is one day long' : `This trip is ${days} days long` })
      }
    })
  })

export type TripFormValues = z.infer<typeof tripSchema>
export type StopFormValues = TripFormValues['stops'][number]

export const forgotPasswordSchema = z.object({ email: z.email('Enter a valid email address') })
export type ForgotPasswordValues = z.infer<typeof forgotPasswordSchema>

export const profileSchema = z.object({
  username: z.string().regex(/^[A-Za-z0-9_]{3,30}$/, '3-30 characters: letters, numbers and underscores only'),
  displayName: z.string().trim().min(1, 'Enter your name').max(100),
})

export const passwordSchema = z
  .object({
    password: z.string().min(8, 'Use at least 8 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })

export type ProfileValues = z.infer<typeof profileSchema>
export type PasswordValues = z.infer<typeof passwordSchema>
