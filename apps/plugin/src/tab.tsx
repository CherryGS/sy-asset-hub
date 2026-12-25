import { createRoot } from 'react-dom/client'
import styles from './index.css?inline'

export function mountTab(panel: Element, title: string) {
  const doc = panel.ownerDocument
  const host = doc.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = styles
  const container = doc.createElement('div')
  shadow.append(style, container)
  panel.append(host)

  const root = createRoot(container)
  root.render(<main aria-label={title} className="min-h-full bg-background text-foreground" />)

  return () => {
    root.unmount()
    host.remove()
  }
}
