import { describe, expect, it } from 'vitest'
import { catalog, filterRanges, folderPath, groups, noFilters, resolveHint, results, retainSelection, safeSegment, type Hint } from './assets'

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
const search = (text = '', filters: string[] = []) => results(assets, text, { ...noFilters, types: new Set(filters) }, 'label', true)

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
  it('extends only ambiguous ID suffixes among thousands of repeated labels', () => {
    const files = Array.from({ length: 5000 }, (_, i) => ({
      path: 'assets/shot-20261224010101-' + String(i).padStart(4, '0') + 'xyz.png',
    }))
    files.push({ path: 'assets/shot-20261224010101-abcdefg.png' }, { path: 'assets/shot.png' }, { path: 'assets/a/shot.png' })
    const matches = results(catalog(files, []), '', noFilters, 'label', true)
    const details = new Set(matches.map(file => file.detail))
    expect(details.size).toBe(files.length)
    for (const detail of ['assets', 'assets/a', 'assets · defg', 'assets · 0001xyz']) expect(details.has(detail)).toBe(true)
  })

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

  it('keeps unknown reference counts after verified zeros in either direction', () => {
    for (const asc of [true, false]) {
      const sorted = results(assets, '', noFilters, 'references', asc, file => file.path === path ? 0 : undefined)
      expect(sorted[0].path).toBe(path)
    }
  })
})

describe('combined metadata filters', () => {
  const files = catalog([
    { path: 'assets/图 片/内部/a.png', size: 100 * 1024, updated: +new Date(2025, 11, 28) },
    { path: 'assets/图 片2/b.png', size: 1024 ** 2, updated: +new Date(2025, 11, 28) - 1 },
    { path: 'assets/c.png', size: 10 * 1024 ** 2, updated: +new Date(2026, 0, 3) },
    { path: 'assets/d.txt', size: 0 },
    { path: 'assets/图 片/e.pdf' },
  ], [])
  const find = (filter: Partial<typeof noFilters>) =>
    results(files, '', { ...noFilters, ...filter }, 'label', true).map(file => file.name)

  it('includes both local dates, up to the last millisecond of the end date', () => {
    expect(find({ from: '2025-12-28' })).toEqual(['a.png', 'c.png'])
    expect(find({ through: '2025-12-27' })).toEqual(['b.png'])
    expect(find({ from: '2025-12-27', through: '2025-12-27' })).toEqual(['b.png'])
    expect(find({ from: '2025-12-28', through: '2026-01-03' })).toEqual(['a.png', 'c.png'])
    expect(find({ unknownDate: true })).toEqual(['d.txt', 'e.pdf'])
  })

  it('uses inclusive, optional numeric bounds, zero and fractional units', () => {
    expect(find({ unknownSize: true })).toEqual(['e.pdf'])
    expect(find({ maximum: '0' })).toEqual(['d.txt'])
    expect(find({ minimum: '100', maximum: '100' })).toEqual(['a.png'])
    expect(find({ minimum: '0.5', unit: 'MB' })).toEqual(['b.png', 'c.png'])
    expect(find({ minimum: '102400', maximum: '1048576', unit: 'B' })).toEqual(['a.png', 'b.png'])
  })

  it('flags inverted and negative bounds and ignores only the invalid range', () => {
    const invalid = { ...noFilters, minimum: '2', maximum: '1', from: '2026-01-03', through: '2025-12-28' }
    expect(filterRanges(invalid).dateError).toBeTruthy()
    expect(filterRanges(invalid).sizeError).toBeTruthy()
    expect(filterRanges({ ...noFilters, minimum: '-1' }).sizeError).toBeTruthy()
    expect(find({ ...invalid, types: new Set(['.pdf']) })).toEqual(['e.pdf'])
  })

  it('accepts copied folder keys, relative paths and backslashes without partial name matches', () => {
    const key = groups(files, 'folder', '')[0].children?.find(group => group.title === '图 片')?.key
    expect(key).toBe('assets/图 片')
    expect(find({ folder: key })).toEqual(['a.png', 'e.pdf'])
    expect(find({ folder: 'assets/', recursive: false })).toEqual(['c.png', 'd.txt'])
    expect(find({ folder: '图 片', recursive: false })).toEqual(['e.pdf'])
    expect(folderPath('/data/assets/图 片/内部/')).toBe('assets/图 片/内部')
    expect(find({ folder: 'assets\\图 片\\内部\\' })).toEqual(['a.png'])
    expect(find({ folder: '图 片/', from: '2025-12-28', maximum: '100', types: new Set(['图片', '.pdf']) })).toEqual(['a.png'])
  })
})
