// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { App } from 'siyuan'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { describe } from './assets'
import { Browser } from './Browser'
import type { BatchStart, BatchState } from './avif/batch'
import type { Inbox } from './editor'
import { selectRange } from './listSelection'
import type { UsageService } from './usage'

vi.mock('./navigation', () => ({ canOpen: () => true }))
vi.mock('./useWorkspace', () => ({ useWorkspace: () => workspace }))

const assets = Array.from({ length: 42 }, (_, index) =>
  describe({ path: 'assets/test-' + String(index).padStart(2, '0') + '.png', updated: 100 - index, local: true }))
const workspace = {
  assets, measured: assets.length, complete: true, settled: true,
  sizes: { merge: (file: unknown) => file, availability() {}, demand() {}, window() {}, get() {} },
}
const snapshot = {
  status: 'idle', paths: [], issues: [], latest: new Map(), previous: new Map(), notebooks: new Map(),
}
const usage = {
  getSnapshot: () => snapshot, subscribe: () => () => {}, refreshNotebooks() {},
} as unknown as UsageService

let root: ReturnType<typeof createRoot>
const one = (selector: string) => document.querySelector<HTMLInputElement>(selector)!
const selected = () => document.querySelectorAll('.asset[aria-selected=true]').length
const rows = () => [...document.querySelectorAll<HTMLElement>('.asset')]

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} })
  vi.stubGlobal('CSS', { escape: (s: string) => s })
  HTMLElement.prototype.scrollTo = vi.fn()
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  vi.unstubAllGlobals()
})

function mount() {
  const cancel = vi.fn()
  const confirm = vi.fn()
  let publish!: (state: BatchState) => void
  const batch = vi.fn<BatchStart>((paths, update) => {
    publish = update
    update({ phase: 'review', quality: 40, message: 'Check files', rows: paths.map((path, i) => ({
      path, status: i ? 'skipped' : 'ready', message: i ? 'No references' : 'Ready',
    })) })
    return { cancel, confirm }
  })
  const resource = vi.fn(() => ({ label: 'Single file', click: vi.fn() }))
  const convert = { resource, enabled: () => true, subscribe: () => () => {}, batch }
  act(() => root.render(<Browser app={{} as App} inbox={{} as Inbox} usage={usage} title="Hub" convert={convert} showMessage={vi.fn()} />))
  return { batch, resource, confirm, cancel, update: (state: BatchState) => act(() => publish(state)) }
}

it('selects a range in either direction, drops hidden paths and keeps the clicked file current', () => {
  const files = ['z', 'c', 'a', 'b'].map(path => ({ path }))
  expect([...selectRange(files, 'z', 'a')!]).toEqual(['z', 'c', 'a'])
  expect([...selectRange(files, 'a', 'c', new Set(['b', 'hidden']))!]).toEqual(['a', 'b', 'c'])
  expect(selectRange(files, 'gone', 'a')).toBeUndefined()
})

it('shares the filtered list selection with the review even for unmounted rows and cancels without confirming', () => {
  const { batch, cancel, confirm } = mount()
  expect(rows().length).toBeLessThan(assets.length)
  const header = one('.select-results input')
  act(() => one('.filename input').click())
  expect(header.indeterminate).toBe(true)
  act(() => { rows()[3].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })) })
  expect(selected()).toBe(4)
  act(() => header.click())
  expect(header.checked).toBe(true)
  act(() => one('.batch-open').click())
  expect(batch.mock.calls[0][0]).toEqual(assets.map(file => file.path))
  expect(one('.batch-dialog').textContent).toContain('No references')
  expect(one('.batch-dialog .confirm').textContent).toContain('1 张')
  expect(one('.table').parentElement!.hasAttribute('inert')).toBe(true)
  act(() => { one('.batch-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(confirm).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledOnce()
  expect(header.checked).toBe(true)
  act(() => header.click())
  expect(selected()).toBe(0)
})

it('limits select-all shortcuts to the file list and prevents dismissing a submitted conversion', () => {
  const { batch, confirm, update } = mount()
  function all(element: HTMLElement) {
    act(() => { element.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true })) })
  }
  all(one('.search input'))
  expect(selected()).toBe(0)
  all(rows()[0])
  act(() => one('.batch-open').click())
  expect(batch).toHaveBeenCalledOnce()
  act(() => one('.batch-dialog .confirm').click())
  expect(confirm).toHaveBeenCalledOnce()
  update({ phase: 'running', rows: [], message: 'Running', quality: 40 })
  act(() => { one('.batch-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(one('.batch-dialog').textContent).toContain('Running')
  update({ phase: 'done', rows: [{ path: assets[0].path, status: 'success', message: 'Saved' }], message: 'Done', quality: 40 })
  expect(one('.batch-list').textContent).toContain('Saved')
  act(() => one('.migration-actions button').click())
  expect(one('.batch-dialog')).toBeNull()
})

it('uses the whole filtered set and keeps unselected context targets single', () => {
  const { batch, resource } = mount()
  const search = one('.search input')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'test-0')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => one('.select-results input').click())
  act(() => one('.filename input').click())
  const menu = (index: number) => act(() => {
    rows()[index].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  })
  menu(0)
  expect(resource).toHaveBeenCalledWith(assets[0].path)
  expect(one('.popup.menu').textContent).toContain('Single file')
  menu(1)
  expect(one('.popup.menu').textContent).not.toContain('Single file')
  act(() => [...document.querySelectorAll<HTMLButtonElement>('.popup.menu button')]
    .find(button => button.textContent === '批量转换为 AVIF')!.click())
  expect(batch.mock.calls[0][0]).toEqual(assets.slice(1, 10).map(file => file.path))
})
