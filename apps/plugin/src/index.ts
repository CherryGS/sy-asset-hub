import { getFrontend, openTab, Plugin, showMessage } from 'siyuan'
import { listenForImports } from './nativeImport'
import { mountTab } from './tab'
import { UsageService } from './usage'

const tabType = 'asset-hub'

export default class AssetHubPlugin extends Plugin {
  private readonly tabs = new Map<Element, () => void>()
  private usage?: UsageService
  private stopImports?: () => void

  onload() {
    this.stopImports = listenForImports(this.eventBus, () =>
      window.siyuan.config?.system.kernelVersion === '3.9.1' &&
      ['desktop', 'desktop-window', 'browser-desktop'].includes(getFrontend()), showMessage)
    const { tabs, displayName, app } = this
    const usage = this.usage = new UsageService()
    this.addTab({
      type: tabType,
      init() {
        tabs.get(this.element)?.()
        tabs.set(this.element, mountTab(this.element, displayName, app, usage))
      },
      destroy() {
        tabs.get(this.element)?.()
        tabs.delete(this.element)
      },
    })

    this.addCommand({
      langKey: 'cancelAssetUsage',
      langText: '取消资源引用查询',
      callback: () => {
        if (usage.getSnapshot().status === 'running') {
          usage.cancel()
          showMessage('正在取消资源引用查询…')
        } else {
          showMessage('当前没有可取消的资源引用查询')
        }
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
    this.stopImports?.()
    this.stopImports = undefined
    this.usage?.dispose()
    this.usage = undefined
    for (const unmount of this.tabs.values()) unmount()
    this.tabs.clear()
  }
}
