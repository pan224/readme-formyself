import { afterEach, expect, test, vi } from 'vitest'
import { debounce } from '../../src/renderer/ui/dom'

vi.stubGlobal('window', globalThis)
vi.useFakeTimers()
afterEach(() => vi.clearAllTimers())

test('runs after a pause, or at the latest after the longest wait', () => {
  const done = vi.fn()
  const run = debounce(done, 2000, 20_000)
  run(); vi.advanceTimersByTime(1999); expect(done).toHaveBeenCalledTimes(0)
  vi.advanceTimersByTime(1); expect(done).toHaveBeenCalledTimes(1)
  // Somebody who never stops.
  for (let i = 0; i < 450; i++) { run(); vi.advanceTimersByTime(100) }
  expect(done).toHaveBeenCalledTimes(3)
  run.cancel(); vi.advanceTimersByTime(60_000); expect(done).toHaveBeenCalledTimes(3)
  // What was cancelled does not count towards the next wait.
  run(); vi.advanceTimersByTime(1999); expect(done).toHaveBeenCalledTimes(3)
})

test('without a longest wait only a pause counts', () => {
  const done = vi.fn()
  const run = debounce(done, 100)
  for (let i = 0; i < 1000; i++) { run(); vi.advanceTimersByTime(99) }
  expect(done).toHaveBeenCalledTimes(0)
  vi.advanceTimersByTime(1); expect(done).toHaveBeenCalledTimes(1)
})
