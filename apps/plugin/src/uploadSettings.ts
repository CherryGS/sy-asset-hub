import { settingsStore, type SettingsHost } from './settingsStore'

export function uploadPreferences(plugin: SettingsHost, notify: (text: string) => void) {
  return settingsStore(plugin, notify, 'uploads.json', { monthly: false },
    data => ({ monthly: data.monthly === true }))
}

export type UploadPreferences = Awaited<ReturnType<typeof uploadPreferences>>
