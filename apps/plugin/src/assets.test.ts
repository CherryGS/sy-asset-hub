import { describe, expect, it } from 'vitest'
import { catalog, groups, resolveHint, results, retainSelection, safeSegment, type Hint } from './assets'

const path = 'assets/资料 库/图片/周 报-20261224010101-abc1234.png'
const encoded = path.split('/').map(encodeURIComponent).join('/')
const second = path.replace('abc1234', 'xyz1234')
const another = 'assets/周 报.png'
const files = [path, second, another, 'assets/report.pdf'].map(path => ({ path }))
const doc: Hint = {
  path: encoded, block_id: 'block', root_id: 'root', title: '一月总结',
  box: 'notebook', hpath: '/总结/一月总结', excerpt: '正文',
}
const hints = [doc, doc, { ...doc, root_id: 'other', block_id: 'ref', title: '节日', hpath: '/计划/节日' }]
const assets = catalog(files, hints)
const search = (text = '', filters: string[] = []) => results(assets, text, new Set(filters), 'label', true)

describe('workspace paths', () => {
  it('preserves spaces, nested components and exact storage identity', () => {
    const inventory = new Set([path, another])
    expect(resolveHint(encoded, inventory)).toBe(path)
    expect(resolveHint(path, inventory)).toBe(path)
    expect(resolveHint('assets/周 报.png', inventory)).toBe(another)
    expect(resolveHint('assets/图片/周 报.png', inventory)).toBeUndefined()
    expect(resolveHint('https://example.com/' + encoded, inventory)).toBeUndefined()
    inventory.add(encoded)
    expect(resolveHint(encoded, inventory)).toBeUndefined()
  })

  it('does not interpret URL escaping as directory traversal or separators', () => {
    for (const name of ['', '..', '.', 'foo/bar', 'foo\\bar', '\0', 'D:']) expect(safeSegment(name)).toBe(false)
    expect(safeSegment(' a b ')).toBe(true)
    expect(resolveHint('assets/%2e%2e/file', new Set(['assets/../file']))).toBeUndefined()
    expect(resolveHint('assets/a%2Fb', new Set(['assets/a/b']))).toBeUndefined()
  })

  it('hides only the trailing SiYuan ID and disambiguates same-folder collisions', () => {
    const matches = search('周 报.png')
    expect(matches.map(file => file.label)).toEqual(['周 报.png', '周 报.png', '周 报.png'])
    expect(new Set(matches.map(file => file.detail)).size).toBe(3)
    expect(matches.find(file => file.path === path)?.detail).toContain('c1234')
    expect(search('abc1234')[0].detail).toBe('')
    expect(search('abc1234')[0].name).toBe(path.split('/').at(-1))
    const names = ['20261224010101-abc1234.png', '备注-2026-12-24.png', 'a-b-1234567.txt']
    expect(catalog(names.map(name => ({ path: 'assets/' + name })), []).map(file => file.label)).toEqual(names)
  })
})

describe('shared browsing results', () => {
  it('uses file and document paths, titles, literal spaces and inclusive type filters', () => {
    expect(search(' ')).toHaveLength(3)
    expect(search('资料 库')).toHaveLength(2)
    expect(search('一月总结')[0].path).toBe(path)
    expect(search('计划/')).toHaveLength(1)
    expect(search('正文')).toHaveLength(0)
    expect(search('', ['图片', '.pdf'])).toHaveLength(4)
    expect(search('周', ['.pdf'])).toHaveLength(0)
  })

  it('retains parent-only folders and shows only matching document contexts', () => {
    const [root] = groups(search(), 'folder', '')
    expect(root.count).toBe(4)
    expect(root.children?.[0].files).toEqual([])
    expect(root.children?.[0].children?.[0].files).toHaveLength(2)
    const docs = groups(search(), 'document', '')
    expect(docs.find(doc => doc.key === 'unknown')?.files).toHaveLength(3)
    expect(docs.filter(doc => doc.files.some(file => file.path === path))).toHaveLength(2)
    expect(groups(search('计划'), 'document', '计划').map(group => group.key)).toEqual(['other'])
    expect(assets[0].documents.get('root')).toHaveLength(1)
  })

  it('deduplicates selection by path and does not restore filtered files', () => {
    const repeated = groups(search(), 'document', '').flatMap(group => group.files)
    const all = retainSelection(repeated, new Set(files.map(file => file.path)))
    expect(all.size).toBe(4)
    const remaining = retainSelection(search('一月'), all)
    expect(retainSelection(search(), remaining)).toEqual(new Set([path]))
  })

  it('keeps missing index hints last instead of sorting them as zero', () => {
    for (const asc of [true, false]) {
      expect(results(assets, '', new Set(), 'documents', asc)[0].path).toBe(path)
    }
  })
})
