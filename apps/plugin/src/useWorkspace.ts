import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { catalog, type Database, type FileInfo, type Hint } from './assets'
import { indexedDatabases, indexedLocations, inventory } from './workspace'
import { sizeQueue } from './sizes'
import { dailyFolder } from './dailyImport'

type Listing = { files: FileInfo[]; partial: boolean; reading?: boolean } | 'loading' | 'failed'
type Index<T> = { items: T[]; partial: boolean }

export function useWorkspace() {
  const [sizes, setSizes] = useState(() => sizeQueue())
  const [indexedAt, setIndexedAt] = useState(Date.now)
  const [listing, setListing] = useState<Listing>('loading')
  const [index, setIndex] = useState<Index<Hint>>()
  const [databases, setDatabases] = useState<Index<Database>>()
  useLayoutEffect(() => () => sizes.dispose(), [sizes])
  function reload() {
    setListing('loading')
    setIndex(undefined)
    setDatabases(undefined)
    setIndexedAt(Date.now())
    setSizes(sizeQueue())
  }

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    let seen = 0
    function update(data: Exclude<Listing, string>) {
      if (signal.aborted) return
      sizes.append(data.files.slice(seen))
      seen = data.files.length
      setListing(data)
    }
    inventory(signal, files => update({ files, partial: true, reading: true }), dailyFolder(new Date())).then(data => {
      update(data)
    }).catch(() => {
      if (!signal.aborted) setListing('failed')
    })
    indexedLocations(signal).then(rows => {
      if (!signal.aborted) setIndex(rows)
    }).catch(() => {
      if (!signal.aborted) setIndex({ items: [], partial: true })
    })
    indexedDatabases(signal).then(rows => {
      if (!signal.aborted) setDatabases(rows)
    }).catch(() => {
      if (!signal.aborted) setDatabases({ items: [], partial: true })
    })
    return () => request.abort()
  }, [sizes])

  const base = useMemo(() => catalog(
    typeof listing === 'string' ? [] : listing.files,
    index?.items ?? [], databases?.items,
  ), [listing, index, databases])
  const measured = useSyncExternalStore(sizes.subscribe, sizes.progress)
  const loading = listing === 'loading' || (typeof listing === 'object' && !!listing.reading)
  const complete = !loading && measured === base.length
  // Only commit metadata to membership, sort order and grouping once.
  const assets = useMemo(() => complete ? base.map(sizes.merge) : base, [base, complete, sizes])
  const waiting = loading || !index || !databases
  const message = loading ? '正在读取资源…' : listing === 'failed' ? '资源目录读取失败，请刷新重试'
    : listing.partial ? '部分目录或文件未读取' : ''
  const indexMessage = [
    !index ? '正在读取索引…' : index.partial ? '资源索引读取不完整' : '',
    !databases ? '正在读取数据库…' : databases.partial ? '数据库线索读取不完整' : '',
  ].filter(Boolean).join(' · ')
  const partial = typeof listing === 'string' || listing.partial
  return { assets, sizes, measured, complete, loading, waiting, partial, databases: databases?.items, indexedAt, message, indexMessage, reload }
}
