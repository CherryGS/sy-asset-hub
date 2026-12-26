import { messages } from './i18n'

export const t = messages({
  name: ['资源中心', 'Asset Hub'],
  cancelCheck: ['取消资源引用查询或缺失、重复检查', 'Cancel reference, missing file or duplicate check'],
  canceling: ['正在取消资源检查…', 'Canceling asset check…'],
  nothingToCancel: ['当前没有可取消的资源检查', 'No asset check is running.'],
  converting: ['正在转换为 AVIF，请在结束后重试', 'Converting to AVIF. Try again when conversion finishes.'],
  checkingDuplicates: ['正在检查重复文件，请在结束后重试', 'Checking for duplicates. Try again when the check finishes.'],
  checkingReferences: ['已有引用查询正在进行，请在结束后重试', 'Checking references. Try again when the check finishes.'],
  cannotLocate: [
    '无法定位此资源，请确认文件位于工作空间的全局资源目录',
    'Could not locate this asset. Check that it is in the workspace’s global assets folder.',
  ],
  locate: ['定位文件', 'Locate file'],
  properties: ['属性', 'Properties'],
  checkFile: ['查询此文件的引用', 'Check references to this file'],
  unconfirmed: ['未能确认资源存放位置', 'Could not confirm the asset location'],
  skipped: ['本次未自动整理，已交由思源处理', 'Automatic filing skipped. SiYuan handled this import.'],
  position: ['第{position}项', 'Item {position}'],
  importItems: ['{message}（{items}）', '{message} ({items})'],
  moreItems: ['{items}等', '{items} and more'],
})
