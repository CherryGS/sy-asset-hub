import { t } from './browserMessages'

export type FileStatus = '缺失' | '未确定'
export type FileInfo = {
  unavailable?: FileStatus
  observed?: number
  path: string
  updated?: number
  statUpdated?: number
  size?: number
  local?: boolean
}

export type BlockLocation = {
  root_id: string
  block_id: string
  box: string
  title: string
  hpath: string
}

export type Hint = BlockLocation & { path: string; excerpt: string; blockType?: string }
export type Database = {
  id: string
  name: string
  embeddings: BlockLocation[]
  values: { id: string; field: string; paths: string[] }[]
}
type Location = Hint | (BlockLocation & { database: string })

const categories = {
  图片: 'jpg jpeg png gif webp bmp ico svg avif tif tiff heic'.split(' '),
  视频: 'mp4 mov avi webm mkv m4v flv'.split(' '),
  音频: 'mp3 ogg m4a flac wav aac opus'.split(' '),
  文档: 'pdf doc docx xls xlsx ppt pptx odt epub csv'.split(' '),
  压缩包: 'zip rar 7z gz tar bz2 xz'.split(' '),
  代码与文本: 'txt md json html xml yml yaml js ts py css java c cpp log'.split(' '),
}

const categoryNames = Object.keys(categories) as (keyof typeof categories)[]

export function safeSegment(name: string) {
  return !!name && name !== '.' && name !== '..' && !/[\\/\0:]/.test(name)
}

export function resolveHint(path: string, inventory: Pick<ReadonlySet<string>, 'has'>) {
  if (!path?.startsWith('assets/') || !path.split('/').every(safeSegment)) return
  const literal = inventory.has(path)
  if (!path.includes('%')) return literal ? path : undefined
  try {
    const parts = path.split('/').map(decodeURIComponent)
    if (!parts.every(safeSegment)) return
    const decoded = parts.join('/')
    if (inventory.has(decoded)) return literal ? undefined : decoded
  } catch {
    // A literal percent sign may be part of a stored filename.
  }
  return literal ? path : undefined
}

export function describe(file: FileInfo) {
  const split = file.path.lastIndexOf('/')
  const folder = file.path.slice(0, split)
  const name = file.path.slice(split + 1)
  const dot = name.lastIndexOf('.')
  const suffix = dot > 0 ? name.slice(dot) : ''
  const ext = suffix.slice(1).toLowerCase()
  const stem = name.slice(0, name.length - suffix.length)
  const match = /^(.+)-(\d{14}-[a-z0-9]{7})$/.exec(stem)
  const label = match?.[1].trim() ? match[1] + suffix : name
  const category: keyof typeof categories | '其他' = categoryNames.find(key => categories[key].includes(ext)) ?? '其他'
  const documents = new Map<string, Location[]>()
  const databases: Database[] = []
  return { ...file, folder, name, ext, label, category, documents, databases, id: match?.[2] ?? '', detail: '' }
}

export type Asset = ReturnType<typeof describe>

function addLocation(file: Asset, hint: Location) {
  const locations = file.documents.get(hint.root_id) ?? []
  if (!locations.some(item => item.block_id === hint.block_id && ('database' in item) === ('database' in hint))) {
    locations.push(hint)
    file.documents.set(hint.root_id, locations)
  }
}

export function catalog(files: FileInfo[], hints: Hint[], databases: Database[] = []) {
  const byPath = new Map(files.map(file => [file.path, describe(file)]))
  const paths = new Set(byPath.keys())
  for (const hint of hints) {
    const path = resolveHint(hint.path, paths)
    if (!path || !hint.root_id || !hint.block_id) continue
    addLocation(byPath.get(path)!, hint)
  }
  for (const database of databases) {
    // One cell may list the same file in multiple spellings. Embeddings are navigation targets only.
    const matches = new Map<Asset, Map<string, Database['values'][number]>>()
    for (const value of database.values) {
      for (const raw of value.paths) {
        const path = resolveHint(raw, paths)
        if (!path) continue
        const file = byPath.get(path)!
        const values = matches.get(file) ?? new Map()
        values.set(value.id, value)
        matches.set(file, values)
      }
    }
    for (const [file, values] of matches) {
      file.databases.push({ ...database, values: [...values.values()] })
      for (const block of database.embeddings) addLocation(file, { ...block, database: database.name })
    }
  }
  return [...byPath.values()]
}

export type SortKey = 'label' | 'ext' | 'updated' | 'size' | 'references'
export type Mode = 'flat' | 'folder' | 'document' | 'duplicates'
const collator = new Intl.Collator('zh-CN', { numeric: true })

function matchesDoc(hint: BlockLocation, query: string) {
  return [hint.title, hint.hpath].some(value => value?.toLowerCase().includes(query))
}

export const units = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 }
export type Filters = {
  availability?: FileStatus | '存在'
  types: ReadonlySet<string>
  folder: string
  recursive: boolean
  minimum: string
  maximum: string
  unit: keyof typeof units
  from: string
  through: string
  unknownSize: boolean
  unknownDate: boolean
}

export const noFilters: Filters = {
  types: new Set(), folder: '', recursive: true,
  minimum: '', maximum: '', unit: 'KB', from: '', through: '', unknownSize: false, unknownDate: false,
}

export function folderPath(input: string) {
  if (!input) return ''
  const path = input.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '')
    .replace(/^data\/(?=assets(?:\/|$))/, '')
  if (!path) return 'assets'
  return path === 'assets' || path.startsWith('assets/') ? path : 'assets/' + path
}

function localMidnight(date: string, following = false) {
  const value = new Date(date + 'T00:00:00')
  if (following) value.setDate(value.getDate() + 1)
  return value.getTime()
}

export function filterRanges(filters: Filters) {
  const { minimum, maximum, unit, from, through } = filters
  const min = minimum ? Number(minimum) * units[unit] : 0
  const max = maximum ? Number(maximum) * units[unit] : Infinity
  const start = from ? localMidnight(from) : -Infinity
  const end = through ? localMidnight(through, true) : Infinity
  const sizeError = min < 0 || max < 0 || (minimum && !Number.isFinite(min)) || (maximum && !Number.isFinite(max))
    ? t('nonnegative') : min > max ? t('sizeRange') : ''
  const dateError = start >= end ? t('dateRange') : ''
  return { min, max, start, end, sizeError, dateError }
}

export function results(assets: Asset[], search: string, filters: Filters, key: SortKey, ascending: boolean,
  count: (file: Asset) => number | undefined = () => undefined) {
  const query = search.toLowerCase()
  const { types, recursive, minimum, maximum, from, through, unknownSize, unknownDate } = filters
  const folder = folderPath(filters.folder)
  const { min, max, start, end, sizeError, dateError } = filterRanges(filters)
  const matches = assets.filter(file => {
    if (filters.availability && (file.unavailable ?? '存在') !== filters.availability) return false
    if (types.size && !types.has(file.category) && !types.has('.' + file.ext)) return false
    if (folder && file.folder !== folder && !(recursive && file.folder.startsWith(folder + '/'))) return false
    if (unknownSize && file.size != null) return false
    if ((minimum || maximum) && !sizeError && (file.size == null || file.size < min || file.size > max)) return false
    if (unknownDate && file.updated != null) return false
    if ((from || through) && !dateError && (file.updated == null || file.updated < start || file.updated >= end)) return false
    return file.path.toLowerCase().includes(query) || file.label.toLowerCase().includes(query)
      || [...file.documents.values()].some(([doc]) => matchesDoc(doc, query))
  })
  return distinguish(matches).sort((left, right) => {
    const a = key === 'references' ? count(left) : left[key]
    const b = key === 'references' ? count(right) : right[key]
    if (a == null || b == null) return Number(a == null) - Number(b == null)
    const diff = typeof a === 'number' ? a - Number(b) : collator.compare(a, String(b))
    return (ascending ? diff : -diff) || collator.compare(left.path, right.path)
  })
}

export function distinguish(matches: Asset[]) {
  const labels = new Set<string>()
  const repeated = new Set<string>()
  const siblings = new Map<string, Asset[]>()
  for (const file of matches) {
    if (labels.has(file.label)) repeated.add(file.label)
    labels.add(file.label)
    const key = file.folder + '/' + file.label
    const names = siblings.get(key) ?? []
    names.push(file)
    siblings.set(key, names)
  }
  const suffixes = new Map<Asset, string>()
  for (const names of siblings.values()) {
    if (names.length < 2) continue
    // Only ambiguous suffixes need another character. SiYuan IDs have fixed length.
    let pending = names.filter(file => file.id)
    for (let n = 4; pending.length; n++) {
      const seen = new Set<string>()
      const shared = new Set<string>()
      for (const file of pending) {
        const suffix = file.id.slice(-n)
        if (seen.has(suffix)) shared.add(suffix)
        seen.add(suffix)
      }
      pending = pending.filter(file => {
        const suffix = file.id.slice(-n)
        if (n < file.id.length && shared.has(suffix)) return true
        suffixes.set(file, suffix)
        return false
      })
    }
  }
  return matches.map(file => {
    if (!repeated.has(file.label)) return file
    const suffix = suffixes.get(file)
    return { ...file, detail: file.folder + (suffix ? ' · ' + suffix : '') }
  })
}

export type Group = { key: string; title: string; files: Asset[]; children?: Group[]; count?: number }
function folders(files: Asset[]) {
  const tree = new Map<string, Group>()
  for (const file of files) {
    let parent: Group | undefined
    for (const segment of file.folder.split('/')) {
      const key: string = parent ? parent.key + '/' + segment : segment
      let group = tree.get(key)
      if (!group) {
        group = { key, title: segment, files: [], children: [], count: 0 }
        tree.set(key, group)
        parent?.children?.push(group)
      }
      group.count!++
      parent = group
    }
    parent!.files.push(file)
  }
  for (const folder of tree.values()) folder.children!.sort((a, b) => collator.compare(a.title, b.title))
  return files.length ? [tree.get('assets')!] : []
}

export function groups(files: Asset[], mode: Exclude<Mode, 'duplicates'>, search: string): Group[] {
  if (mode === 'flat') return [{ key: '', title: '', files }]
  if (mode === 'folder') return folders(files)
  const grouped = new Map<string, Group>()
  function add(key: string, title: string, file: Asset) {
    const group = grouped.get(key) ?? { key, title, files: [] }
    group.files.push(file)
    grouped.set(key, group)
  }
  const query = search.toLowerCase()
  for (const file of files) {
    // Keep the original sort position across locales. The browser renders this key in the host language.
    if (!file.documents.size) add('unknown', '无已知关联文档', file)
    else {
      const fileMatch = file.path.toLowerCase().includes(query) || file.label.toLowerCase().includes(query)
      for (const [id, [doc]] of file.documents) {
        if (fileMatch || matchesDoc(doc, query)) add(id, doc.hpath || doc.title || id, file)
      }
    }
  }
  return [...grouped.values()].sort((a, b) => collator.compare(a.title, b.title))
}

export function retainSelection(files: Asset[], selected: Set<string>) {
  return new Set(files.filter(file => selected.has(file.path)).map(file => file.path))
}
