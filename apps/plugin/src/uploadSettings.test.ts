// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { preferences } from './avif/settings'
import { settingsPanel } from './settingsPanel'
import { uploadPreferences } from './uploadSettings'

afterEach(() => vi.unstubAllGlobals())

it('opts in only after a confirmed save and keeps migration and image settings independent', async () => {
  const storage = new Map<string, object>([['image-optimization.json', { paste: true }]])
  vi.stubGlobal('fetch', async (_url: string, { body }: RequestInit) => {
    const data = storage.get(JSON.parse(String(body)).path.split('/').pop())
    return data ? Response.json(data) : Response.json({ code: 404, data: null }, { status: 202 })
  })
  const saveData = vi.fn(async (name: string, data: object) => {
    storage.set(name, data)
    return { code: 0 }
  })
  const notify = vi.fn()
  const host = { name: 'sy-asset-hub', saveData }
  const avif = await preferences(host, notify)
  const uploads = await uploadPreferences(host, notify)
  const recursive = document.createElement('input')
  recursive.type = 'checkbox'
  const preview = document.createElement('button')
  const history = document.createElement('button')
  const { root, unsubscribe } = settingsPanel(avif, { uploads, recursive, preview, history })
  document.body.replaceChildren(root)
  const idle = () => vi.waitFor(() => expect(uploads.pending() || avif.pending()).toBe(false))
  await idle()
  const search = root.querySelector<HTMLInputElement>('[type=search]')!
  search.value = '上传时按月归档'
  search.dispatchEvent(new Event('input'))
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  const panel = root.querySelector<HTMLElement>('[data-panel=folder]')!
  expect(panel.hidden).toBe(false)
  const monthly = panel.querySelector<HTMLInputElement>('[data-key=monthly]')!
  expect(monthly.checked).toBe(false)
  expect(saveData).not.toHaveBeenCalled()
  expect(panel.contains(preview) && panel.contains(history)).toBe(true)
  recursive.click()
  saveData.mockResolvedValueOnce({ code: -1 })
  monthly.click()
  await idle()
  expect(notify).toHaveBeenCalledOnce()
  expect(monthly.checked).toBe(false)
  expect(uploads.get().monthly).toBe(false)
  monthly.click()
  await idle()
  expect(recursive.checked).toBe(true)
  expect(storage.get('image-optimization.json')).toEqual({ paste: true })
  expect((await uploadPreferences(host, notify)).get().monthly).toBe(true)
  storage.set('uploads.json', { monthly: 'true' })
  await uploads.refresh()
  expect(monthly.checked).toBe(false)
  unsubscribe()
  await uploads.refresh({ monthly: true })
  expect(monthly.checked).toBe(false)
})
