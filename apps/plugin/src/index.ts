import { getFrontend, openTab, Plugin, Setting, showMessage } from 'siyuan'
import { enableDesktopReads } from './desktopReads'
import { listenForImports } from './nativeImport'
import { migrationSetting } from './migrationSetting'
import { mountTab } from './tab'
import { UsageService } from './usage'
import { editorMenus } from './editor'
import { managedFiles, reference } from './managedFile'
import assetHubIcon from './assetHubIcon.svg?raw'

const tabType = 'asset-hub'
const pluginIcon = 'iconSyAssetHub'

export default class AssetHubPlugin extends Plugin {
  private readonly tabs = new Map<Element, ReturnType<typeof mountTab>>()
  private stopDesktopReads?: () => void
  private stopMenus?: () => void
  private readonly arrivals = new Set<AbortController>()
  private usage?: UsageService
  private stopImports?: () => void

  onload() {
    this.addIcons(assetHubIcon)
    this.stopDesktopReads = enableDesktopReads(getFrontend)
    const { tabs, displayName, app, arrivals } = this
    // SiYuan restores missing custom data as {} and compares it when reusing tabs.
    const open = () => openTab({
      app, custom: { id: this.name + tabType, icon: pluginIcon, title: displayName, data: {} },
    })
    this.stopMenus = editorMenus(this.eventBus, async request => {
      const tab = await open()
      const mounted = tab && tabs.get(tab.panelElement)
      if (!mounted || request.signal.aborted) return false
      mounted.send([request.file], request)
      return true
    }, showMessage, pluginIcon)
    this.stopImports = listenForImports(this.eventBus, () =>
      window.siyuan.config?.system.kernelVersion === '3.9.1' &&
      ['desktop', 'desktop-window', 'browser-desktop'].includes(getFrontend()), showMessage, paths => {
        if (!tabs.size) return
        const targets = paths.map(reference).filter(target => !!target)
        const request = new AbortController()
        arrivals.add(request)
        void managedFiles(targets, request.signal).then(files => {
          if (files.length && !request.signal.aborted) for (const tab of tabs.values()) tab.send(files)
        }).finally(() => arrivals.delete(request))
      })
    const usage = this.usage = new UsageService()
    this.setting = migrationSetting(usage, async () => {
      const tab = await open()
      return !!tab && tabs.has(tab.panelElement)
    }, () => this.usage === usage, Setting, showMessage)
    this.addTab({
      type: tabType,
      init() {
        tabs.get(this.element)?.unmount()
        tabs.set(this.element, mountTab(this.element, displayName, app, usage))
      },
      destroy() {
        tabs.get(this.element)?.unmount()
        tabs.delete(this.element)
        if (!tabs.size) for (const request of arrivals) request.abort()
      },
    })

    this.addCommand({
      langKey: 'cancelAssetUsage',
      langText: '取消资源引用查询或缺失、重复检查',
      callback: () => {
        if (usage.getSnapshot().status === 'running') {
          usage.cancel()
          showMessage('正在取消资源检查…')
        } else {
          showMessage('当前没有可取消的资源检查')
        }
      },
    })
    const openAssetHub = () => { void open() }
    this.addCommand({ langKey: 'openAssetHub', langText: displayName, callback: openAssetHub })
    this.addTopBar({
      id: tabType, position: 'right', icon: pluginIcon, title: displayName, callback: openAssetHub,
    })
  }

  onunload() {
    this.stopDesktopReads?.()
    this.setting?.close()
    this.stopMenus?.()
    for (const request of this.arrivals) request.abort()
    this.stopImports?.()
    this.stopImports = undefined
    this.usage?.dispose()
    this.usage = undefined
    for (const tab of this.tabs.values()) tab.unmount()
    this.tabs.clear()
  }
}
