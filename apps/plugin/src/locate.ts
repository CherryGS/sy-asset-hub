import { t } from './browserMessages'
import { locateBlock, openNotebook } from './workspace'
import { readNotebooks } from './usage'

export async function prepareLocation(id: string, box: string, signal: AbortSignal, ask: () => Promise<boolean>) {
  const valid = /^\d{14}-[a-z0-9]{7}$/
  if (!valid.test(id) || !valid.test(box)) return t('invalidTarget')
  let failure = t('bookUnknown')
  try {
    const book = (await readNotebooks(signal)).get(box)
    if (signal.aborted) return
    if (!book || book.encrypted) return failure
    if (book.closed) {
      if (!await ask() || signal.aborted) return
      const current = (await readNotebooks(signal)).get(box)
      if (!current || current.encrypted) return failure
      failure = t('openFailed')
      if (current.closed) await openNotebook(box, signal)
    }
    failure = t('missingLocation')
    return await locateBlock(id, box, signal) ? true : failure
  } catch {
    return failure
  }
}
