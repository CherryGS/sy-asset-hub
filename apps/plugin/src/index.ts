import { openTab, Plugin } from 'siyuan'
import { mountTab } from './tab'

const tabType = 'asset-hub'

export default class AssetHubPlugin extends Plugin {
  private readonly tabs = new Map<Element, () => void>()

  onload() {
    const { tabs, displayName, app } = this
    this.addTab({
      type: tabType,
      init() {
        tabs.get(this.element)?.()
        tabs.set(this.element, mountTab(this.element, displayName, app))
      },
      destroy() {
        tabs.get(this.element)?.()
        tabs.delete(this.element)
      },
    })

    this.addCommand({
      langKey: 'openAssetHub',
      langText: displayName,
      callback: () => {
        void openTab({
          app: this.app,
          custom: { id: this.name + tabType, icon: 'iconFolder', title: displayName },
        })
      },
    })
  }

  onunload() {
    for (const unmount of this.tabs.values()) unmount()
    this.tabs.clear()
  }
}
