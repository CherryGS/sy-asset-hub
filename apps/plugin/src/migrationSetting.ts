import type { Setting as HostSetting } from 'siyuan'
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

export function migrationSetting(usage: UsageService, open: () => Promise<boolean>, alive: () => boolean,
  Setting: typeof HostSetting, showMessage: (message: string) => void) {
  const recursive = document.createElement('input')
  recursive.type = 'checkbox'
  recursive.className = 'b3-switch'
  recursive.setAttribute('aria-label', '包含子文件夹')
  const preview = document.createElement('button')
  preview.type = 'button'
  preview.className = 'b3-button'
  preview.style.maxWidth = '100px'
  preview.textContent = '迁移全部'
  const history = document.createElement('button')
  history.type = 'button'
  history.className = 'b3-button b3-button--outline'
  history.textContent = '迁移历史'
  const setting = new Setting({ width: '520px', height: 'auto', destroyCallback: () => { recursive.checked = false } })
  setting.addItem({
    title: '按月迁移旧附件', description: '按文件名末尾的思源 ID 归档到 <code>assets/年/月/</code>，保留文件名。',
  })
  setting.addItem({
    title: '包含子文件夹', description: '默认只查根目录。开启后也查手动分类和按日归档的目录。',
    actionElement: recursive,
  })
  setting.addItem({
    title: '批量迁移', description: '不受列表筛选影响。预览后再确认迁移。',
    actionElement: preview,
  })
  setting.addItem({
    title: '迁移记录', description: '查看本地备份和执行报告。', actionElement: history,
  })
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
      if (checking(state) || state.migration) showMessage('请先完成当前资源检查或关闭已有迁移窗口')
      else if (records) void usage.migrationHistory()
      else void usage.previewMigration(scope)
    } catch {
      if (alive()) showMessage('无法打开资源管理页签，请稍后重试')
    } finally {
      history.disabled = preview.disabled = false
    }
  }
  return setting
}
