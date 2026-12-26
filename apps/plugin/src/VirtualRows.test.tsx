// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { describe } from './assets'
import { FileIcon } from './Details'
import type { Row } from './rows'
import { VirtualRows } from './VirtualRows'
import { imageBlob } from './workspace'

vi.mock('./navigation', () => ({ canOpen: () => true }))
vi.mock('./workspace', async original => ({
  ...await original<typeof import('./workspace')>(),
  imageBlob: vi.fn(async () => new Blob(['image'])),
}))

const files = Array.from({ length: 40 }, (_, i) =>
  describe({ path: 'assets/' + i + '.avif', size: 41, local: true }))
const groups = [{ key: '', title: '', files }]
const collapsed = new Set<string>()
const list = createRef<HTMLDivElement>()
const observers = new Map<Element, (visible: boolean) => void>()
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class {
    element?: Element
    readonly show: (visible: boolean) => void
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      this.show = isIntersecting => callback([{ isIntersecting }])
    }
    observe(element: Element) {
      this.element = element
      observers.set(element, this.show)
    }
    disconnect() { if (this.element) observers.delete(this.element) }
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  observers.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function mount(render: (row: Row, index: number) => React.ReactNode) {
  act(() => root.render(<VirtualRows groups={groups} mode="flat" collapsed={collapsed} list={list}
    onWindow={vi.fn()} onScroll={vi.fn()} onCopy={vi.fn()} renderRow={render}>{null}</VirtualRows>))
}

function scroll(top: number) {
  act(() => {
    list.current!.scrollTop = top
    list.current!.dispatchEvent(new Event('scroll'))
  })
}

it('renders only newly mounted rows on scroll but applies parent changes to existing rows', () => {
  const render = vi.fn((_: Row, index: number) => <span>{index}</span>)
  mount(render)
  render.mockClear()
  scroll(34)
  expect(render.mock.calls.map(([, index]) => index)).toEqual([6])
  scroll(68)
  expect(render.mock.calls.map(([, index]) => index)).toEqual([6, 7])
  mount((_, index) => <span>updated {index}</span>)
  expect(list.current!.textContent).toContain('updated 6')
})

it('loads only still visible thumbnails after scrolling, bounding concurrent decodes and canceling on close', async () => {
  const decodes: (() => void)[] = []
  vi.stubGlobal('Image', class {
    decode() { return new Promise<void>(resolve => decodes.push(resolve)) }
    removeAttribute() {}
  })
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:thumb', revokeObjectURL: vi.fn() })
  mount(row => <FileIcon file={row.file!} />)
  scroll(34)
  const visible = [...observers.values()]
  visible.forEach(show => show(true))
  act(() => vi.advanceTimersByTime(80))
  scroll(68)
  visible[0](false)
  act(() => vi.advanceTimersByTime(80))
  expect(imageBlob).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTime(30))
  expect(vi.mocked(imageBlob).mock.calls.map(([path]) => path)).toEqual([files[1].path, files[2].path])
  expect(decodes).toHaveLength(2)
  await act(async () => decodes.shift()!())
  expect(imageBlob).toHaveBeenCalledTimes(3)
  expect(list.current!.querySelectorAll('img')).toHaveLength(1)
  scroll(102)
  expect(list.current!.querySelectorAll('img')).toHaveLength(1)
  act(() => root.render(null))
  await act(async () => {
    decodes.forEach(finish => finish())
    vi.runAllTimers()
  })
  expect(imageBlob).toHaveBeenCalledTimes(3)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3)
  expect(observers.size).toBe(0)
})
