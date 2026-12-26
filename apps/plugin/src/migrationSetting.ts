import { t } from './migrationDialogMessages'
import type { Setting as HostSetting } from 'siyuan'
import type { Preferences } from './avif/settings'
import type { NightPreferences } from './nightSettings'
import type { UploadPreferences } from './uploadSettings'
import { settingsPanel } from './settingsPanel'
import { checking } from './observations'
import type { UsageService } from './usage'

// Opening our settings from Installed plugins can leave SiYuan's settings modal
// covering the tab. Only close the parent showing this plugin's settings action.
function closeMarketplaceParent() {
  const selector = '#configBazaarDownloaded [data-package-type="plugins"][data-name="sy-asset-hub"] [data-type="setting"]'
  const parent = window.siyuan.dialogs.find(({ element }) => {
    const action = element.querySelector(selector)
    return action?.closest('[data-key="dialog-setting"]') && action.getClientRects().length > 0
  })
  parent?.destroy()
}

export function pluginSetting(Setting: typeof HostSetting, showMessage: (message: string) => void,
  settings?: Preferences, desktop?: { usage: UsageService; uploads?: UploadPreferences; open: () => Promise<boolean>; alive: () => boolean },
  night?: NightPreferences) {
  let panel: ReturnType<typeof settingsPanel> | undefined
  const setting = new Setting({
    width: settings ? 'min(930px, 94vw)' : '520px', height: settings ? 'min(720px, 92vh)' : 'auto',
    destroyCallback: () => {
      panel?.unsubscribe()
      panel = undefined
      if (desktop) recursive.checked = false
    },
  })
  if (settings) setting.addItem({
    title: '', direction: 'row',
    createActionElement() {
      panel?.unsubscribe()
      panel = settingsPanel(settings, desktop?.uploads ? { recursive, preview, history, uploads: desktop.uploads } : undefined, night)
      return panel.root
    },
  })
  if (!desktop) return setting
  const { usage, open, alive } = desktop
  const recursive = document.createElement('input')
  recursive.type = 'checkbox'
  recursive.className = 'b3-switch'
  recursive.setAttribute('aria-label', t('include'))
  const preview = document.createElement('button')
  preview.type = 'button'
  preview.className = 'b3-button'
  preview.style.maxWidth = 'min(120px, 36vw)'
  preview.textContent = t('all')
  const history = document.createElement('button')
  history.type = 'button'
  history.className = 'b3-button b3-button--outline'
  history.style.maxWidth = 'min(158px, 36vw)'
  history.textContent = t('history')
  if (!settings) {
    // The host breaks English words mid-letter in setting descriptions.
    const description = (key: 'settingsDescription' | 'includeDescription' | 'bulkDescription' | 'recordsDescription') =>
      '<span style="word-break:normal">' + t(key) + '</span>'
    setting.addItem({
      title: t('settings'), description: description('settingsDescription'),
    })
    setting.addItem({
      title: t('include'), description: description('includeDescription'),
      actionElement: recursive,
    })
    setting.addItem({
      title: t('bulk'), description: description('bulkDescription'),
      actionElement: preview,
    })
    setting.addItem({
      title: t('records'), description: description('recordsDescription'), actionElement: history,
    })
  }
  preview.onclick = () => launch(false)
  history.onclick = () => launch(true)
  async function launch(records: boolean) {
    if (!alive() || preview.disabled) return
    const scope = recursive.checked ? 'recursive' : 'root'
    history.disabled = preview.disabled = true
    try {
      if (!await open()) throw new Error()
      if (!alive()) return
      setting.close()
      closeMarketplaceParent()
      const state = usage.getSnapshot()
      if (checking(state) || state.migration || state.converting) showMessage(t('busy'))
      else if (records) void usage.migrationHistory()
      else void usage.previewMigration(scope)
    } catch {
      if (alive()) showMessage(t('tabError'))
    } finally {
      history.disabled = preview.disabled = false
    }
  }
  return setting
}
