import { expect, test } from '@playwright/test'
import { fillTripForm, newUser, signUp, uniqueLabel } from './helpers'

test.beforeEach(async ({ page }) => {
  // Never call the real map services from tests: answer the place search ourselves and skip map tiles.
  await page.route('https://nominatim.openstreetmap.org/**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? ''
    const place = /nairobi/i.test(q)
      ? { lat: '-1.286', lon: '36.817', display_name: 'Nairobi, Nairobi County, Kenya' }
      : /nakuru/i.test(q)
        ? { lat: '-0.303', lon: '36.08', display_name: 'Nakuru, Nakuru, Rift Valley, Kenya' }
        : { lat: '-0.717', lon: '36.431', display_name: 'Naivasha, Nakuru, Kenya' }
    return route.fulfill({ json: [place], headers: { 'access-control-allow-origin': '*' } })
  })
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort())
  await signUp(page, newUser())
})

test('a stop found on the map gets a short name and a pin, and keeps them after an edit', async ({ page }) => {
  await page.goto('/trips/new')
  await fillTripForm(page, { name: uniqueLabel('Mapped'), location: 'Kenya', stops: [{ name: 'naivasha' }, { name: 'Somewhere else' }] })
  await page.getByRole('button', { name: 'Find stop 1 on the map' }).click()
  // Only the first two parts of what the map found go into the box.
  await expect(page.getByLabel('Stop 1 name')).toHaveValue('Naivasha, Nakuru')
  // The route map at the bottom of the form shows the pin straight away.
  await expect(page.getByRole('region', { name: 'Map of the route so far' })).toBeVisible()
  await expect(page.locator('.stop-pin')).toHaveCount(1)
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)

  await expect(page.getByRole('region', { name: 'Map of the stops' })).toBeVisible()
  await expect(page.locator('.stop-pin')).toHaveCount(1)
  await expect(page.getByText('1 place is not on the map yet.')).toBeVisible()

  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByRole('button', { name: 'Unpin stop 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.locator('.stop-pin')).toHaveCount(1)
})

test('a start and an end point draw the whole route, with distances', async ({ page }) => {
  await page.goto('/trips/new')
  await fillTripForm(page, { name: uniqueLabel('Routed'), location: 'Kenya', stops: [{ name: 'Naivasha' }] })
  await page.getByLabel('Start point', { exact: true }).fill('nairobi')
  await page.getByRole('button', { name: 'Find the start point on the map' }).click()
  await expect(page.getByLabel('Start point', { exact: true })).toHaveValue('Nairobi, Nairobi County')
  await page.getByRole('button', { name: 'Find stop 1 on the map' }).click()
  await expect(page.getByLabel('Stop 1 name')).toHaveValue('Naivasha, Nakuru')
  await page.getByLabel('End point', { exact: true }).fill('Nakuru')
  await page.getByRole('button', { name: 'Find the end point on the map' }).click()
  await expect(page.getByLabel('End point', { exact: true })).toHaveValue('Nakuru, Rift Valley')

  // While still editing: start, stop and end are on the map, with the distance so far.
  await expect(page.locator('.stop-pin')).toHaveText(['S', '1', 'E'])
  await expect(page.locator('[data-route-summary]')).toContainText('3 of 3 places on the map')
  await expect(page.locator('[data-route-summary]')).toContainText(/About \d+ km in total/)

  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.locator('[data-route-start]')).toHaveText('Nairobi, Nairobi County')
  await expect(page.locator('[data-route-end]')).toContainText('Nakuru, Rift Valley')
  await expect(page.locator('.stop-pin')).toHaveText(['S', '1', 'E'])
  await expect(page.getByText(/in total, measured in straight lines/)).toBeVisible()

  // The start and end come back when the trip is edited.
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByLabel('Start point', { exact: true })).toHaveValue('Nairobi, Nairobi County')
  await expect(page.getByRole('button', { name: 'Unpin the end point' })).toBeVisible()
})

test('a trip with no pinned stops shows no map', async ({ page }) => {
  await page.goto('/trips/new')
  await fillTripForm(page, { name: uniqueLabel('Unmapped'), location: 'Kenya', stops: [{ name: 'Anywhere' }] })
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('region', { name: 'Map of the stops' })).toHaveCount(0)
})
