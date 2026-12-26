import { afterEach, expect, it, vi } from 'vitest'
import { setLocale } from './i18n'
import { pluginSetting } from './migrationSetting'
import { UsageService } from './usage'

class Setting {
  close: () => void
  constructor(options: { destroyCallback?: () => void }) { this.close = options.destroyCallback! }
  addItem() {}
  open() {}
}

afterEach(() => {
  setLocale('zh-CN')
  vi.unstubAllGlobals()
})

it('uses the active language for migration settings and accessibility labels', () => {
  const checkbox = { setAttribute: vi.fn() }
  const preview = { style: {} }
  const history = { style: {} }
  const elements = [checkbox, preview, history]
  vi.stubGlobal('document', { createElement: () => elements.shift() })
  vi.stubGlobal('localStorage', { getItem: () => null })
  const usage = new UsageService()
  setLocale('en')
  pluginSetting(Setting, vi.fn(), undefined, { usage, open: async () => true, alive: () => true })
  expect(checkbox.setAttribute).toHaveBeenCalledWith('aria-label', 'Include subfolders')
  expect(preview).toMatchObject({ textContent: 'Migrate all' })
  expect(history).toMatchObject({ textContent: 'Migration history' })
  usage.dispose()
})

it('resets recursion, leaves unrelated dialogs alone, and ignores unavailable or unloaded tabs', async () => {
  function dialog(settings: boolean, visible: boolean) {
    const action = { closest: () => settings, getClientRects: () => visible ? [{}] : [] }
    return { element: { querySelector: () => action }, destroy: vi.fn() }
  }
  const unrelated = dialog(false, true)
  const hidden = dialog(true, false)
  const parent = dialog(true, true)
  vi.stubGlobal('window', { siyuan: { dialogs: [unrelated, hidden, parent] } })
  vi.stubGlobal('localStorage', { getItem: () => null })
  const checkbox = { checked: false, setAttribute: vi.fn() }
  const button = { onclick: vi.fn(), style: {} }
  const history = { ...button }
  const buttons = [button, history]
  vi.stubGlobal('document', { createElement: (type: string) => type === 'input' ? checkbox : buttons.shift() })
  const usage = new UsageService()
  const preview = vi.spyOn(usage, 'previewMigration').mockResolvedValue()
  const records = vi.spyOn(usage, 'migrationHistory').mockResolvedValue()
  const open = vi.fn(async () => true)
  let alive = true
  pluginSetting(Setting, vi.fn(), undefined, { usage, open, alive: () => alive })
  await button.onclick()
  checkbox.checked = true
  await button.onclick()
  await button.onclick()
  expect(preview.mock.calls).toEqual([['root'], ['recursive'], ['root']])
  expect(parent.destroy).toHaveBeenCalledTimes(3)
  await history.onclick()
  expect(records).toHaveBeenCalledOnce()
  expect(unrelated.destroy).not.toHaveBeenCalled()
  expect(hidden.destroy).not.toHaveBeenCalled()
  open.mockResolvedValueOnce(false)
  await button.onclick()
  const opening = button.onclick()
  alive = false
  await opening
  expect(preview).toHaveBeenCalledTimes(3)
  expect(parent.destroy).toHaveBeenCalledTimes(4)
  usage.dispose()
})
