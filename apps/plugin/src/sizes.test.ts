import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { catalog, noFilters, results, type FileInfo } from './assets'
import { sizeQueue } from './sizes'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const files = Array.from({ length: 1000 }, (_, i) => ({ path: 'assets/' + i, updated: i + 1 }))
const paths = files.map(file => file.path)

it('prioritizes changed windows, selected files and explicit actions, then stops background work', async () => {
  const calls: string[] = []
  const queue = sizeQueue(async file => {
    calls.push(file.path)
    await new Promise(resolve => setTimeout(resolve, 10))
    return { ...file, size: 1 }
  })
  queue.append(files)
  queue.window(paths.slice(20, 30))
  queue.demand(new Set([paths[80]]), true)
  expect(calls).toEqual(paths.slice(20, 24))
  const [target] = catalog([files[999]], [])
  const requests = [queue.resolve(target), queue.resolve(target)]
  queue.window([paths[500], paths[500]])
  await vi.advanceTimersByTimeAsync(10)
  expect(calls.slice(4)).toEqual([paths[999], paths[500], paths[80], paths[0]])
  queue.demand(new Set(), false)
  await vi.runAllTimersAsync()
  expect(calls).toHaveLength(8)
  expect(await Promise.all(requests)).toEqual([{ ...target, size: 1 }, { ...target, size: 1 }])
  queue.demand(new Set(), true)
  await vi.runAllTimersAsync()
  expect(new Set(calls).size).toBe(files.length)
  expect(calls.length).toBe(files.length)
  queue.dispose()
})

it('reuses measurements across inventory snapshots and publishes in batches including failures', async () => {
  const read = vi.fn(async (file: FileInfo) => {
    if (file.path === paths[300]) throw new Error('unavailable')
    return { ...file, size: Number(file.path.slice(7)), local: file.path !== paths[999] }
  })
  const queue = sizeQueue(read)
  const publish = vi.fn()
  queue.subscribe(publish)
  queue.append(files.slice(0, 100))
  queue.window([paths[50], paths[50]])
  await vi.runAllTimersAsync()
  expect(queue.progress()).toBe(1)
  expect(queue.get(paths[300])).toBeUndefined()
  queue.demand(new Set(), true)
  await vi.runAllTimersAsync()
  queue.append(files.slice(100))
  await vi.runAllTimersAsync()
  expect(queue.progress()).toBe(files.length)
  expect(publish).toHaveBeenCalledTimes(3)
  expect(read).toHaveBeenCalledTimes(files.length)
  const assets = catalog(files, []).map(queue.merge)
  const matches = results(assets, '', { ...noFilters, minimum: '998', unit: 'B' }, 'size', false)
  expect(matches.map(file => file.size)).toEqual([999, 998])
  expect(matches[0]).toMatchObject({ local: false, updated: 1000 })
  expect(results(assets, '', { ...noFilters, unknownSize: true }, 'size', true)).toEqual([assets[300]])
  queue.dispose()
})

it('measures retained selections as later snapshots arrive without a full scan', async () => {
  const read = vi.fn(async (file: FileInfo) => ({ ...file, size: 10 }))
  const queue = sizeQueue(read)
  queue.demand(new Set([paths[999]]), false)
  queue.append(files.slice(0, 50))
  queue.window([paths[0]])
  queue.append(files.slice(50))
  await vi.runAllTimersAsync()
  expect(read.mock.calls.map(([file]) => file.path)).toEqual([paths[0], paths[999]])
  queue.dispose()
})

it('aborts in-flight reads, discards late responses and releases pending actions on refresh', async () => {
  const read = vi.fn(async (file: FileInfo, _signal: AbortSignal) => {
    await new Promise(resolve => setTimeout(resolve, 1))
    return { ...file, size: 1 }
  })
  const queue = sizeQueue(read)
  queue.append(files)
  queue.demand(new Set(), true)
  const [target] = catalog([files[999]], [])
  const action = queue.resolve(target)
  queue.dispose()
  await vi.runAllTimersAsync()
  expect(read).toHaveBeenCalledTimes(4)
  expect(read.mock.calls.every(([, signal]) => signal.aborted)).toBe(true)
  expect(queue.progress()).toBe(0)
  expect(queue.get(paths[0])).toBeUndefined()
  expect(await action).toEqual(target)
})
