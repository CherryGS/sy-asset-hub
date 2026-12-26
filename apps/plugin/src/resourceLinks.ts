import { resolveHint, type Asset, type Group } from './assets'

// Folder children precede loose files in the tab. Keep selections in collapsed
// groups and take the first occurrence of a path across document groups.
export function orderedSelection(groups: Group[], selection: ReadonlySet<string>) {
  const files = new Map<string, Asset>()
  function visit(groups: Group[]) {
    for (const group of groups) {
      if (files.size === selection.size) return
      if (group.children) visit(group.children)
      for (const file of group.files) {
        if (selection.has(file.path) && !files.has(file.path)) files.set(file.path, file)
      }
    }
  }
  visit(groups)
  return [...files.values()]
}

export function resourceLinks(files: Asset[], inventory: ReadonlyMap<string, Asset>, inlineImages: boolean) {
  const links: string[] = []
  for (const file of files) {
    if (file.unavailable || inventory.get(file.path)?.unavailable) return
    // SiYuan parses ordinary pasted text as Markdown. Escape each path
    // component separately so punctuation cannot end a link or add a query.
    const href = file.path.split('/').map(segment => encodeURIComponent(segment)
      .replaceAll('(', '%28').replaceAll(')', '%29')).join('/')
    if (resolveHint(href, inventory) !== file.path) return
    const label = file.label.replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/[[\]\\`*_~<>$|^=&]/g, '\\$&')
    links.push((inlineImages && file.category === '图片' ? '!' : '') + '[' + label + '](' + href + ')')
  }
  // Separate paragraphs survive ordinary paste as independent editor blocks.
  return links.join('\n\n')
}
