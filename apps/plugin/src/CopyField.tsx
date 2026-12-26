import { t } from './browserMessages'
import { Check, Copy, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type CopyFieldProps = {
  label: string
  value: string
  caption?: string
}

export function CopyField({ label, value, caption = value }: CopyFieldProps) {
  const [status, setStatus] = useState<'copied' | 'copyFailed'>()
  const timer = useRef<number>(0)
  const attempt = useRef(0)
  useEffect(() => () => {
    attempt.current++
    window.clearTimeout(timer.current)
  }, [])

  async function copy() {
    const id = ++attempt.current
    window.clearTimeout(timer.current)
    let feedback: 'copied' | 'copyFailed' = 'copied'
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      feedback = 'copyFailed'
    }
    if (id !== attempt.current) return
    setStatus(feedback)
    timer.current = window.setTimeout(() => setStatus(undefined), 1500)
  }

  const Icon = !status ? Copy : status === 'copied' ? Check : X
  const action = t('copy', { label: label.toLowerCase() })
  return <button className="copy-field" title={`${action}\n${value}`} aria-label={`${action}${caption ? '' : ' ' + value}`}
    onClick={() => void copy()}>
    {caption && <span className="copy-value">{caption}</span>}
    <span className="copy-status" role="status"><Icon />{status && t(status)}</span>
  </button>
}
