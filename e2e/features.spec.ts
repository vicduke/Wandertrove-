import { expect, test } from '@playwright/test'
import { createTrip, fillTripForm, newUser, signUp, uniqueLabel } from './helpers'

test('share by link: a private trip opens for anyone with the link, until the link is turned off', async ({ page, browser }) => {
  await signUp(page, newUser())
  const name = uniqueLabel('Link only')
  const id = await createTrip(page, { name, location: 'Nairobi', stops: [{ name: 'One' }] })

  await page.getByRole('button', { name: 'Create share link' }).click()
  const link = await page.getByLabel('Share link').inputValue()
  expect(link).toMatch(/\/s\/[0-9a-f-]{36}$/)

  const ctx = await browser.newContext()
  const visitor = await ctx.newPage()
  await visitor.goto(link)
  await expect(visitor.getByRole('heading', { name })).toBeVisible()
  await expect(visitor.getByText('Shared with you by link.')).toBeVisible()
  // The link does not make the trip public: its normal address still hides it.
  await visitor.goto(`/trips/${id}`)
  await expect(visitor.getByRole('heading', { name: 'Page not found' })).toBeVisible()

  await page.getByRole('button', { name: 'Turn off link' }).click()
  await expect(page.getByRole('button', { name: 'Create share link' })).toBeVisible()
  await visitor.goto(link)
  await expect(visitor.getByRole('heading', { name: 'This share link does not work' })).toBeVisible()
  await ctx.close()
})

test('copy a public trip, and browse its author\'s public page', async ({ page, browser }) => {
  const amy = newUser('amy')
  await signUp(page, amy)
  const name = uniqueLabel('Worth copying')
  const id = await createTrip(page, { name, location: 'Nanyuki', isPublic: true, stops: [{ name: 'First' }, { name: 'Second' }] })
  await createTrip(page, { name: uniqueLabel('Kept private'), location: 'Nanyuki' })

  const ctx = await browser.newContext()
  const bob = await ctx.newPage()
  await signUp(bob, newUser('bob'))
  await bob.goto(`/trips/${id}`)
  await bob.getByRole('link', { name: `@${amy.username}` }).click()
  await expect(bob).toHaveURL(new RegExp(`/u/${amy.username}$`))
  await expect(bob.getByRole('heading', { name: amy.name })).toBeVisible()
  await expect(bob.locator('ul li')).toHaveCount(1)
  await bob.getByRole('link', { name }).click()

  await bob.getByRole('button', { name: 'Save a copy to my trips' }).click()
  await expect(bob.getByRole('heading', { name: `Copy of ${name}` })).toBeVisible()
  await expect(bob).not.toHaveURL(new RegExp(id))
  await expect(bob.getByRole('link', { name: 'Edit' })).toBeVisible()
  await expect(bob.getByText('Public', { exact: true })).toHaveCount(0)
  await expect(bob.locator('ol li')).toHaveCount(2)
  await ctx.close()
})

test('stop details are saved and shown', async ({ page }) => {
  await signUp(page, newUser())
  await page.goto('/trips/new')
  await fillTripForm(page, { name: uniqueLabel('Detailed'), location: 'Naivasha', stops: [{ name: 'Lake' }] })
  await page.getByRole('button', { name: 'Show details for stop 1' }).click()
  await page.getByLabel('Day of stop 1').fill('2')
  await page.getByLabel('Note for stop 1').fill('Lunch by the water')
  await expect(page.getByLabel('Link for stop 1')).toHaveCount(0)
  // A type of your own instead of one from the list.
  await page.getByLabel('Type', { exact: true }).selectOption({ label: 'Type my own...' })
  await page.getByLabel('Your own type for stop 1').fill('Swimming spot')
  await page.getByRole('button', { name: 'Save trip' }).click()
  await expect(page).toHaveURL(/\/trips\/[0-9a-f-]{36}$/)
  await expect(page.getByText('Lunch by the water')).toBeVisible()
  await expect(page.getByText('(Swimming spot)')).toBeVisible()
  await expect(page.getByText(/^Day 2 \(/)).toBeVisible()
  // The typed type is still there when the trip is edited.
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.getByLabel('Your own type for stop 1')).toHaveValue('Swimming spot')
})

test('a trip that has ended is listed under Past', async ({ page }) => {
  await signUp(page, newUser())
  const past = uniqueLabel('Long ago')
  const future = uniqueLabel('Coming up')
  await createTrip(page, { name: past, location: 'Nairobi', start: '2020-01-10', end: '2020-01-12' })
  await createTrip(page, { name: future, location: 'Nairobi' })
  await page.goto('/trips')
  await expect(page.getByRole('link', { name: new RegExp(future) })).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(past) })).toHaveCount(0)
  await page.getByRole('link', { name: 'Past (1)' }).click()
  await expect(page.getByRole('link', { name: new RegExp(past) })).toBeVisible()
  await expect(page.getByRole('link', { name: new RegExp(future) })).toHaveCount(0)
})

test('editing in two tabs: the second save is refused instead of overwriting the first', async ({ page, context }) => {
  await signUp(page, newUser())
  const id = await createTrip(page, { name: uniqueLabel('Two tabs'), location: 'Nairobi' })
  const other = await context.newPage()
  await page.goto(`/trips/${id}/edit`)
  await other.goto(`/trips/${id}/edit`)
  await expect(other.getByLabel('Trip name')).not.toHaveValue('')

  const first = uniqueLabel('Saved first')
  await page.getByLabel('Trip name').fill(first)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('heading', { name: first })).toBeVisible()

  await other.getByLabel('Trip name').fill('Saved second')
  await other.getByRole('button', { name: 'Save changes' }).click()
  await expect(other.getByText(/changed somewhere else/)).toBeVisible()
  await other.getByRole('button', { name: 'Load the latest version' }).click()
  await expect(other.getByLabel('Trip name')).toHaveValue(first)
})

test('Explore finds trips by stop name', async ({ page }) => {
  await signUp(page, newUser())
  const stop = uniqueLabel('Obscure Waterfall')
  const name = uniqueLabel('Found by stop')
  await createTrip(page, { name, location: 'Nyeri', isPublic: true, stops: [{ name: stop }] })
  await page.goto(`/explore?q=${encodeURIComponent(stop)}`)
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()
})
