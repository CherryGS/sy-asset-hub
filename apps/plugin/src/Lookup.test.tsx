import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CheckMenu, CheckSummary, DocumentLinks, ReferenceRows } from './Lookup'
import { setLocale } from './i18n'
import type { UsageSnapshot } from './usage'

it('localizes check scopes, progress and reference labels while preserving document names', ({ onTestFinished }) => {
  setLocale('en')
  onTestFinished(() => setLocale('zh-CN'))
  const state: UsageSnapshot = {
    status: 'idle', paths: [], issues: [], memoryOnly: false,
    latest: new Map(), previous: new Map(), notebooks: new Map(),
  }
  const menu = () => renderToStaticMarkup(<CheckMenu state={state} size={2} total={11} partial={false}
    start={() => {}} cancel={() => {}} />)
  expect(menu()).toContain('Unfiltered · 11')
  expect(menu()).not.toMatch(/\p{Script=Han}/u)
  state.status = 'running'
  state.scope = 'selected'
  state.progress = { phase: 'lookup', started: Date.now(), count: 2 }
  expect(menu()).toContain('Selected files · Checking references (files: 2)')
  const link = renderToStaticMarkup(<DocumentLinks name="我的文档" path="" open={() => {}}
    links={[{ target: 'doc', kind: '题头图' }]} />)
  expect(link).toContain('我的文档')
  expect(link).toContain('Title image')
  expect(link).not.toContain('题头图')
})

it('defers rendering canceled file paths until the reason is expanded', () => {
  const paths = Array.from({ length: 10000 }, (_, i) => 'assets/file ' + i + '.png')
  const issues = ['查询已取消']
  const state: UsageSnapshot = {
    status: 'canceled', scope: 'all', paths, time: 123, issues, memoryOnly: false,
    latest: new Map(paths.map(path => [path, {
      path, time: 123, historical: false, complete: false, issues, excluded: [], notes: [], values: [],
    }])),
    previous: new Map(), notebooks: new Map(),
  }
  const html = renderToStaticMarkup(<CheckSummary state={state} close={() => {}} />)
  expect(html).toContain('查询已取消（10000）')
  expect(html).toContain('10000 个未查全')
  expect(html).not.toContain('assets/file')
})

it('renders only the first 50 references and offers more only when needed', () => {
  for (const count of [50, 51, 10000]) {
    const items = Array.from({ length: count }, (_, i) => i)
    const rendered: number[] = []
    const html = renderToStaticMarkup(<ReferenceRows items={items}>{item => {
      rendered.push(item)
      return <span key={item}>{item}</span>
    }}</ReferenceRows>)
    expect(rendered).toEqual(items.slice(0, 50))
    if (count === 50) expect(html).not.toContain('显示更多')
    else expect(html).toContain('显示更多（剩余 ' + (count - 50) + ' 个）')
  }
})
