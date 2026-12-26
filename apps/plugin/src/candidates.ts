import { reference } from './reference'
import { requestPath } from './usageEvidence'

export function candidates() {
  const paths = new Set<string>()
  let invalid = 0
  function add(raw: unknown) {
    if (typeof raw !== 'string' || !/^\/?assets\//.test(raw)) return
    const target = reference(raw.replace(/^\//, ''))
    if (!target || target.box || !requestPath(target.decoded)) invalid++
    else paths.add(target.decoded)
  }

  function document(root: NodeData) {
    if (root.Type !== 'NodeDocument') throw new Error()
    const pending = [root]
    while (pending.length) {
      const node = pending.pop()!
      if (typeof node.Type !== 'string' || (node.Children != null && !Array.isArray(node.Children))) throw new Error()
      for (const child of node.Children ?? []) pending.push(child)
      for (const [key, value] of Object.entries(node.Properties ?? {})) {
        if (typeof value !== 'string') continue
        if (key === 'title-img') {
          for (const match of value.replaceAll('&quot;', '"').replaceAll('&#39;', "'")
            .matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) add(match[1] ?? match[2] ?? match[3].trim())
        } else if (key === 'data-assets' || key.startsWith('custom-data-assets')) {
          add(value)
          if (value.includes(',')) for (const part of value.split(',')) add(part.trim())
        }
      }
      if (node.Type === 'NodeLinkDest') add(node.Data)
      if (node.Type === 'NodeTextMark') add(node.TextMarkAHref)
      const annotation = node.Type === 'NodeFileAnnotationRefID' ? node.Data : node.TextMarkFileAnnotationRefID
      if (annotation) add(annotation.slice(0, annotation.lastIndexOf('/')))
      if (/^Node(HTMLBlock|InlineHTML|IFrame|Audio|Video|Widget)$/.test(node.Type)) {
        for (const m of (node.Data ?? '').matchAll(/\b(?:src|href|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
          add(m[1] ?? m[2])
        }
      }
    }
  }

  function database(data: { id: string; keyValues: { values?: Cell[] }[] }, id: string) {
    if (data.id !== id || !Array.isArray(data.keyValues)) throw new Error()
    for (const column of data.keyValues) {
      for (const value of column.values ?? []) {
        for (const item of value.mAsset ?? []) add(item.content)
        add(value.url?.content)
        for (const field of [value.text, value.block]) {
          const rich = field?.rich
          if (!rich) continue
          if (rich.format === 'kramdown') {
            for (const m of rich.content.matchAll(/\]\(\s*<?(\/?assets\/[^)>\n]+)>?\)/g)) add(m[1])
          } else if (rich.format === 'inline-ast') {
            const nodes = JSON.parse(rich.content)
            document({ Type: 'NodeDocument', Children: Array.isArray(nodes) ? nodes : [nodes] })
          } else invalid++
        }
      }
    }
  }
  return { paths, add, document, database, get invalid() { return invalid } }
}

type NodeData = {
  Type: string; Data?: string; Properties?: Record<string, string>; Children?: NodeData[]
  TextMarkAHref?: string; TextMarkFileAnnotationRefID?: string
}
type Rich = { rich?: { format: string; content: string } }
type Cell = { mAsset?: { content: string }[]; url?: { content: string }; text?: Rich; block?: Rich }
