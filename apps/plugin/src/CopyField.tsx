import { Check, Copy, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type CopyFieldProps = {
  label: string
  value: string
  caption?: string
}

export function CopyField({ label, value, caption = value }: CopyFieldProps) {
  const [status, setStatus] = useState('')
  const timer = useRef<number>(0)
  const attempt = useRef(0)
  useEffect(() => () => {
    attempt.current++
    window.clearTimeout(timer.current)
  }, [])

  async function copy() {
    const id = ++attempt.current
    window.clearTimeout(timer.current)
    let feedback = '已复制'
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      feedback = '复制失败'
    }
    if (id !== attempt.current) return
    setStatus(feedback)
    timer.current = window.setTimeout(() => setStatus(''), 1500)
  }

  const Icon = !status ? Copy : status === '已复制' ? Check : X
  return <button className="copy-field" title={`复制${label}\n${value}`} aria-label={`复制${label}${caption ? '' : ' ' + value}`}
    onClick={() => void copy()}>
    {caption && <span className="copy-value">{caption}</span>}
    <span className="copy-status" role="status"><Icon />{status}</span>
  </button>
}
