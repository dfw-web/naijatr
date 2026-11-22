import { useEffect } from 'react'
import { Clapperboard, Heart, House, Search, Trophy } from 'lucide-react'
import type { NavLink } from '../navigation'
import './BottomNav.css'

interface BottomNavProps {
  links: NavLink[]
  activeId: string | null
  onNavigate: (link: NavLink) => void
  onSearch: () => void
  badges: boolean
}

const ITEMS = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'football', label: 'Football', icon: Trophy },
  { id: 'dramas', label: 'Short Dramas', icon: Clapperboard },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'my-list', label: 'My List', icon: Heart },
] as const

/**
 * Phones: a bar fixed to the bottom of the screen with the main sections
 * (Home, Football, Short Dramas, Search, My List). Hidden on wider screens
 * (BottomNav.css) and on TVs. While it's on the page, html.has-bottom-nav
 * gives everything fixed to the bottom (notices, the feedback button) room
 * above it through --bottom-nav-h.
 */
export function BottomNav({ links, activeId, onNavigate, onSearch, badges }: BottomNavProps) {
  useEffect(() => {
    const root = document.documentElement
    root.classList.add('has-bottom-nav')
    return () => root.classList.remove('has-bottom-nav')
  }, [])

  const pathActive = (id: string) => {
    if (id === 'my-list') return activeId === 'my-list' || window.location.pathname.replace(/\/$/, '') === '/my-list'
    if (id === 'home') return activeId === 'home'
    return activeId === id
  }

  return (
    <nav className="bottom-nav" aria-label="Sections">
      {ITEMS.map(({ id, label, icon: Icon }) => {
        const active = pathActive(id)
        return (
          <button
            key={id}
            type="button"
            className={active ? 'bottom-nav__item bottom-nav__item--on' : 'bottom-nav__item'}
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              if (id === 'search') return onSearch()
              const link = links.find((l) => l.id === id)
              if (link) onNavigate(link)
            }}
          >
            <span className="bottom-nav__icon">
              <Icon aria-hidden="true" />
              {badges && (id === 'football' || id === 'dramas') && <span className="bottom-nav__new" aria-hidden="true">New</span>}
            </span>
            <span className="bottom-nav__label">{label}</span>
          </button>
        )
      })}
    </nav>
  )
}
