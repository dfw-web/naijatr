import { useEffect, useState } from 'react'
import { fetchFootball } from '../football/api'
import { isLive, localDate } from '../football/format'
import type { Fixture } from '../football/types'
import { reportSiteEvent } from '../promo/tourStore'
import { NEW_SECTIONS, showNewBadges } from '../promo/newBadge'
import './ExploreRow.css'

export type ExploreId = 'movies' | 'series' | 'dramas' | 'football' | 'anime' | 'kdrama' | 'nollywood'

interface Tile {
  id: ExploreId
  label: string
  emoji: string
  note: string
}

export const EXPLORE_TILES: Tile[] = [
  { id: 'movies', label: 'Movies', emoji: '🎬', note: 'Blockbusters & gems' },
  { id: 'series', label: 'Series', emoji: '📺', note: 'Binge-worthy shows' },
  { id: 'dramas', label: 'Short Dramas', emoji: '📱', note: 'Minutes per episode' },
  { id: 'football', label: 'Live Football', emoji: '⚽', note: 'Scores & streams' },
  { id: 'anime', label: 'Anime', emoji: '🍥', note: 'From Japan' },
  { id: 'kdrama', label: 'K-Drama', emoji: '💕', note: 'Korean series' },
  { id: 'nollywood', label: 'Nollywood', emoji: '🇳🇬', note: 'Made in Nigeria' },
]

/** 🇳🇬 drawn, as Windows shows flag emoji as two letters ("NG"). */
function NigeriaFlag() {
  return (
    <svg className="explore__flag" viewBox="0 0 30 20" aria-hidden="true">
      <rect width="10" height="20" fill="#008751" />
      <rect x="10" width="10" height="20" fill="#fff" />
      <rect x="20" width="10" height="20" fill="#008751" />
    </svg>
  )
}

/** /admin/live counts taps per tile (/api/live/ad). */
export const exploreEvent = (id: ExploreId) => `explore-${id}`

const FOOTBALL_REFRESH_MS = 5 * 60_000

/** Today's matches and whether one is on now (from the cached /api/football list), null until known or on failure. */
function useFootballToday(): { today: number; live: number } | null {
  const [state, setState] = useState<{ today: number; live: number } | null>(null)
  useEffect(() => {
    let ctrl = new AbortController()
    const load = () => {
      ctrl.abort()
      ctrl = new AbortController()
      fetchFootball<Fixture[]>(`fixtures?date=${localDate()}`, ctrl.signal)
        .then(({ data }) => {
          if (!Array.isArray(data)) return
          setState({ today: data.length, live: data.filter((f) => f?.fixture?.status && isLive(f.fixture.status)).length })
        })
        .catch(() => undefined)
    }
    load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, FOOTBALL_REFRESH_MS)
    return () => {
      ctrl.abort()
      window.clearInterval(timer)
    }
  }, [])
  return state
}

/**
 * "Explore": big colourful tiles under the home page's banner, one per thing
 * NAIJA TR has (a row that scrolls sideways on phones, a grid on desktops).
 * Live Football shows today's matches and a pulsing LIVE dot while one is on.
 */
export function ExploreRow({ onExplore }: { onExplore: (id: ExploreId) => void }) {
  const football = useFootballToday()
  const badges = showNewBadges()
  return (
    <section className="explore" aria-labelledby="explore-title">
      <h2 id="explore-title" className="explore__title">
        Explore
      </h2>
      <ul className="explore__tiles">
        {EXPLORE_TILES.map((tile) => {
          const live = tile.id === 'football' && football !== null && football.live > 0
          const note =
            tile.id === 'football' && football && football.today > 0
              ? `${football.today.toLocaleString()} ${football.today === 1 ? 'match' : 'matches'} today`
              : tile.note
          return (
            <li key={tile.id}>
              <button
                type="button"
                className={`explore__tile explore__tile--${tile.id}`}
                onClick={() => {
                  reportSiteEvent(exploreEvent(tile.id))
                  onExplore(tile.id)
                }}
              >
                <span className="explore__emoji" aria-hidden="true">
                  {tile.id === 'nollywood' ? <NigeriaFlag /> : tile.emoji}
                </span>
                <span className="explore__label">
                  {tile.label}
                  {badges && NEW_SECTIONS.has(tile.id) && <span className="new-badge" aria-hidden="true">New</span>}
                </span>
                <span className="explore__note">{note}</span>
                {live && (
                  <span className="explore__live" aria-label={`${football.live} live now`}>
                    <span className="explore__live-dot" aria-hidden="true" /> LIVE
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
