import { useEffect, useState } from 'react'
import { MediaRow } from '../components/MediaRow'
import { useCatalogProvider } from '../data/provider'
import { useNearScreen } from '../taste/usePersonalHome'
import type { MediaItem } from '../types/media'
import { useSeasonal } from './seasonal'

/*
 * The home page's "🎄 Christmas Movies & Specials" row, while the Christmas
 * theme is on (src/seasonal/). Small, and in the main bundle on purpose: it's
 * made of the main bundle's own MediaRow, and importing that from the theme's
 * lazy chunk would split the main bundle in two. Nothing is fetched unless the
 * theme is on.
 */

/** TMDB's "christmas" keyword. */
export const CHRISTMAS_KEYWORD = '207317'
const FAMILY_GENRE = '10751'
const HORROR_GENRE = '27'
const ROW_SIZE = 24

/** Family films first, then the other popular Christmas films, then Christmas series and specials; each once. */
export function christmasMix(family: MediaItem[], films: MediaItem[], series: MediaItem[]): MediaItem[] {
  const seen = new Set<string>()
  const out: MediaItem[] = []
  for (const item of [...family.slice(0, 12), ...films.slice(0, 12), ...series.slice(0, 6)]) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out.slice(0, ROW_SIZE)
}

/** TMDB's christmas keyword, by popularity, family-friendly first. */
function ChristmasRow({ onSelect }: { onSelect: (item: MediaItem) => void }) {
  const provider = useCatalogProvider()
  const [items, setItems] = useState<MediaItem[] | null>(null)

  useEffect(() => {
    if (!provider.listTmdb) return
    const list = provider.listTmdb.bind(provider)
    const controller = new AbortController()
    const base = { with_keywords: CHRISTMAS_KEYWORD, sort_by: 'popularity.desc', include_adult: 'false' }
    const safely = (promise: Promise<MediaItem[]>) => promise.catch(() => [] as MediaItem[])
    void Promise.all([
      safely(list('/discover/movie', { ...base, with_genres: FAMILY_GENRE }, 'movie', controller.signal)),
      safely(list('/discover/movie', { ...base, without_genres: HORROR_GENRE, 'vote_count.gte': '50' }, 'movie', controller.signal)),
      safely(list('/discover/tv', { ...base, without_genres: HORROR_GENRE }, 'series', controller.signal)),
    ]).then(([family, films, series]) => {
      if (!controller.signal.aborted) setItems(christmasMix(family, films, series))
    })
    return () => controller.abort()
  }, [provider])

  // Sent here by the banner's countdown from another page (/#christmas): to the row once it's in.
  useEffect(() => {
    if (!items?.length || window.location.hash !== '#christmas') return
    document.getElementById('christmas')?.scrollIntoView({ block: 'start' })
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }, [items])

  // The sample catalogue (no TMDB), or nothing came back: no row.
  if (!provider.listTmdb || (items && items.length === 0)) return null
  return (
    <MediaRow
      id="christmas"
      title="🎄 Christmas Movies & Specials"
      subtitle="Festive favourites for the whole family"
      items={items ?? []}
      isLoading={items === null}
      onSelect={onSelect}
    />
  )
}

export function ChristmasRowSlot({ onSelect }: { onSelect: (item: MediaItem) => void }) {
  const { active } = useSeasonal()
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)
  const near = useNearScreen(active ? sentinel : null)
  // The banner's countdown asked for the row (/#christmas): loaded straight away.
  const [asked] = useState(() => window.location.hash === '#christmas')
  if (!active) return null
  return near || asked ? <ChristmasRow onSelect={onSelect} /> : <div ref={setSentinel} data-xmas-row="" aria-hidden="true" />
}
