import { locateBlock, openNotebook } from './workspace'
import { readNotebooks } from './usage'

export const missingLocation = '未能定位引用位置，文档可能已变更或仍在加载。'

export async function prepareLocation(id: string, box: string, signal: AbortSignal, ask: () => Promise<boolean>) {
  const valid = /^\d{14}-[a-z0-9]{7}$/
  if (!valid.test(id) || !valid.test(box)) return '缺少可定位的笔记本或块，请重新查询。'
  let failure = '无法确认笔记本状态，请稍后重试。'
  try {
    const book = (await readNotebooks(signal)).get(box)
    if (signal.aborted) return
    if (!book || book.encrypted) return failure
    if (book.closed) {
      if (!await ask() || signal.aborted) return
      const current = (await readNotebooks(signal)).get(box)
      if (!current || current.encrypted) return failure
      failure = '打开笔记本失败，请在思源中检查笔记本状态。'
      if (current.closed) await openNotebook(box, signal)
    }
    failure = missingLocation
    return await locateBlock(id, box, signal) ? true : failure
  } catch {
    return failure
  }
}
