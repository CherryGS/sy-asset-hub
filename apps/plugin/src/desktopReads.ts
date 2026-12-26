import { t } from './migrationMessages'
import { desktopFiles, rootPath } from './desktopFiles'

let lifecycle: AbortController | undefined

export function enableDesktopReads(frontend: () => string) {
  lifecycle?.abort()
  lifecycle = undefined
  const owner = new AbortController()
  if (['desktop', 'desktop-window'].includes(frontend())) lifecycle = owner
  return () => {
    owner.abort()
    if (lifecycle === owner) lifecycle = undefined
  }
}

function environment() {
  const host = window as Window & { process?: NodeJS.Process; require?: NodeJS.Require }
  const { origin } = window.location
  const system = window.siyuan.config?.system
  if (host.process?.platform !== 'win32' || typeof host.process.versions?.electron !== 'string'
    || !host.process.versions.electron || typeof host.require !== 'function'
    || !/^https?:\/\/127\.0\.0\.1:\d+$/.test(origin) || system?.kernelVersion !== '3.9.1') throw new Error()
  const root = rootPath(system.workspaceDir)
  if (rootPath(system.dataDir) !== root + '\\data') throw new Error()
  return { root, origin, load: host.require }
}

async function connect(signal: AbortSignal, lost: AbortController, expected?: string, backup?: string) {
  const { root, origin, load } = environment()
  if (expected !== undefined && rootPath(expected) !== root) throw new Error()
  if (backup !== undefined && !/^\/asset-hub-backups\/[a-f0-9]{32}$/.test(backup)) throw new Error()
  const timed = AbortSignal.any([signal, AbortSignal.timeout(3000)])
  let negotiating = true
  function check() {
    if (negotiating) timed.throwIfAborted()
    signal.throwIfAborted()
    try {
      const current = environment()
      if (root === current.root && origin === current.origin) return
    } catch { /* The host can disappear during a read. */ }
    lost.abort(new Error(t('workspaceChanged')))
    lost.signal.throwIfAborted()
  }
  async function negotiate() {
    check()
    const target = await load('electron').ipcRenderer.invoke('siyuan-get', { cmd: 'kernelConnection' })
    if (target?.kernelMode !== 'local' || target.ownsKernel !== true || target.kernelOrigin !== origin) throw new Error()
    check()
    const route = '/api/system/getWorkspaceInfo'
    const response = await fetch(route, {
      method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' },
      mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: timed,
    })
    if (!response.ok || response.redirected || response.url !== origin + route) throw new Error()
    const { code, data } = await response.json()
    if (code !== 0 || data?.siyuanVer !== '3.9.1' || rootPath(data.workspaceDir) !== root) throw new Error()
    check()
    // Electron's patched fs can treat an attachment ending in .asar as a directory.
    const fs = load('original-fs').promises
    if (typeof fs.open !== 'function' || typeof fs.readdir !== 'function') throw new Error()
    const files = await desktopFiles(fs, root, backup, signal, check)
    check()
    negotiating = false
    return { ...files, origin, root, check, shell: () => load('electron').shell }
  }
  let stop: () => void
  const timeout = new Promise<never>((_, reject) => {
    stop = () => reject(timed.reason)
    timed.addEventListener('abort', stop)
  })
  try {
    return await Promise.race([negotiate(), timeout])
  } finally {
    timed.removeEventListener('abort', stop!)
  }
}

export type DesktopReads = Awaited<ReturnType<typeof connect>>

// An unavailable initial binding selects the kernel reader for this operation.
// Once established, a failed recheck must stop the operation instead.
export async function desktopReads(signal: AbortSignal, expected?: string, backup?: string) {
  const owner = lifecycle
  if (!owner) return
  const lost = new AbortController()
  const active = (request: AbortSignal) => AbortSignal.any([request, owner.signal, lost.signal])
  const first = await connect(active(signal), lost, expected, backup).catch(() => undefined)
  signal.throwIfAborted()
  owner.signal.throwIfAborted()
  lost.signal.throwIfAborted()
  if (!first) return
  const { root, origin, roots } = first
  async function revalidate(request = signal) {
    try {
      const next = await connect(active(request), lost, root, backup)
      if (next.origin !== origin) throw new Error()
      for (const [path, info] of roots) {
        const current = next.roots.get(path)
        if (current?.dev !== info.dev || current.ino !== info.ino) throw new Error()
      }
      return next
    } catch {
      // User stop still permits recovery checks with a separate lifetime.
      request.throwIfAborted()
      lost.abort(new Error(t('workspaceRecheck')))
      throw lost.signal.reason
    }
  }
  return { ...first, revalidate }
}
