import type { Hint } from './assets'

export function excerptText(hint: Hint) {
  const text = hint.excerpt?.trim()
  return text?.endsWith(' ' + hint.path) ? text.slice(0, -hint.path.length).trimEnd() : text
}

export function bytes(value?: number) {
  if (value == null) return '—'
  const unit = Math.min(4, Math.floor(Math.log(Math.max(value, 1)) / Math.log(1024)))
  return (value / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]
}

export function date(value?: number) {
  if (!value) return '—'
  const time = new Date(value)
  return [time.getFullYear(), String(time.getMonth() + 1).padStart(2, '0'), String(time.getDate()).padStart(2, '0')].join('-')
    + ' ' + time.toTimeString().slice(0, 5)
}
