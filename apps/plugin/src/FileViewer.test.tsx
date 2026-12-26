// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { App } from 'siyuan'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { describe, type Asset } from './assets'
import { Browser } from './Browser'
import type { Inbox } from './editor'
import { openFile } from './navigation'
import { previewContent } from './previewContent'
import type { UsageService } from './usage'

vi.mock('./navigation', () => ({ canOpen: () => false, openFile: vi.fn(async () => {}) }))
vi.mock('./useWorkspace', () => ({ useWorkspace: () => workspace }))
vi.mock('./previewContent', async original => ({
  ...await original<typeof import('./previewContent')>(),
  previewContent: vi.fn(async (file: Asset) => ({ kind: 'text', text: file.name, truncated: false })),
}))

const assets = Array.from('ABCDEFGHIJ', (letter, i) =>
  describe({ path: 'assets/' + letter + (letter === 'D' ? '.zip' : '.txt'), updated: 10 - i, size: 5, local: true }))
const workspace = {
  assets, measured: assets.length, complete: true, settled: true,
  sizes: {
    merge: (file: Asset) => file, resolve: async (file: Asset) => file,
    availability() {}, demand() {}, window() {}, get() {},
  },
}
const snapshot = { status: 'idle', paths: [], issues: [], latest: new Map(), previous: new Map(), notebooks: new Map() }
const start = vi.fn()
const usage = {
  getSnapshot: () => snapshot, subscribe: () => () => {}, refreshNotebooks() {}, start,
} as unknown as UsageService

let root: ReturnType<typeof createRoot>
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!
const row = (i: number) => find('.asset[data-row="' + i + '"]')
const viewer = () => find('.viewer')
async function key(key: string, target: HTMLElement = viewer()) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
}
async function enter() {
  const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent === '连续查看')!
  await act(async () => button.click())
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} })
  HTMLElement.prototype.scrollTo = vi.fn()
  root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(<Browser app={{} as App} inbox={{} as Inbox} usage={usage} title="Hub" showMessage={vi.fn()} />))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('browses the multi-selection in list order from the context file without changing the list', async () => {
  for (const i of [4, 0, 2]) await key(' ', row(i))
  const references = find('aside').textContent
  act(() => { row(2).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
  await enter()
  expect(viewer().textContent).toContain('2 / 3')
  expect(find('.viewer pre').textContent).toBe('C.txt')
  const signal = vi.mocked(previewContent).mock.calls[0][1]
  await key('ArrowRight')
  expect(signal.aborted).toBe(true)
  expect(find('.viewer pre').textContent).toBe('E.txt')
  expect(find('[aria-label="下一个文件"]').hasAttribute('disabled')).toBe(true)
  await key('ArrowRight')
  expect(find('.viewer pre').textContent).toBe('E.txt')
  await act(async () => find('[aria-label="上一个文件"]').click())
  await key('ArrowLeft')
  expect(find('.viewer pre').textContent).toBe('A.txt')
  await key('Escape')
  expect(viewer()).toBeNull()
  expect(document.activeElement).toBe(row(0))
  expect(find('aside').textContent).toBe(references)
  expect(document.querySelectorAll('.asset[aria-selected=true]')).toHaveLength(3)
  expect(start).not.toHaveBeenCalled()
})

it('browses past mounted rows from an unselected hover target and ignores a late read', async () => {
  vi.useFakeTimers()
  await key(' ', row(0))
  await key(' ', row(2))
  await act(async () => {
    row(1).querySelector('.file-icon')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
  })
  expect(find('.popup.preview pre').textContent).toBe('B.txt')
  let finish!: () => void
  vi.mocked(previewContent).mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ kind: 'text', text: 'late', truncated: false })
  }))
  await enter()
  expect(viewer().textContent).toContain('2 / 10')
  expect(row(9)).toBeNull()
  await key('ArrowRight')
  await act(async () => finish())
  expect(find('.viewer pre').textContent).toBe('C.txt')
  for (let i = 3; i < 10; i++) await key('ArrowRight')
  expect(find('.viewer pre').textContent).toBe('J.txt')
  act(() => find('[aria-label="退出连续查看"]').click())
  expect(document.activeElement).toBe(row(9))
  expect(document.querySelectorAll('.asset[aria-selected=true]')).toHaveLength(2)
})

async function doubleClick(i: number) {
  for (const [type, detail] of [['click', 1], ['click', 2], ['dblclick', 2]] as const) {
    await act(async () => { row(i).dispatchEvent(new MouseEvent(type, { bubbles: true, detail })) })
  }
}

it('keeps the pre-click multi-selection and focuses the last viewed file on exit', async () => {
  for (const i of [4, 0, 2]) await key(' ', row(i))
  await doubleClick(2)
  expect(viewer().textContent).toContain('2 / 3')
  await key('ArrowRight')
  expect(find('.viewer pre').textContent).toBe('E.txt')
  await key('Escape')
  expect(document.activeElement).toBe(row(4))
  expect(document.querySelectorAll('.asset[aria-selected=true]')).toHaveLength(3)
  expect(openFile).not.toHaveBeenCalled()
})

it('uses the previous open action for unsupported files, initial read failures and Enter', async () => {
  await doubleClick(3)
  expect(viewer()).toBeNull()
  expect(openFile).toHaveBeenCalledTimes(1)
  vi.mocked(previewContent).mockRejectedValueOnce(new Error('unreadable'))
  await doubleClick(1)
  expect(viewer()).toBeNull()
  expect(openFile).toHaveBeenCalledTimes(2)
  await key('Enter', row(0))
  expect(openFile).toHaveBeenCalledTimes(3)
})

it('stays in the viewer when later files cannot be previewed', async () => {
  await doubleClick(2)
  await key('ArrowRight')
  expect(viewer().textContent).toContain('D.zip')
  vi.mocked(previewContent).mockRejectedValueOnce(new Error('unreadable'))
  await key('ArrowRight')
  expect(viewer().textContent).toContain('暂时无法预览')
  expect(openFile).not.toHaveBeenCalled()
})
