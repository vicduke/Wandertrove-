// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { findPlace } from '../lib/geocode'
import { TripForm } from './TripForm'

// The real one calls OpenStreetMap over the network.
vi.mock('../lib/geocode', async (original) => ({ ...(await original<typeof import('../lib/geocode')>()), findPlace: vi.fn() }))

// Uploading pictures needs a database connection these tests do not have.
vi.mock('../lib/supabase', () => ({ supabase: {} }))

// The real map draws with Leaflet, which needs a real browser.
vi.mock('./StopMap', () => ({ default: ({ stops }: { stops: { pin: string }[] }) => <div data-testid="route-map">{stops.map((s) => s.pin).join(' ')}</div> }))

// Messages are also copied into a hidden region for screen readers; match the one on screen.
const VISIBLE = { ignore: '.sr-only' }
const NO_DETAILS = { day: '', notes: '', photos: [] as string[] }

afterEach(() => {
  cleanup()
  vi.mocked(findPlace).mockReset()
})

function setup() {
  const onSubmit = vi.fn().mockResolvedValue(undefined)
  render(<TripForm submitLabel="Save trip" onSubmit={onSubmit} />)
  return { onSubmit, user: userEvent.setup() }
}

async function fillBasics(user: ReturnType<typeof userEvent.setup>, start = '2027-01-10', end = '2027-01-12') {
  await user.type(screen.getByLabelText('Trip name'), 'Laikipia loop')
  await user.type(screen.getByLabelText('Location'), 'Nanyuki')
  fireEvent.change(screen.getByLabelText('Start date'), { target: { value: start } })
  fireEvent.change(screen.getByLabelText('End date'), { target: { value: end } })
}

describe('TripForm', () => {
  it('submits the trip with its stops in the order shown', async () => {
    const { onSubmit, user } = setup()
    await fillBasics(user)
    for (const name of ['A', 'B', 'C']) {
      await user.click(screen.getByRole('button', { name: 'Add stop' }))
      await user.type(screen.getByLabelText(`Stop ${['A', 'B', 'C'].indexOf(name) + 1} name`), name)
    }
    await user.click(screen.getByRole('button', { name: 'Move stop 3 up' }))
    await user.selectOptions(screen.getAllByLabelText('Type')[0], 'fuel')
    await user.click(screen.getByLabelText(/make this trip public/i))
    await user.click(screen.getByRole('button', { name: 'Save trip' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const values = onSubmit.mock.calls[0][0]
    expect(values).toMatchObject({ name: 'Laikipia loop', location: 'Nanyuki', startDate: '2027-01-10', endDate: '2027-01-12', isPublic: true })
    expect(values.stops).toEqual([
      { name: 'A', type: 'fuel', lat: null, lng: null, ...NO_DETAILS },
      { name: 'C', type: 'food', lat: null, lng: null, ...NO_DETAILS },
      { name: 'B', type: 'food', lat: null, lng: null, ...NO_DETAILS },
    ])
  })

  it('removes a stop', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Remove stop 1' }))
    expect(screen.getAllByLabelText(/^Stop \d+ name$/)).toHaveLength(1)
  })

  it('blocks an end date before the start date', async () => {
    const { onSubmit, user } = setup()
    await fillBasics(user, '2027-02-10', '2027-02-01')
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('End date cannot be before the start date')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('blocks a stop with no name and an empty form', async () => {
    const { onSubmit, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('Give your trip a name')).toBeTruthy()
    await fillBasics(user)
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('Name this stop')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('disables moving the first stop up and the last stop down', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    expect((screen.getByRole('button', { name: 'Move stop 1 up' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Move stop 2 down' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('finds a stop on the map and keeps its position when stops are re-ordered', async () => {
    vi.mocked(findPlace).mockResolvedValue({ lat: -0.717, lng: 36.431, label: 'Naivasha, Nakuru, Kenya' })
    const { onSubmit, user } = setup()
    await fillBasics(user)
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Naivasha')
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 2 name'), 'Elsewhere')

    await user.click(screen.getByRole('button', { name: 'Find stop 1 on the map' }))
    expect(await screen.findByText('Found: Naivasha, Nakuru', VISIBLE)).toBeTruthy()
    // The box now holds a short name for the place: the first two parts of what the map found.
    expect((screen.getByLabelText('Stop 1 name') as HTMLInputElement).value).toBe('Naivasha, Nakuru')
    expect(findPlace).toHaveBeenCalledWith('Naivasha', 'Nanyuki')

    await user.click(screen.getByRole('button', { name: 'Move stop 1 down' }))
    // Focus follows the stop that moved, so it can be moved back with the keyboard.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move stop 2 up' }))
    await user.click(screen.getByRole('button', { name: 'Save trip' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].stops).toEqual([
      { name: 'Elsewhere', type: 'food', lat: null, lng: null, ...NO_DETAILS },
      { name: 'Naivasha, Nakuru', type: 'food', lat: -0.717, lng: 36.431, ...NO_DETAILS },
    ])
  })

  it('can take a stop off the map again', async () => {
    vi.mocked(findPlace).mockResolvedValue({ lat: 1, lng: 2, label: 'Somewhere' })
    const { onSubmit, user } = setup()
    await fillBasics(user)
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Somewhere')
    await user.click(screen.getByRole('button', { name: 'Find stop 1 on the map' }))
    await user.click(await screen.findByRole('button', { name: 'Unpin stop 1' }))
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].stops).toEqual([{ name: 'Somewhere', type: 'food', lat: null, lng: null, ...NO_DETAILS }])
  })

  it('explains when a stop cannot be found, or has no name yet', async () => {
    vi.mocked(findPlace).mockResolvedValue(null)
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Find stop 1 on the map' }))
    expect(await screen.findByText('Type a name first, then find it on the map.')).toBeTruthy()
    expect(findPlace).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Stop 1 name'), 'Zzyzx')
    await user.click(screen.getByRole('button', { name: 'Find stop 1 on the map' }))
    expect(await screen.findByText(/Could not find "Zzyzx"/, VISIBLE)).toBeTruthy()
  })

  it('moves focus to "Add stop" after removing a stop', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Remove stop 1' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add stop' }))
  })

  it('saves a stop\'s day and note, and checks the day is during the trip', async () => {
    const { onSubmit, user } = setup()
    await fillBasics(user)
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Naivasha')
    await user.click(screen.getByRole('button', { name: 'Show details for stop 1' }))
    fireEvent.change(screen.getByLabelText('Day of stop 1'), { target: { value: '4' } })
    await user.type(screen.getByLabelText('Note for stop 1'), 'Lunch by the lake')
    expect(screen.queryByLabelText('Link for stop 1')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('This trip is 3 days long')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Day of stop 1'), { target: { value: '2' } })
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].stops).toEqual([
      { name: 'Naivasha', type: 'food', lat: null, lng: null, day: '2', notes: 'Lunch by the lake', photos: [] },
    ])
  })

  it('saves a trip idea without dates, with stops on Day 1, Day 2', async () => {
    const { onSubmit, user } = setup()
    await user.type(screen.getByLabelText('Trip name'), 'Coast idea')
    await user.type(screen.getByLabelText('Location'), 'Mombasa')
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Diani')
    await user.click(screen.getByRole('button', { name: 'Show details for stop 1' }))
    fireEvent.change(screen.getByLabelText('Day of stop 1'), { target: { value: '9' } })
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ startDate: '', endDate: '', stops: [{ name: 'Diani', day: '9' }] })
  })

  it('asks for both dates when only one is given', async () => {
    const { onSubmit, user } = setup()
    await user.type(screen.getByLabelText('Trip name'), 'Half dated')
    await user.type(screen.getByLabelText('Location'), 'Mombasa')
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-01-10' } })
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('Pick an end date too, or clear the start date')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('lets a stop have a type the user types themselves', async () => {
    const { onSubmit, user } = setup()
    await fillBasics(user)
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Hot springs')
    await user.selectOptions(screen.getByLabelText('Type'), 'Type my own...')
    // Left empty, it asks for a type instead of saving nothing.
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('Choose a type or type your own')).toBeTruthy()
    expect(onSubmit).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Your own type for stop 1'), ' Swimming ')
    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0].stops[0].type).toBe('Swimming')
  })

  it('opens a saved trip with its own stop type ready to edit', () => {
    render(
      <TripForm
        submitLabel="Save changes"
        onSubmit={vi.fn()}
        initialValues={{
          name: 'T', location: 'L', startDate: '2027-01-10', endDate: '2027-01-12', notes: '', isPublic: false,
          start: { name: '', lat: null, lng: null }, end: { name: '', lat: null, lng: null },
          stops: [{ name: 'Hot springs', type: 'Swimming', lat: null, lng: null, ...NO_DETAILS }],
        }}
      />,
    )
    expect((screen.getByLabelText('Type') as HTMLSelectElement).value).toBe('__custom__')
    expect((screen.getByLabelText('Your own type for stop 1') as HTMLInputElement).value).toBe('Swimming')
  })

  it('takes a start and an end point, and shows the route with the stops in between', async () => {
    vi.mocked(findPlace)
      .mockResolvedValueOnce({ lat: -1.286, lng: 36.817, label: 'Nairobi, Nairobi County, Kenya' })
      .mockResolvedValueOnce({ lat: -0.717, lng: 36.431, label: 'Naivasha, Nakuru, Kenya' })
      .mockResolvedValueOnce({ lat: -0.303, lng: 36.08, label: 'Nakuru, Nakuru, Kenya' })
    const { onSubmit, user } = setup()
    await fillBasics(user)
    expect(screen.getByText(/The map appears here/)).toBeTruthy()

    await user.type(screen.getByLabelText('Start point'), 'nairobi')
    await user.click(screen.getByRole('button', { name: 'Find the start point on the map' }))
    await waitFor(() => expect((screen.getByLabelText('Start point') as HTMLInputElement).value).toBe('Nairobi, Nairobi County'))
    // The start and end are searched on their own, not inside the trip's location.
    expect(findPlace).toHaveBeenLastCalledWith('nairobi', '')

    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.type(screen.getByLabelText('Stop 1 name'), 'Naivasha')
    await user.click(screen.getByRole('button', { name: 'Find stop 1 on the map' }))
    await user.type(screen.getByLabelText('End point'), 'Nakuru')
    await user.click(screen.getByRole('button', { name: 'Find the end point on the map' }))
    // A repeated part ("Nakuru, Nakuru") is only written once.
    await waitFor(() => expect((screen.getByLabelText('End point') as HTMLInputElement).value).toBe('Nakuru, Kenya'))

    expect((await screen.findByTestId('route-map')).textContent).toBe('S 1 E')
    expect(screen.getByText(/3 of 3 places on the map/)).toBeTruthy()
    expect(screen.getByText(/2 legs/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      start: { name: 'Nairobi, Nairobi County', lat: -1.286, lng: 36.817 },
      end: { name: 'Nakuru, Kenya', lat: -0.303, lng: 36.08 },
    })
  })

  it('has a drag handle on every stop', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    await user.click(screen.getByRole('button', { name: 'Add stop' }))
    expect(screen.getByRole('button', { name: 'Drag to reorder stop 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Drag to reorder stop 2' })).toBeTruthy()
  })
})
