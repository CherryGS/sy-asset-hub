import { createRoot } from 'react-dom/client'
import type { App } from 'siyuan'
import { Browser } from './Browser'
import type { UsageService } from './usage'
import styles from './index.css?inline'

export function mountTab(panel: Element, title: string, app: App, usage: UsageService) {
  const doc = panel.ownerDocument
  const host = doc.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = styles
  const container = doc.createElement('div')
  shadow.append(style, container)
  panel.append(host)

  const root = createRoot(container)
  root.render(<Browser title={title} app={app} usage={usage} />)

  return () => {
    root.unmount()
    host.remove()
  }
}
