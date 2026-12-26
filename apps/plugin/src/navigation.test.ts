import { beforeEach, expect, it, vi } from 'vitest'
import { prepareLocation } from './locate'
import { setLocale } from './i18n'

const actions = vi.hoisted(() => ({
  openNotebook: vi.fn(), locateBlock: vi.fn(), readNotebooks: vi.fn(),
}))
vi.mock('./workspace', () => actions)
vi.mock('./usage', () => actions)

const box = '20240528000000-abc1234'
const id = '20240528000000-abc1235'
const go = (accept = true) => prepareLocation(id, box, new AbortController().signal, async () => accept)

beforeEach(() => {
  vi.resetAllMocks()
  actions.readNotebooks.mockResolvedValue(new Map([[box, { closed: true, encrypted: false }]]))
  actions.locateBlock.mockResolvedValue(true)
})

it('keeps a closed notebook closed on decline', async () => {
  expect(await go(false)).toBeUndefined()
  expect(actions.openNotebook).not.toHaveBeenCalled()
  expect(actions.locateBlock).not.toHaveBeenCalled()
})

it('rechecks on confirmation and verifies the target before navigation', async () => {
  expect(await go()).toBe(true)
  expect(actions.readNotebooks).toHaveBeenCalledTimes(2)
  expect(actions.openNotebook).toHaveBeenCalledTimes(1)
  expect(actions.locateBlock).toHaveBeenCalledExactlyOnceWith(id, box, expect.any(AbortSignal))
})

it('distinguishes opening and locating failures', async () => {
  actions.openNotebook.mockRejectedValueOnce(new Error())
  expect(await go()).toContain('打开笔记本失败')
  actions.locateBlock.mockResolvedValue(false)
  expect(await go()).toContain('未能定位')
})

it('looks up navigation failures in the current language', async () => {
  setLocale('en')
  try {
    actions.locateBlock.mockResolvedValue(false)
    expect(await go()).toContain('Could not locate the reference')
  } finally {
    setLocale('zh-CN')
  }
})
