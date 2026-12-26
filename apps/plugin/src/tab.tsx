import type { ResourceAction } from './avif/action'
import { createRoot } from 'react-dom/client'
import type { App } from 'siyuan'
import { Browser } from './Browser'
import { tabInbox } from './editor'
import type { UsageService } from './usage'
import styles from './index.css?inline'
import { locale } from './i18n'

export function mountTab(panel: Element, title: string, app: App, usage: UsageService, convert?: ResourceAction) {
  const doc = panel.ownerDocument
  const host = doc.createElement('div')
  host.lang = locale()
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = styles
  const container = doc.createElement('div')
  shadow.append(style, container)
  panel.append(host)

  const root = createRoot(container)
  const inbox = tabInbox()
  root.render(<Browser convert={convert} title={title} app={app} usage={usage} inbox={inbox} />)

  return {
    send: inbox.send,
    unmount() {
      root.unmount()
      host.remove()
    },
  }
}
