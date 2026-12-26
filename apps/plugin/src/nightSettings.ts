import { settingsStore, type SettingsHost } from './settingsStore'

export type NightSettings = {
  enabled: boolean
  mode: 'invert' | 'dim'
  level: number
  zoom: boolean
}

export const nightDefaults: NightSettings = { enabled: true, mode: 'invert', level: 70, zoom: true }

function validated({ enabled, mode, level, zoom }: Partial<NightSettings>): NightSettings {
  return {
    enabled: typeof enabled === 'boolean' ? enabled : nightDefaults.enabled,
    mode: mode === 'dim' ? mode : nightDefaults.mode,
    level: typeof level === 'number' && level >= 10 && level <= 100 && level % 5 === 0 ? level : nightDefaults.level,
    zoom: typeof zoom === 'boolean' ? zoom : nightDefaults.zoom,
  }
}

export function nightPreferences(plugin: SettingsHost, notify: (text: string) => void) {
  return settingsStore(plugin, notify, 'night-images.json', nightDefaults, validated)
}

export type NightPreferences = Awaited<ReturnType<typeof nightPreferences>>
