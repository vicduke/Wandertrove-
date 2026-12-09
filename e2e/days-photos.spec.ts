import { expect, test } from '@playwright/test'
import { fillTripForm, newUser, signUp, uniqueLabel } from './helpers'

// A 1x1 PNG, enough for the browser to shrink and upload.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test.beforeEach(async ({ page }) => {
  // Never call the real map services from tests.
  await page.route('https://nominatim.openstreetmap.org/**', (route) =>
    route.fulfill({ json: [{ lat: '-0.717', lon: '36.431', display_name: 'Naivasha, Nakuru, Kenya' }], headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
})

test('a trip idea without dates is saved with Day numbers, listed under Upcoming and shown on Explore', async ({ page }) => {
  await signUp(page, newUser())
  const name = uniqueLabel('Idea')
  await page.goto('/trips/new')
  await fillTripForm(page, { name, location: 'Kenya', start: '', end: '', stops: [{ name: 'Lake' }], isPublic: true })
  await page.getByRole('button', { name: 'Show details for stop 1' }).click()
  await page.getByLabel('Day of stop 1').fill('3')
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.locator('[data-no-dates]')).toHaveText('No dates yet · 3 days planned')
  await expect(page.getByText('Day 3', { exact: true })).toBeVisible()

  // Still there, with its day, when edited and saved again.
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByLabel('Start date')).toHaveValue('')
  await expect(page.getByLabel('Day of stop 1')).toHaveValue('3')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('[data-no-dates]')).toBeVisible()

  await page.goto('/trips')
  await expect(page.getByRole('link', { name: new RegExp(name) })).toContainText('No dates yet')

  await page.goto(`/explore?q=${encodeURIComponent(name)}`)
  const post = page.locator('[data-post]', { hasText: name })
  await expect(post).toContainText('Trip idea')
  await expect(post).toContainText('3 days')
})

test('pictures can be added to a stop, are shown on the trip and on Explore, and can be removed', async ({ page }) => {
  await signUp(page, newUser())
  const name = uniqueLabel('Photos')
  await page.goto('/trips/new')
  await fillTripForm(page, { name, location: 'Kenya', stops: [{ name: 'Lake' }], isPublic: true })
  await page.getByRole('button', { name: 'Show details for stop 1' }).click()
  await page.locator('input[type=file]').setInputFiles([
    { name: 'one.png', mimeType: 'image/png', buffer: PNG },
    { name: 'two.png', mimeType: 'image/png', buffer: PNG },
  ])
  await expect(page.getByRole('img', { name: 'Picture 2 of stop 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  const pictures = page.locator('ol li img')
  await expect(pictures).toHaveCount(2)
  await expect(pictures.first()).toHaveAttribute('src', /\/trip-photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/)
  // The file really is in storage and loads.
  await expect.poll(() => pictures.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

  // The first picture is the post's cover on Explore.
  await page.goto(`/explore?q=${encodeURIComponent(name)}`)
  await expect(page.locator('[data-post]', { hasText: name }).locator('img[src*="/trip-photos/"]')).toBeVisible()

  // Take one off.
  await page.getByRole('link', { name }).first().click()
  await page.getByRole('link', { name: 'Edit' }).click()
  await page.getByRole('button', { name: 'Remove picture 1 of stop 1' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.locator('ol li img')).toHaveCount(1)
})

test('trips with a place on the map appear as pins on the Explore map and on my own map', async ({ page }) => {
  await signUp(page, newUser())
  const name = uniqueLabel('Pinned')
  await page.goto('/trips/new')
  await fillTripForm(page, { name, location: 'Kenya', stops: [{ name: 'naivasha' }], isPublic: true })
  await page.getByRole('button', { name: 'Find stop 1 on the map' }).click()
  await expect(page.getByLabel('Stop 1 name')).toHaveValue('Naivasha, Nakuru')
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  const tripUrl = page.url()

  // My own map: exactly this one trip.
  await page.goto('/trips')
  await page.getByRole('link', { name: 'Map', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Map of my trips' })).toBeVisible()
  await expect(page.locator('.pin-trip')).toHaveCount(1)
  await expect(page.locator('[data-pin-count]')).toContainText('1 trip on the map')

  // The Explore map has it too; its pin opens the trip.
  await page.goto('/explore')
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Map of posted trips' })).toBeVisible()
  await page.getByRole('button', { name: 'Show all trips' }).click()
  // Other tests' trips sit on the same spot, so press this trip's own pin directly rather than whatever is on top.
  await page.locator(`.pin-trip[title="${name}"]`).dispatchEvent('click')
  await page.locator('.leaflet-popup a.link').click()
  await expect(page).toHaveURL(tripUrl)
})

test('the route map opens full screen and shows where you are along the route', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: -0.72, longitude: 36.44 })
  await signUp(page, newUser())
  await page.goto('/trips/new')
  await fillTripForm(page, { name: uniqueLabel('Progress'), location: 'Kenya', stops: [{ name: 'naivasha' }] })
  await page.getByRole('button', { name: 'Find stop 1 on the map' }).click()
  await expect(page.getByLabel('Stop 1 name')).toHaveValue('Naivasha, Nakuru')
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)

  await page.getByRole('button', { name: 'Show where I am' }).click()
  await expect(page.locator('[data-progress]')).toContainText(/You are .* km from 1\. Naivasha, Nakuru/)

  await page.getByRole('button', { name: 'Expand map' }).click()
  const map = page.getByRole('region', { name: 'Map of the stops' })
  const size = page.viewportSize()!
  await expect.poll(async () => ((await map.boundingBox())?.height ?? 0) > size.height * 0.7).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Expand map' })).toBeVisible()
})
