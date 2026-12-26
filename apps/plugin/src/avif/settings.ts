import { settingsStore, type SettingsHost } from '../settingsStore'
import { defaults, type AvifOptions } from './selection'

const storage = 'image-optimization.json'
const cutoffs = [0, 50, 100, 200, 500]
const notices = ['detailed', 'compact', 'errors'] as const

export function validated(data: Partial<AvifOptions>): AvifOptions {
  const { paste, picker, manual, q, save, min, notice } = data
  return {
    paste: paste === true, picker: picker === true,
    manual: typeof manual === 'boolean' ? manual : defaults.manual,
    q: q !== undefined && Number.isInteger(q) && q >= 1 && q <= 100 ? q : defaults.q,
    save: save !== undefined && Number.isInteger(save) && save >= 0 && save <= 80 && save % 5 === 0 ? save : defaults.save,
    min: min !== undefined && cutoffs.includes(min) ? min : defaults.min,
    notice: notice && notices.includes(notice) ? notice : defaults.notice,
  }
}

export function preferences(plugin: SettingsHost, notify: (text: string) => void) {
  return settingsStore(plugin, notify, storage, defaults, validated)
}

export type Preferences = Awaited<ReturnType<typeof preferences>>
export { cutoffs, notices }
