import { t } from './browserMessages'
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { UsageService } from './usage'
import type { Inbox, Reveal } from './editor'
import { catalog, type Database, type FileInfo, type Hint } from './assets'
import { beginRead, indexedDatabases, indexedLocations, inventory, readOrder } from './workspace'
import { sizeQueue } from './sizes'
import { monthlyFolder } from './monthlyImport'

type Listing = { files: FileInfo[]; partial: boolean; reading?: boolean } | 'loading' | 'failed'
type Index<T> = { items: T[]; partial: boolean }

// Inventory snapshots are cumulative. A targeted read can precede, overlap,
// or follow any snapshot, including a failed root read.
export function workspaceFiles() {
  const files = new Map<string, FileInfo>()
  let seen = 0
  return {
    merge(batch: FileInfo[], snapshot = false) {
      const incoming = snapshot ? batch.slice(seen) : batch
      if (snapshot) seen = batch.length
      for (const file of incoming) {
        const current = files.get(file.path)
        if (!current || readOrder(file) > readOrder(current)) files.set(file.path, file)
      }
      return [...files.values()]
    },
  }
}

export function useWorkspace(inbox: Inbox, usage: UsageService) {
  const [reveal, setReveal] = useState<Reveal>()
  const [sizes, setSizes] = useState(() => sizeQueue())
  const [settled, setSettled] = useState(false)
  const [indexedAt, setIndexedAt] = useState(Date.now)
  const [listing, setListing] = useState<Listing>('loading')
  const [index, setIndex] = useState<Index<Hint>>()
  const [databases, setDatabases] = useState<Index<Database>>()
  useLayoutEffect(() => () => sizes.dispose(), [sizes])
  function reload() {
    setReveal(undefined)
    setSettled(false)
    setListing('loading')
    setIndex(undefined)
    setDatabases(undefined)
    setIndexedAt(Date.now())
    setSizes(sizeQueue())
  }

  useLayoutEffect(() => {
    const request = new AbortController()
    const { signal } = request
    const files = workspaceFiles()
    const since = beginRead()
    let snapshot: Exclude<Listing, string> = { files: [], partial: true, reading: true }
    function update(data: Exclude<Listing, string>) {
      if (signal.aborted) return
      usage.noteFiles(data.files)
      const merged = files.merge(data.files, true)
      sizes.append(merged.filter((file, index) => file !== snapshot.files[index]))
      snapshot = { ...data, files: merged }
      setListing(snapshot)
    }
    function arrive(incoming: FileInfo[]) {
      const merged = files.merge(incoming)
      if (merged.length !== snapshot.files.length || merged.some((file, i) => file !== snapshot.files[i])) {
        sizes.append(merged.filter((file, index) => file !== snapshot.files[index]))
        snapshot = { ...snapshot, files: merged }
        setListing(snapshot)
      }
    }
    // A comparison started before this refresh may finish after its files disappeared.
    const unsubscribe = usage.onRecovery(batch => arrive(batch.filter(file => readOrder(file) >= since)))
    const disconnect = inbox.connect((incoming, target) => {
      usage.noteFiles(incoming)
      arrive(incoming)
      if (target && !target.signal.aborted) setReveal(target)
    })
    inventory(signal, files => update({ files, partial: true, reading: true }), monthlyFolder(new Date())).then(data => {
      update(data)
    }).catch(() => {
      if (signal.aborted) return
      snapshot = { ...snapshot, reading: false }
      setListing(snapshot.files.length ? snapshot : 'failed')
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
    return () => {
      unsubscribe()
      disconnect()
      request.abort()
    }
  }, [sizes, inbox, usage])

  const base = useMemo(() => catalog(
    typeof listing === 'string' ? [] : listing.files,
    index?.items ?? [], databases?.items,
  ), [listing, index, databases])
  const measured = useSyncExternalStore(sizes.subscribe, sizes.progress)
  const loading = listing === 'loading' || (typeof listing === 'object' && !!listing.reading)
  const complete = !loading && measured === base.length
  if (complete && !settled) setSettled(true)
  // After the first scan retain existing measurements while new files queue.
  // Otherwise a single arrival could temporarily undo an entire size filter.
  const assets = useMemo(() => complete || settled ? base.map(sizes.merge) : base, [base, complete, settled, sizes])
  const waiting = loading || !index || !databases
  const message = loading ? t('readingAssets') : listing === 'failed' ? t('assetsFailed')
    : listing.partial ? t('partialAssets') : ''
  const indexMessage = [
    !index ? t('readingIndex') : index.partial ? t('partialIndex') : '',
    !databases ? t('readingDatabases') : databases.partial ? t('partialDatabases') : '',
  ].filter(Boolean).join(' · ')
  const partial = typeof listing === 'string' || listing.partial
  return { assets, hints: index?.items, sizes, measured, complete, settled, loading, waiting, partial, databases: databases?.items, indexedAt, message, indexMessage, reload, reveal, setReveal }
}
