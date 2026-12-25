import { useEffect, useMemo, useState } from 'react'
import { catalog, type Database, type FileInfo, type Hint } from './assets'
import { indexedDatabases, indexedLocations, inventory, withSizes } from './workspace'

type Listing = { files: FileInfo[]; partial: boolean; measuring?: boolean } | 'loading' | 'failed'
type Index<T> = { items: T[]; partial: boolean }

export function useWorkspace() {
  const [refresh, setRefresh] = useState(0)
  const [indexedAt, setIndexedAt] = useState(Date.now)
  const [listing, setListing] = useState<Listing>('loading')
  const [index, setIndex] = useState<Index<Hint>>()
  const [databases, setDatabases] = useState<Index<Database>>()
  function reload() {
    setListing('loading')
    setIndex(undefined)
    setDatabases(undefined)
    setIndexedAt(Date.now())
    setRefresh(n => n + 1)
  }

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    inventory(signal).then(async data => {
      if (signal.aborted) return
      setListing({ ...data, measuring: true })
      const files = await withSizes(data.files, signal)
      if (!signal.aborted) setListing({ ...data, files })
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
  }, [refresh])

  const assets = useMemo(() => catalog(
    typeof listing === 'string' ? [] : listing.files,
    index?.items ?? [], databases?.items,
  ), [listing, index, databases])
  const loading = listing === 'loading'
  const measuring = typeof listing === 'object' && !!listing.measuring
  const waiting = loading || !index || !databases || measuring
  const message = loading ? '正在读取资源…' : listing === 'failed' ? '资源目录读取失败，请刷新重试'
    : listing.partial ? '部分目录或文件未读取' : measuring ? '正在读取文件大小…' : ''
  const indexMessage = [
    !index ? '正在读取索引…' : index.partial ? '资源索引读取不完整' : '',
    !databases ? '正在读取数据库…' : databases.partial ? '数据库线索读取不完整' : '',
  ].filter(Boolean).join(' · ')
  const partial = typeof listing === 'string' || listing.partial
  return { assets, loading, waiting, partial, databases: databases?.items, indexedAt, message, indexMessage, reload, refresh }
}
