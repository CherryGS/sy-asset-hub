// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Plugin } from 'siyuan'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { describe, type Asset } from '../assets'
import { Details, FileIcon } from '../Details'
import { Preview } from '../Preview'
import { nightDefaults, type NightSettings } from '../nightSettings'
import { libraryMarker } from './address'
import { watchNightImages } from './connect'
import { NightMenu } from './NightMenu'
import { LibraryFilters } from './useNightFilter'

vi.mock('../navigation', () => ({ canOpen: () => true }))
vi.mock('../workspace', async original => ({
  ...await original<typeof import('../workspace')>(),
  imageBlob: async () => new Blob(['example']),
}))

const file = describe({ path: 'assets/file #1.png', local: true, size: 42 })
const marker = libraryMarker(file.path, location.origin)!
const other = describe({ path: 'assets/other.png', local: true, size: 42 })
const host = { fetchSyncPost: vi.fn(), showMessage: vi.fn() }
const plugin = {
  name: 'sy-asset-hub', eventBus: { on: vi.fn(), off: vi.fn() }, saveData: vi.fn(), removeData: vi.fn(),
}
const config = { readonly: false }
const roots = new Set<ReturnType<typeof createRoot>>()
let settings: NightSettings
let changed: () => void
let filters: ReturnType<typeof watchNightImages>

async function update(change: Partial<NightSettings>) {
  settings = { ...settings, ...change }
  await act(async () => changed())
}

function tab() {
  const shadow = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' })
  const root = createRoot(shadow)
  roots.add(root)
  return {
    show: (asset: Asset, menu = true) => act(async () => {
      root.render(<LibraryFilters value={filters.subscribe}>
        <FileIcon key={'icon' + asset.path} file={asset} />
        <Details file={asset} />
        <Preview key={asset.path} file={asset} open={vi.fn()} />
        {menu && <NightMenu key={'menu' + asset.path} file={asset} close={vi.fn()} />}
      </LibraryFilters>)
    }),
    image: () => shadow.querySelector('img')!,
    effects: () => [...shadow.querySelectorAll('img')].map(image => image.style.getPropertyValue('--night-filter')),
    choice: () => shadow.querySelector('.night-menu [aria-pressed=true]')?.textContent,
    click: (selector: string) => act(async () => shadow.querySelector<HTMLButtonElement>(selector)!.click()),
    close: () => {
      act(() => root.unmount())
      roots.delete(root)
    },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    observe: () => void
    constructor(callback: (items: { isIntersecting: boolean }[]) => void) {
      this.observe = () => callback([{ isIntersecting: true }])
    }
    disconnect() {}
  })
  let id = 0
  URL.createObjectURL = () => 'blob:example-' + ++id
  URL.revokeObjectURL = vi.fn()
  config.readonly = false
  window.siyuan = { config } as typeof window.siyuan
  document.documentElement.dataset.themeMode = 'dark'
  document.body.innerHTML = '<div class="protyle-wysiwyg"><span class="img"><img src="assets/file%20%231.png?style=thumb"></span></div>'
  host.fetchSyncPost.mockResolvedValue({ code: 0, data: [] })
  plugin.saveData.mockResolvedValue({ code: 0 })
  settings = { ...nightDefaults, enabled: false }
  filters = watchNightImages(plugin as unknown as Plugin, host, {
    get: () => settings,
    subscribe(callback) { changed = callback; return () => true },
  })
})

afterEach(() => {
  act(() => {
    for (const root of roots) root.unmount()
    filters.stop()
  })
  roots.clear()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const original = ['', '', '']
const invert = Array(3).fill('invert(100%)')
const dim = Array(3).fill('brightness(70%)')

it('shares confirmed choices across the editor and mounted views while tabs, themes and zoom change', async () => {
  const first = tab()
  const second = tab()
  await first.show(file)
  expect(first.effects()).toEqual(original)
  expect(host.fetchSyncPost).not.toHaveBeenCalled()
  await update({ enabled: true })
  await second.show(file)
  expect(first.effects()).toEqual(invert)
  expect(second.choice()).toBe('跟随默认')
  expect(first.image().src).not.toBe(second.image().src)
  let confirm!: () => void
  plugin.saveData.mockReturnValueOnce(new Promise(resolve => { confirm = () => resolve({ code: 0 }) }))
  await first.click('.night-menu button:last-child')
  expect(plugin.saveData).toHaveBeenCalledExactlyOnceWith('night-image-dimming/v1/' + marker, '1')
  expect(second.choice()).toBeUndefined()
  expect(second.effects()).toEqual(invert)
  await act(async () => confirm())
  expect(second.effects()).toEqual(dim)
  expect(second.choice()).toBe('降低亮度')
  expect(document.head.querySelector('style[media=screen]')!.textContent).toContain('brightness(70%)')
  await update({ zoom: false })
  await second.click('[aria-label=放大]')
  expect(second.effects()).toEqual([...dim.slice(0, 2), ''])
  await second.click('[aria-label=适应窗口]')
  expect(second.effects()).toEqual(dim)
  const retired = first.image()
  await first.show(other)
  expect(retired.style.getPropertyValue('--night-filter')).toBe('')
  expect(first.effects()).toEqual(invert)
  first.close()
  await act(async () => { document.documentElement.dataset.themeMode = 'light' })
  expect(second.effects()).toEqual(original)
  expect(second.choice()).toBeUndefined()
  await act(async () => { document.documentElement.dataset.themeMode = 'dark' })
  expect(second.effects()).toEqual(dim)
  await update({ enabled: false })
  expect(second.effects()).toEqual(original)
  expect(document.head.querySelector('style[media=screen]')).toBeNull()
  expect(plugin.eventBus.off).toHaveBeenCalledOnce()
  expect(host.fetchSyncPost).toHaveBeenCalledExactlyOnceWith('/api/file/readDir',
    { path: '/data/storage/petal/sy-asset-hub/night-image-dimming/v1' }, undefined, false, expect.any(AbortSignal))
})

it('retries unreadable choices only on menu reopen and keeps saved filters in read-only mode', async () => {
  const view = tab()
  host.fetchSyncPost.mockImplementation(async url => url === '/api/file/getFile'
    ? 'invalid' : { code: 0, data: [{ name: marker, isDir: false, isSymlink: false }] })
  await update({ enabled: true })
  await view.show(file, false)
  expect(view.effects()).toEqual(invert)
  expect(host.showMessage).toHaveBeenCalledOnce()
  expect(host.fetchSyncPost).toHaveBeenCalledTimes(2)
  host.fetchSyncPost.mockResolvedValueOnce({ code: 0, data: [{ name: marker, isDir: false, isSymlink: false }] })
    .mockResolvedValueOnce(1)
  await view.show(file)
  expect(view.effects()).toEqual(dim)
  expect(view.choice()).toBe('降低亮度')
  config.readonly = true
  await view.show(file, false)
  await view.show(file)
  expect(view.effects()).toEqual(dim)
  expect(view.choice()).toBeUndefined()
  expect(plugin.saveData).not.toHaveBeenCalled()
  expect(plugin.removeData).not.toHaveBeenCalled()
})

it('omits controls for missing, undownloaded and non-image files', async () => {
  await update({ enabled: true })
  const view = tab()
  for (const asset of [{ ...file, local: false }, { ...file, local: undefined },
    { ...file, unavailable: '缺失' as const }, describe({ path: 'assets/doc.pdf', local: true }),
    describe({ path: 'assets/movie.mp4', local: true })]) {
    await view.show(asset)
    expect(view.choice()).toBeUndefined()
    expect(view.effects()).toEqual([])
  }
})
