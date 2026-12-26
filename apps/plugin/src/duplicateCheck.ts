import { t } from './usageMessages'
import { desktopReads } from './desktopReads'
import { bounded } from './discovery'
import { partition, type Candidate, type DuplicateReport } from './duplicates'
import { inventory, localReader, metadata } from './workspace'
import type { FileInfo } from './assets'

export async function checkDuplicates(signal: AbortSignal, progress: (phase: 'inventory' | 'sizes' | 'compare', count: number) => void) {
  const report: DuplicateReport = { time: 0, canceled: false, total: 0, gaps: [], groups: [] }
  const { gaps } = report
  let files: FileInfo[] = []
  const binding = desktopReads(signal)
  try {
    const fresh = await inventory(signal, batch => progress('inventory', batch.length), undefined, undefined, gaps, binding)
    const local = await binding
    const stat = (file: FileInfo) => metadata(file, signal, local)
    signal.throwIfAborted()
    files = fresh.files
    report.total = files.length
    progress('sizes', files.length)
    const buckets = new Map<number, Candidate[]>()
    await bounded(files, signal, async file => {
      if (/[?#%]/.test(file.path)) {
        gaps.push(t('ambiguous', { path: file.path }))
        return
      }
      const info = await stat(file).catch(() => undefined)
      signal.throwIfAborted()
      if (!info || info.size == null) gaps.push(t('sizeFailed', { path: file.path }))
      else if (!info.local) gaps.push(t('unavailable', { path: file.path }))
      else if (info.statUpdated == null || !Number.isSafeInteger(info.statUpdated)) gaps.push(t('modifiedFailed', { path: file.path }))
      else if (file.updated != null && Math.floor(info.statUpdated / 1000) !== file.updated / 1000) {
        gaps.push(t('changed', { path: file.path }))
      } else {
        const bucket = buckets.get(info.size) ?? []
        bucket.push({ ...info, size: info.size, statUpdated: info.statUpdated })
        buckets.set(info.size, bucket)
      }
      if (info) Object.assign(file, info)
    })
    const candidates = [...buckets.values()].filter(bucket => bucket.length > 1)
    progress('compare', candidates.reduce((count, bucket) => count + bucket.length, 0))
    const compare = await local?.revalidate()
    for (const bucket of candidates) {
      await partition(bucket, report, compare?.open ?? localReader, file => metadata(file, signal, compare), signal)
    }
    await local?.revalidate()
  } catch {
    if (!signal.aborted) {
      report.groups = []
      files = []
      gaps.push(t('comparisonFailed'))
    }
  }
  report.time = Date.now()
  report.canceled = signal.aborted
  // A canceled metadata pass may still have requests settling. Only deliver
  // inventory with metadata that was actually observed before cancellation.
  return { report, files: signal.aborted ? files.filter(file => file.size != null) : files }
}
