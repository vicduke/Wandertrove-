import { afterEach, describe, expect, it, vi } from 'vitest'
import { findPlace, parsePlace, placeQuery, shortPlaceName } from './geocode'

describe('shortPlaceName', () => {
  it('keeps the first two parts of a full place name', () => {
    expect(shortPlaceName('Naivasha, Nakuru, Rift Valley, Kenya')).toBe('Naivasha, Nakuru')
    expect(shortPlaceName('Kenya')).toBe('Kenya')
    expect(shortPlaceName('')).toBe('')
  })
  it('skips empty and repeated parts', () => {
    expect(shortPlaceName('Nakuru, nakuru, , Kenya')).toBe('Nakuru, Kenya')
  })
})

describe('placeQuery', () => {
  it('adds the trip location to narrow the search', () => {
    expect(placeQuery(' Naivasha ', ' Kenya ')).toBe('Naivasha, Kenya')
  })
  it('does not repeat a location the stop already mentions', () => {
    expect(placeQuery('Nanyuki town', 'nanyuki')).toBe('Nanyuki town')
    expect(placeQuery('Naivasha', '')).toBe('Naivasha')
  })
})

describe('parsePlace', () => {
  it('reads the first result', () => {
    expect(parsePlace([{ lat: '-0.717', lon: '36.431', display_name: 'Naivasha, Kenya' }, { lat: '1', lon: '1' }])).toEqual({
      lat: -0.717,
      lng: 36.431,
      label: 'Naivasha, Kenya',
    })
  })
  it('returns null for no results or nonsense', () => {
    expect(parsePlace([])).toBeNull()
    expect(parsePlace({ error: 'nope' })).toBeNull()
    expect(parsePlace([{ lat: 'x', lon: '1' }])).toBeNull()
    expect(parsePlace([{ lat: '95', lon: '1' }])).toBeNull()
    expect(parsePlace([{ display_name: 'no position' }])).toBeNull()
  })
})

describe('findPlace', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  function stubFetch(...bodies: unknown[]) {
    const fetchMock = vi.fn()
    for (const body of bodies) fetchMock.mockResolvedValueOnce({ ok: true, json: async () => body })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('falls back to the stop name alone, and spaces the two requests at least a second apart', async () => {
    vi.useFakeTimers()
    const fetchMock = stubFetch([], [{ lat: '1.5', lon: '2.5', display_name: 'Found it' }])
    const promise = findPlace('Hidden Falls', 'Nowhere County')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(await promise).toEqual({ lat: 1.5, lng: 2.5, label: 'Found it' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('q')).toBe('Hidden Falls, Nowhere County')
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('q')).toBe('Hidden Falls')
  })

  it('does not search for an empty name', async () => {
    const fetchMock = stubFetch()
    expect(await findPlace('   ')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives a readable error when the service is down', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))
    const outcome = findPlace('Naivasha').catch((e: Error) => e.message)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await outcome).toMatch(/busy right now/)
  })

  it('looks in Kenya first, and only then in the rest of the world', async () => {
    vi.useFakeTimers()
    const fetchMock = stubFetch([], [], [{ lat: '48.858', lon: '2.294', display_name: 'Eiffel Tower, Paris' }])
    const promise = findPlace('Eiffel Tower', 'Paris')
    // Earlier tests moved the pretend clock forward, so allow plenty of pretend time.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await promise).toEqual({ lat: 48.858, lng: 2.294, label: 'Eiffel Tower, Paris' })
    const calls = fetchMock.mock.calls.map((c) => new URL(c[0]).searchParams)
    expect(calls.map((c) => c.get('countrycodes'))).toEqual(['ke', 'ke', null])
    expect(calls.map((c) => c.get('q'))).toEqual(['Eiffel Tower, Paris', 'Eiffel Tower', 'Eiffel Tower'])
  })
})
