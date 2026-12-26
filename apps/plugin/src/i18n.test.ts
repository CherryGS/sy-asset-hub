import { afterEach, expect, it } from 'vitest'
import { messages, locale, setLocale } from './i18n'
import { t } from './hostMessages'
import { importNotice } from './monthlyImport'

afterEach(() => setLocale('zh-CN'))

it('selects the language at use time, including after the host reloads', () => {
  for (const lang of ['en', 'en-GB', 'de', '', undefined, null, 42]) {
    setLocale(lang)
    expect(locale()).toBe('en')
    expect(t('name')).toBe('Asset Hub')
  }
  for (const lang of ['zh', 'zh-CN', 'ZH_hans', 'zh-TW']) {
    setLocale(lang)
    expect(locale()).toBe('zh-CN')
    expect(t('name')).toBe('资源中心')
  }
})

it('substitutes named values once, in the order of each language', () => {
  const describe = messages({ result: ['{file} 共 {n} 项', '{n} results in {file}'] })
  const params = { n: 0, file: '笔记 {n} $&.md' }
  expect(describe('result', params)).toBe('笔记 {n} $&.md 共 0 项')
  setLocale('en')
  expect(describe('result', params)).toBe('0 results in 笔记 {n} $&.md')
})

it('keeps the original file positions and escapes filenames in English import notices', () => {
  setLocale('en')
  const files = [{ name: '一' }, { name: '<{items}>' }, { name: 'a b' }, { name: 'c' }, { name: 'd' }]
  const message = importNotice({ input: { files }, status: 'partial', rejected: [{ index: 0 }] }, 'assets/2026/12')
  expect(message).toBe('Could not confirm the asset location (Item 2 &lt;{items}&gt;, Item 3 a b, Item 4 c and more)')
})
