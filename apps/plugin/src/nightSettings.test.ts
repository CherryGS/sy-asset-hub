// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { preferences } from './avif/settings'
import { nightDefaults, nightPreferences } from './nightSettings'
import { settingsPanel } from './settingsPanel'
import { setLocale } from './i18n'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setLocale('zh-CN')
})

async function setup(initial?: object) {
  const storage = new Map<string, object>([['image-optimization.json', { paste: true, q: 88 }]])
  if (initial) storage.set('night-images.json', initial)
  const reads = new Set<string>()
  vi.stubGlobal('fetch', async (_url: string, { body }: RequestInit) => {
    const path = JSON.parse(String(body)).path
    reads.add(path)
    const data = storage.get(path.replace('/data/storage/petal/sy-asset-hub/', ''))
    return data ? Response.json(data) : Response.json({ code: 404, data: null }, { status: 202 })
  })
  const saveData = vi.fn(async (name: string, data: object) => {
    storage.set(name, data)
    return { code: 0 }
  })
  const notify = vi.fn()
  const host = { name: 'sy-asset-hub', saveData }
  const night = await nightPreferences(host, notify)
  const avif = await preferences(host, notify)
  const { root, unsubscribe } = settingsPanel(avif, undefined, night)
  document.body.replaceChildren(root)
  const item = (selector: string) => root.querySelector<HTMLInputElement>(selector)!
  const idle = () => vi.waitFor(() => expect(night.pending() || avif.pending()).toBe(false))
  await idle()
  return { item, night, avif, idle, unsubscribe, saveData, reads, storage, notify }
}

it('keeps the sample temporary and restores the confirmed control after a failed save', async () => {
  const { item, night, idle, reads, saveData, unsubscribe, notify } = await setup()
  expect(night.get()).toEqual({ enabled: true, mode: 'invert', level: 70, zoom: true })
  expect(reads).toEqual(new Set([
    '/data/storage/petal/sy-asset-hub/night-images.json',
    '/data/storage/petal/sy-asset-hub/image-optimization.json',
  ]))
  const search = item('[type=search]')
  search.value = '亮度'
  search.dispatchEvent(new Event('input'))
  expect(item('[data-page=image]').hidden).toBe(true)
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  expect(item('[data-panel=night]').hidden).toBe(false)
  const result = item('.ah-result svg')
  expect(result.style.filter).toBe('invert(1)')
  item('[data-key=sample] [data-value=dim]').click()
  const slider = item('[data-key=level]')
  slider.value = '55'
  slider.dispatchEvent(new Event('input'))
  expect(result.style.filter).toBe('brightness(55%)')
  expect(saveData).not.toHaveBeenCalled()
  saveData.mockResolvedValueOnce({ code: -1 })
  slider.dispatchEvent(new Event('change'))
  await idle()
  expect(notify).toHaveBeenCalledOnce()
  expect(result.style.filter).toBe('brightness(70%)')
  expect(night.get()).toEqual(nightDefaults)
  unsubscribe()
  await night.refresh({ level: 85 })
  expect(slider.value).toBe('70')
})

it('keeps the activation switch, unrelated fields and AVIF options when resetting the filter', async () => {
  setLocale('en')
  const { item, night, avif, idle, storage } = await setup({ level: 67, zoom: 'yes', mode: 'invalid', enabled: 0, other: true })
  expect(night.get()).toEqual(nightDefaults)
  expect(item('[data-page=night]').textContent).toContain('Night image filter')
  item('[data-page=night]').click()
  item('[data-key=mode] [data-value=dim]').click()
  item('[data-key=zoom]').click()
  item('[data-key=enabled]').click()
  await idle()
  expect(night.get()).toMatchObject({ enabled: false, zoom: false, mode: 'dim' })
  expect(item('.ah-night-fields').hidden).toBe(true)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  item('[data-panel=night] .ah-reset').click()
  await idle()
  expect(night.get().mode).toBe('dim')
  item('[data-panel=night] .ah-reset').click()
  await idle()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(storage.get('night-images.json')).toEqual({ ...nightDefaults, enabled: false, other: true })
  expect(storage.get('image-optimization.json')).toEqual({ paste: true, q: 88 })
  item('[data-page=image]').click()
  item('[data-key=paste]').click()
  await idle()
  expect(avif.get().paste).toBe(false)
  expect(night.get()).toEqual({ ...nightDefaults, enabled: false })
})
