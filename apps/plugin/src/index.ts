import { confirm, fetchSyncPost, getFrontend, hideMessage, openTab, Plugin, Setting, showMessage } from 'siyuan'
import { enableDesktopReads } from './desktopReads'
import { listenForImports } from './nativeImport'
import { conversionActions } from './avif/action'
import { preferences } from './avif/settings'
import { pluginSetting } from './migrationSetting'
import { mountTab } from './tab'
import { UsageService } from './usage'
import { editorMenus } from './editor'
import { managedFiles, reference } from './managedFile'
import assetHubIcon from './assetHubIcon.svg?raw'
import { setLocale } from './i18n'
import { t } from './hostMessages'

const tabType = 'asset-hub'
const pluginIcon = 'iconSyAssetHub'

export default class AssetHubPlugin extends Plugin {
  private readonly tabs = new Map<Element, ReturnType<typeof mountTab>>()
  private stopDesktopReads?: () => void
  private stopConversions?: () => void
  private stopMenus?: () => void
  private readonly arrivals = new Set<AbortController>()
  private usage?: UsageService
  private stopImports?: () => void
  private session?: symbol
  private refreshPreferences?: () => Promise<void>

  async onload() {
    const session = this.session = Symbol()
    const config = window.siyuan.config
    setLocale(config?.lang || config?.appearance?.lang)
    const mobile = ['mobile', 'browser-mobile'].includes(getFrontend())
    const supported = () => window.siyuan.config?.system?.kernelVersion === '3.9.1'
    const settings = supported() ? await preferences(this, showMessage) : undefined
    if (this.session !== session) return
    this.refreshPreferences = settings?.refresh
    if (mobile) {
      if (settings) {
        this.setting = pluginSetting(Setting, showMessage, settings)
        this.stopImports = listenForImports(this.eventBus, supported, showMessage, undefined, settings.get, true)
      }
      return
    }
    this.addIcons(assetHubIcon)
    this.stopDesktopReads = enableDesktopReads(getFrontend)
    const { tabs, app, arrivals } = this
    const displayName = t('name')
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
    this.stopImports = listenForImports(this.eventBus, supported, showMessage, paths => {
      if (!tabs.size) return
      const targets = paths.map(reference).filter(target => !!target)
      const request = new AbortController()
      arrivals.add(request)
      void managedFiles(targets, request.signal).then(files => {
        if (files.length && !request.signal.aborted) for (const tab of tabs.values()) tab.send(files)
      }).finally(() => arrivals.delete(request))
    }, settings?.get)
    const usage = this.usage = new UsageService()
    const actions = settings && conversionActions(this.eventBus, usage, settings.get, { confirm, fetchSyncPost, showMessage, hideMessage })
    this.stopConversions = actions?.stop
    this.setting = pluginSetting(Setting, showMessage, settings, { usage, open: async () => {
      const tab = await open()
      return !!tab && tabs.has(tab.panelElement)
    }, alive: () => this.usage === usage })
    this.addTab({
      type: tabType,
      init() {
        // A restored tab may retain the title from the previous host language.
        if (this.tab.title !== displayName) this.tab.updateTitle(displayName)
        tabs.get(this.element)?.unmount()
        tabs.set(this.element, mountTab(this.element, displayName, app, usage, actions?.resource))
      },
      destroy() {
        tabs.get(this.element)?.unmount()
        tabs.delete(this.element)
        if (!tabs.size) for (const request of arrivals) request.abort()
      },
    })

    this.addCommand({
      langKey: 'cancelAssetUsage',
      langText: t('cancelCheck'),
      callback: () => {
        if (usage.getSnapshot().status === 'running') {
          usage.cancel()
          showMessage(t('canceling'))
        } else {
          showMessage(t('nothingToCancel'))
        }
      },
    })
    const openAssetHub = () => { void open() }
    this.addCommand({ langKey: 'openAssetHub', langText: displayName, callback: openAssetHub })
    this.addTopBar({
      id: tabType, position: 'right', icon: pluginIcon, title: displayName, callback: openAssetHub,
    })
  }

  onDataChanged() {
    return this.refreshPreferences?.()
  }

  onunload() {
    this.session = undefined
    this.refreshPreferences = undefined
    this.stopDesktopReads?.()
    this.setting?.close()
    this.stopMenus?.()
    this.stopConversions?.()
    for (const request of this.arrivals) request.abort()
    this.stopImports?.()
    this.stopImports = undefined
    this.usage?.dispose()
    this.usage = undefined
    for (const tab of this.tabs.values()) tab.unmount()
    this.tabs.clear()
  }
}
