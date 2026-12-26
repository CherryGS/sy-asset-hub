import { safeSegment } from './assets'
import { locale } from './i18n'
import { t } from './hostMessages'

export function monthlyFolder(date: Date) {
  const two = (n: number) => String(n).padStart(2, '0')
  return 'assets/' + String(date.getFullYear()).padStart(4, '0') + '/' + two(date.getMonth() + 1)
}

type Outcome = {
  status: 'failed' | 'success' | 'partial' | 'canceled'
  input: { files: readonly unknown[] }
  acceptedInput?: { files: readonly unknown[] }
  rejected?: { index: number }[]
  succFiles?: { index: number; path: string }[]
  failedFiles?: { index: number }[]
}

function confirmed(path: string, folder: string) {
  // A different path alone cannot distinguish reuse from a misplaced new file.
  if (!path?.startsWith(folder + '/')) return false
  const name = path.slice(folder.length + 1)
  if (!safeSegment(name) || /[?#]/.test(name)) return false
  try {
    return safeSegment(decodeURIComponent(name))
  } catch {
    return false
  }
}

function label(file: unknown, index: number) {
  const position = t('position', { position: index + 1 })
  if (!file || typeof file !== 'object' || !('name' in file) || typeof file.name !== 'string') return position
  const name = file.name.length > 36 ? file.name.slice(0, 24) + '…' + file.name.slice(-10) : file.name
  return position + ' ' + name.replace(/[\r\n\t]/g, ' ').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export function importNotice(result: Outcome, directedFolder?: string, existing?: ReadonlySet<string>) {
  if (result.status === 'failed' || result.status === 'canceled') return
  const message = directedFolder ? t('unconfirmed') : t('skipped')
  const rejected = new Set(result.rejected?.map(item => item.index))
  const failed = new Set(result.failedFiles?.map(item => item.index))
  const paths = new Map<number, string>()
  for (const { index, path } of result.succFiles ?? []) {
    paths.set(index, paths.has(index) ? '' : path)
  }

  // Rejections refer to original positions. Multipart results use compacted indices.
  const positions = result.input.files.map((_, i) => i).filter(i => !rejected.has(i))
  if (result.acceptedInput && result.acceptedInput.files.length !== positions.length) return message
  const affected = positions.filter((_, index) => {
    if (failed.has(index)) return false
    const path = paths.get(index)
    if (path?.startsWith('file:')) return false
    return !directedFolder || !path || (!confirmed(path, directedFolder) && !existing?.has(path))
  })
  if (!affected.length) return
  if (result.input.files.length === 1) return message
  const items = affected.slice(0, 3).map(i => label(result.input.files[i], i)).join(locale() === 'zh-CN' ? '、' : ', ')
  return t('importItems', { message, items: affected.length > 3 ? t('moreItems', { items }) : items })
}
