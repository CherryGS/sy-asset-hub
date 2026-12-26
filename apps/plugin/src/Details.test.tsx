import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { describe, filterRanges, noFilters, results } from './assets'
import { fileCount, filterLabel } from './browserMessages'
import { Details } from './Details'
import { setLocale } from './i18n'
import { resourceLinks } from './resourceLinks'

afterEach(() => setLocale('zh-CN'))

it('translates file metadata and copy actions while preserving the original name and path', () => {
  const file = describe({ path: 'assets/原图-{n}.png', unavailable: '未确定' })
  const render = () => renderToStaticMarkup(<Details file={file} />)
  expect(render()).toContain('复制资源路径')
  setLocale('en')
  const html = render()
  expect(html).toContain('aria-label="Copy asset path"')
  expect(html).toContain('Images')
  expect(html).toContain('Unknown')
  expect(html).toContain(file.path)
  expect(html).not.toContain('未确定')
})

it('keeps filter keys and inline image links stable across languages', () => {
  const file = describe({ path: 'assets/p.png' })
  const files = [file, describe({ path: 'assets/a.txt' })]
  const filters = { ...noFilters, types: new Set(['图片']), minimum: '-1' }
  const matches = () => results(files, '', filters, 'label', true)
  expect(matches()).toEqual([file])
  setLocale('en')
  expect(filterLabel(file.category)).toBe('Images')
  expect(filterLabel('缺失')).toBe('Missing')
  expect(filterLabel('无引用')).toBe('Unreferenced')
  expect(filterRanges(filters).sizeError).toBe('Enter a nonnegative number')
  expect(matches()).toEqual([file])
  expect(resourceLinks(matches(), new Map([[file.path, file]]), true)).toBe('![p.png](assets/p.png)')
  expect(fileCount(1)).toBe('1 file')
  expect(fileCount(0)).toBe('0 files')
})
