import { t } from './usageMessages'
import type { FileInfo } from './assets'

export type Candidate = FileInfo & { size: number; statUpdated: number }
export type DuplicateReport = {
  groups: Candidate[][]
  gaps: string[]
  time: number
  canceled: boolean
  total: number
}
type Open = (path: string, size: number, signal: AbortSignal) => Promise<ReadableStreamDefaultReader<Uint8Array>>
type Stat = (file: FileInfo, signal: AbortSignal) => Promise<FileInfo>

class ReadFailure extends Error {
  readonly file: Candidate
  constructor(file: Candidate, reason: string) {
    super(reason)
    this.file = file
  }
}

// Read to EOF and verify the original length and millisecond timestamp even
// after a mismatch. A failed read must never establish that a file is unique.
async function* chunks(file: Candidate, open: Open, stat: Stat, signal: AbortSignal) {
  signal.throwIfAborted()
  const reader = await open(file.path, file.size, signal).catch(() => undefined)
  if (!reader) throw new ReadFailure(file, t('readFailed'))
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel)
  try {
    let remaining = file.size
    let nextYield = Date.now() + 12
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done && !remaining) break
      if (done || value.length > remaining) throw new Error()
      remaining -= value.length
      for (let i = 0; i < value.length; i += 65536) {
        if (Date.now() >= nextYield) {
          await new Promise(resolve => setTimeout(resolve, 0))
          nextYield = Date.now() + 12
        }
        signal.throwIfAborted()
        yield value.subarray(i, i + 65536)
      }
    }
  } catch {
    throw new ReadFailure(file, t('lengthMismatch'))
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
  signal.throwIfAborted()
  const fresh = await stat({ path: file.path }, signal).catch(() => undefined)
  signal.throwIfAborted()
  if (!fresh?.local || fresh.size !== file.size || fresh.statUpdated !== file.statUpdated) {
    throw new ReadFailure(file, t('recheckFailed'))
  }
}

export async function equal(a: Candidate, b: Candidate, open: Open, stat: Stat, signal: AbortSignal) {
  const left = chunks(a, open, stat, signal), right = chunks(b, open, stat, signal)
  try {
    let x = (await left.next()).value, y = (await right.next()).value
    let same = true
    while (x && y) {
      const length = Math.min(x.length, y.length)
      if (same) for (let i = 0; i < length; i++) {
        if (x[i] !== y[i]) { same = false; break }
      }
      x = length === x.length ? (await left.next()).value : x.subarray(length)
      y = length === y.length ? (await right.next()).value : y.subarray(length)
    }
    return same
  } finally {
    await left.return()
    await right.return()
  }
}

export async function partition(files: Candidate[], report: DuplicateReport, open: Open, stat: Stat, signal: AbortSignal) {
  // Small exports often have identical sizes. Index their exact bytes once
  // within a 1 MiB budget instead of reopening every pair through the kernel.
  if (files.length > 2 && files[0].size * files.length <= 1024 * 1024) {
    const groups = new Map<string, Candidate[]>()
    try {
      for (const file of files) {
        try {
          let key = ''
          for await (const chunk of chunks(file, open, stat, signal)) {
            for (let i = 0; i < chunk.length; i += 8192) {
              key += String.fromCharCode(...chunk.subarray(i, i + 8192))
            }
          }
          const group = groups.get(key) ?? []
          group.push(file)
          groups.set(key, group)
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof ReadFailure)) throw error
          report.gaps.push(error.message + ' · ' + file.path)
        }
      }
    } finally {
      for (const group of groups.values()) if (group.length > 1) report.groups.push(group)
    }
    return
  }
  const classes: Candidate[][] = []
  try {
    candidates: for (const file of files) {
      signal.throwIfAborted()
      for (const group of classes) {
        while (group.length) {
          try {
            if (!await equal(group[0], file, open, stat, signal)) break
            group.push(file)
            continue candidates
          } catch (error) {
            signal.throwIfAborted()
            if (!(error instanceof ReadFailure)) throw error
            report.gaps.push(error.message + ' · ' + error.file.path)
            if (error.file === file) continue candidates
            // Retry against another confirmed member if the representative failed.
            group.shift()
          }
        }
      }
      classes.push([file])
    }
  } finally {
    for (const group of classes) if (group.length > 1) report.groups.push(group)
  }
}
