import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain JavaScript, as the scripts beside it
import * as archive from '../perf/report.mjs'

const { changes, failures, unlike } = archive as { changes: (a: unknown, b: unknown) => { id: string; ratio: number }[]; failures: (a: unknown, b: unknown) => { id: string; now: boolean }[]; unlike: (a: unknown, b: unknown) => string[] }
const result = (values: Record<string, number[]>, more = {}) => ({
  documents: 'a', computer: { cpu: 'x', refresh: 60, yardstick: 50 }, failed: {}, troubles: [],
  values: Object.fromEntries(Object.entries(values).map(([id, all]) => [id, { all, value: [...all].sort((a, b) => a - b)[all.length >> 1] }])), ...more
})

describe('the archive of measurements', () => {
  it('speaks of what somebody could notice, and of nothing else', () => {
    const old = result({ 'long.open': [200, 205, 210], 'long.type': [10, 10, 11], 'long.save': [100, 101, 99], 'tables.open': [500, 540, 620], 'odd.enter': [90, 91, 92] })
    const now = result({ 'long.open': [290, 300, 310], 'long.type': [12, 12, 12], 'long.save': [112, 113, 114], 'tables.open': [600, 640, 650], 'odd.enter': [40, 41, 42] })
    // Two milliseconds more for a letter, 13 % more for saving, and rounds that overlap are no news.
    expect(changes(old, now).map((c) => [c.id, c.ratio > 1])).toEqual([['long.open', true], ['odd.enter', false]])
    expect(changes(now, now)).toEqual([])
  })
  it('says what fails now, or no longer', () => {
    const [good, bad] = [result({ 'code.pdf': [3] }), result({}, { failed: { 'code.pdf': 'no answer' } })]
    expect(failures(good, bad).map((x) => [x.id, x.now])).toEqual([['code.pdf', true]])
    expect(failures(bad, good).map((x) => [x.id, x.now])).toEqual([['code.pdf', false]])
    expect(failures(bad, bad)).toEqual([])
  })
  it('does not compare what cannot be compared', () => {
    const old = result({})
    expect(unlike(old, result({}))).toEqual([])
    expect(unlike(old, result({}, { documents: 'b' }))).toHaveLength(1)
    expect(unlike(old, result({}, { computer: { cpu: 'x', refresh: 60, yardstick: 60 } }))).toHaveLength(1)
    expect(unlike(old, result({}, { computer: { cpu: 'y', refresh: 144, yardstick: 50 } }))).toHaveLength(2)
  })
})
