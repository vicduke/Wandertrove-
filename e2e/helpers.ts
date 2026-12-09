import { expect, type Page } from '@playwright/test'

export interface TestUser {
  email: string
  username: string
  name: string
  password: string
}

/** A user nobody has used before, so tests never collide with each other or with earlier runs. */
export function newUser(tag = 'user'): TestUser {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  return { email: `e2e-${id}@example.com`, username: `e2e_${id}`, name: `E2E ${tag}`, password: 'correct-horse-battery' }
}

export function uniqueLabel(prefix: string): string {
  return `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

export async function signUp(page: Page, user: TestUser) {
  await page.goto('/signup')
  await page.getByLabel('Name', { exact: true }).fill(user.name)
  await page.getByLabel('Username', { exact: true }).fill(user.username)
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill(user.password)
  await page.getByRole('button', { name: 'Sign up' }).click()
  // Needs email confirmation switched off, otherwise the page asks the user to check their inbox.
  await expect(page).toHaveURL(/\/trips$/)
}

export async function logIn(page: Page, user: Pick<TestUser, 'email' | 'password'>) {
  await page.goto('/login')
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill(user.password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

export async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
}

/** A date some days from today, as "2027-01-10". Trips default to the future so they show under "Upcoming". */
export function daysFromNow(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface TripInput {
  name: string
  location: string
  start?: string
  end?: string
  notes?: string
  stops?: { name: string; type?: string }[]
  isPublic?: boolean
}

export async function fillTripForm(page: Page, t: TripInput) {
  await page.getByLabel('Trip name').fill(t.name)
  await page.getByLabel('Location', { exact: true }).fill(t.location)
  await page.getByLabel('Start date').fill(t.start ?? daysFromNow(30))
  await page.getByLabel('End date').fill(t.end ?? daysFromNow(32))
  if (t.notes) await page.getByLabel('Notes').fill(t.notes)
  const stops = t.stops ?? []
  for (const [i, stop] of stops.entries()) {
    await page.getByRole('button', { name: 'Add stop' }).click()
    await page.getByLabel(`Stop ${i + 1} name`).fill(stop.name)
    if (stop.type) await page.getByLabel('Type', { exact: true }).nth(i).selectOption(stop.type)
  }
  if (t.isPublic) await page.getByLabel(/make this trip public/i).check()
}

/** Creates a trip through the UI and returns its id. Leaves the browser on the trip page. */
export async function createTrip(page: Page, t: TripInput): Promise<string> {
  await page.goto('/trips/new')
  await fillTripForm(page, t)
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  return tripIdFromUrl(page)
}

export function tripIdFromUrl(page: Page): string {
  return new URL(page.url()).pathname.split('/')[2]
}

/** The names of the stops on a trip page, in the order shown. */
export async function stopNames(page: Page): Promise<string[]> {
  // The trip page loads after the address changes, so wait for it before reading the list.
  await expect(page.getByRole('heading', { name: 'Stop points' })).toBeVisible()
  const names = await page.locator('ol li [data-stop-name]').allTextContents()
  return names.map((t) => t.trim())
}

/** Reads the signed-in user's access token from the browser, for tests that call the API directly. */
export async function accessToken(page: Page): Promise<string> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k))
    if (!key) throw new Error('No Supabase session in localStorage')
    return JSON.parse(localStorage.getItem(key)!).access_token as string
  })
}

export function apiHeaders(token: string) {
  return {
    apikey: process.env.VITE_SUPABASE_ANON_KEY!,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }
}

export const REST = () => `${process.env.VITE_SUPABASE_URL}/rest/v1`
