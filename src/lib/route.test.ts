import { describe, expect, it } from 'vitest'
import { buildRoute } from './route'

const nairobi = { name: 'Nairobi', lat: -1.286, lng: 36.817 }
const naivasha = { name: 'Naivasha', lat: -0.717, lng: 36.431 }
const nakuru = { name: 'Nakuru', lat: -0.303, lng: 36.08 }
const unpinned = { name: 'Secret camp', lat: null, lng: null }
const none = { name: '', lat: null, lng: null }

describe('buildRoute', () => {
  it('orders the pins start, stops, end and labels them S, numbers, E', () => {
    const r = buildRoute(nairobi, [naivasha, unpinned], nakuru)
    expect(r.points.map((p) => p.pin)).toEqual(['S', '1', 'E'])
    expect(r.points.map((p) => p.label)).toEqual(['Start: Nairobi', '1. Naivasha', 'End: Nakuru'])
    expect(r.placed).toBe(3)
    expect(r.places).toBe(4)
  })

  it('measures each stop from the previous place on the map, starting at the start point', () => {
    const r = buildRoute(nairobi, [naivasha, unpinned], nakuru)
    expect(r.stopLegs[0]).toBeGreaterThan(60)
    expect(r.stopLegs[0]).toBeLessThan(90)
    expect(r.stopLegs[1]).toBeNull()
    expect(r.endLeg).toBeGreaterThan(50)
    expect(r.totalKm).toBeCloseTo((r.stopLegs[0] ?? 0) + (r.endLeg ?? 0), 6)
  })

  it('works without a start or an end', () => {
    const r = buildRoute(none, [naivasha, nakuru], null)
    expect(r.points.map((p) => p.pin)).toEqual(['1', '2'])
    expect(r.stopLegs).toHaveLength(2)
    expect(r.stopLegs[0]).toBeNull()
    expect(r.endLeg).toBeNull()
    expect(r.places).toBe(2)
  })

  it('counts a named start that is not on the map as a place, without a pin', () => {
    const r = buildRoute({ name: 'Home', lat: null, lng: null }, [naivasha], none)
    expect(r.points.map((p) => p.pin)).toEqual(['1'])
    expect(r.stopLegs).toEqual([null])
    expect(r.places).toBe(2)
  })
})
