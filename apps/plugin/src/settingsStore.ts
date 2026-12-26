import type { Plugin } from 'siyuan'
import { t } from './i18n'

export type SettingsHost = Pick<Plugin, 'name' | 'saveData'>

// loadData may return stale cached data on failure. Only a confirmed missing
// file means the first edit may create preferences from defaults.
async function read(name: string, storage: string) {
  const response = await fetch('/api/file/getFile', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: '/data/storage/petal/' + name + '/' + storage }),
    signal: AbortSignal.timeout(4000),
  })
  const data = await response.json()
  if (response.status === 202 && data?.code === 404 && data.data === null) return {}
  if (response.status !== 200 || !data || typeof data !== 'object' || Array.isArray(data) || data.code != null) throw new Error()
  return data
}

export async function settingsStore<T extends object>(plugin: SettingsHost, notify: (text: string) => void,
  storage: string, defaults: T, validated: (data: Partial<T>) => T) {
  let current = defaults
  let queue = Promise.resolve()
  let pending = 0
  const listeners = new Set<() => void>()
  let status = ''
  function update(message: string) {
    status = message
    listeners.forEach(render => render())
  }
  function refresh(change?: Partial<T>) {
    pending++
    queue = queue.then(async () => {
      try {
        if (change) update(t('正在保存…', 'Saving…'))
        const latest = await read(plugin.name, storage)
        if (change) {
          const patch = validated(change)
          for (const key of Object.keys(change) as (keyof T)[]) latest[key] = patch[key]
          const response = await plugin.saveData(storage, latest)
          if (response?.code !== 0) throw new Error()
        }
        current = validated(latest)
        update(change ? t('已保存到本机', 'Saved on this device') : '')
      } catch {
        const error = change ? t('未能确认保存，请重新打开设置检查。', 'Save unconfirmed. Reopen settings to check.')
          : t('读取失败，继续使用当前设置。', 'Could not load settings. Keeping current preferences.')
        update(error)
        notify(error)
      } finally {
        pending--
        if (!pending) listeners.forEach(render => render())
      }
    })
    return queue
  }
  await refresh()
  return {
    get: () => current, status: () => status, pending: () => pending > 0, refresh,
    subscribe(render: () => void) {
      listeners.add(render)
      return () => listeners.delete(render)
    },
  }
}
