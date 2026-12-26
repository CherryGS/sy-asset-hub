import { afterEach, expect, it, vi } from 'vitest'
import { defaults } from './selection'
import { preferences, validated } from './settings'

afterEach(() => vi.unstubAllGlobals())

function setup(initial?: Record<string, unknown>) {
  let disk = initial
  const fetch = vi.fn(async () => disk ? Response.json(disk)
    : Response.json({ code: 404, data: null }, { status: 202 }))
  vi.stubGlobal('fetch', fetch)
  const saveData = vi.fn(async (_file: string, data: Record<string, unknown>) => {
    disk = data
    return { code: 0 }
  })
  const notify = vi.fn()
  return { fetch, saveData, notify, disk: () => disk, sync: (next: Record<string, unknown>) => { disk = next },
    open: () => preferences({ name: 'sy-asset-hub', saveData }, notify) }
}

it('opts in only on boolean true and normalizes unsupported preferences', () => {
  expect(validated({ ...JSON.parse('{"paste":1,"picker":"yes","manual":0,"notice":"other"}'),
    q: 101, min: 105, save: 9 })).toEqual(defaults)
})

it('creates settings on the first edit only and serializes edits across refreshes', async () => {
  const host = setup()
  const settings = await host.open()
  expect(settings.get()).toEqual({ ...defaults, paste: false, picker: false })
  expect(host.saveData).not.toHaveBeenCalled()
  await Promise.all([settings.refresh({ paste: true }), settings.refresh({ q: 87 }), settings.refresh()])
  expect(host.disk()).toEqual({ paste: true, q: 87 })
  expect(settings.get()).toMatchObject({ paste: true, q: 87 })
  host.sync({ picker: true, q: 80, manual: false, extra: 'keep' })
  await settings.refresh({ min: 50 })
  expect(host.disk()).toEqual({ picker: true, q: 80, manual: false, extra: 'keep', min: 50 })
  expect(settings.get()).toMatchObject({ paste: false, picker: true, manual: false })
  expect(settings.pending()).toBe(false)
})

it('keeps confirmed choices on read and write failures and never overwrites unreadable data', async () => {
  const host = setup({ q: 81 })
  const settings = await host.open()
  const render = vi.fn()
  const unsubscribe = settings.subscribe(render)
  host.fetch.mockResolvedValueOnce(Response.json({ code: -1 }))
  await settings.refresh({ q: 85 })
  expect(host.saveData).not.toHaveBeenCalled()
  expect(render).toHaveBeenCalled()
  unsubscribe()
  render.mockClear()
  host.saveData.mockResolvedValueOnce({ code: -1 })
  await settings.refresh({ paste: true })
  expect(host.notify).toHaveBeenCalledTimes(2)
  expect(settings.get()).toMatchObject({ q: 81, paste: false })
  expect(render).not.toHaveBeenCalled()
  expect(settings.pending()).toBe(false)
})
