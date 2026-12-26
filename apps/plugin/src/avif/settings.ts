import type { Plugin } from 'siyuan'
import { t } from './results'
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

// loadData may return stale cached data on failure. Only a confirmed missing
// file means the first edit may create preferences from defaults.
async function read(name: string) {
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

export async function preferences(plugin: Pick<Plugin, 'name' | 'saveData'>, notify: (text: string) => void) {
  let current = defaults
  let queue = Promise.resolve()
  let pending = 0
  const listeners = new Set<() => void>()
  let status = ''
  function update(message: string) {
    status = message
    listeners.forEach(render => render())
  }
  function refresh(change?: Partial<AvifOptions>) {
    pending++
    queue = queue.then(async () => {
      try {
        if (change) update(t('正在保存…', 'Saving…'))
        const latest = await read(plugin.name)
        if (change) {
          const patch = validated(change)
          for (const key of Object.keys(change) as (keyof AvifOptions)[]) latest[key] = patch[key]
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

export type Preferences = Awaited<ReturnType<typeof preferences>>
export { cutoffs, notices }
