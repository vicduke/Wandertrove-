import { describe, expect, it, vi } from 'vitest'
import { fitWithin, validatePhotoFile } from './photos'
import { routeProgress } from './progress'
import type { MapPoint } from './route'
import { dateOfDay, formatRange } from './dates'
import { tripDays } from './schemas'

// The photo helpers live next to the upload code, which needs a database connection these tests do not have.
vi.mock('./supabase', () => ({ supabase: {} }))

const point = (pin: string, lat: number, lng: number): MapPoint => ({ pin, kind: 'stop', label: `${pin}. Place`, lat, lng })

describe('routeProgress', () => {
  const route = [point('1', -1.286, 36.817), point('2', -0.717, 36.431), point('3', -0.303, 36.08)]
  it('finds the closest place and how many come after it', () => {
    const p = routeProgress({ lat: -0.72, lng: 36.43 }, route)
    expect(p?.nearest.pin).toBe('2')
    expect(p?.remaining).toBe(1)
    expect(p!.km).toBeLessThan(1)
  })
  it('has nothing to say about an empty route', () => {
    expect(routeProgress({ lat: 0, lng: 0 }, [])).toBeNull()
  })
})

describe('photos', () => {
  it('shrinks big pictures and leaves small ones alone', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
  })
  it('only takes pictures of a sensible size', () => {
    expect(validatePhotoFile({ type: 'image/jpeg', size: 1000 })).toBeNull()
    expect(validatePhotoFile({ type: 'application/pdf', size: 1000 })).toBeTruthy()
    expect(validatePhotoFile({ type: 'image/png', size: 30 * 1024 * 1024 })).toBeTruthy()
  })
})

describe('days', () => {
  it('counts the days of a dated trip', () => {
    expect(tripDays('2027-01-10', '2027-01-12')).toBe(3)
    expect(tripDays('2027-01-10', '2027-01-10')).toBe(1)
    expect(tripDays('', '')).toBeNull()
    expect(tripDays('2027-01-12', '2027-01-10')).toBeNull()
  })
  it('turns "day N" into a date, across a month end', () => {
    expect(dateOfDay('2027-01-10', 1)).toBe('2027-01-10')
    expect(dateOfDay('2027-01-30', 4)).toBe('2027-02-02')
  })
  it('says when a trip has no dates', () => {
    expect(formatRange(null, null)).toBe('No dates yet')
  })
})
