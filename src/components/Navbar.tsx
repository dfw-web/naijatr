import { useEffect, useRef, useState } from 'react'
import { Menu, Search, Sparkles, X } from 'lucide-react'
import { searchAd } from '../ads/adManager'
import type { NavLink } from '../navigation'
import type { MediaItem } from '../types/media'
import { isTvMode } from '../tv/tvMode'
import { InstallAppButton } from './InstallApp'
import { AccountMenu } from '../account/AccountMenu'
import { SearchSuggestions } from './SearchSuggestions'
import { SUGGESTIONS_ID, suggestionId, useSuggestions } from '../search/useSuggestions'
import { TelegramHeaderLink, TelegramMenuLink } from './Telegram'
import { GoAdFreeButton } from '../referral/Invite'
import { InviteFriendsLink } from '../referral/Program'
import { NEW_SECTIONS, showNewBadges } from '../promo/newBadge'
import { replayTour } from '../promo/welcomeStore'
import { BottomNav } from './BottomNav'
import './Navbar.css'

interface NavbarProps {
  links: NavLink[]
  /** Id of the link for the current page, or null when none applies (e.g. searching). */
  activeId: string | null
  query: string
  onQueryChange: (query: string) => void
  onNavigate: (link: NavLink) => void
  /** A title picked from the search suggestions. Without it (the football page), no suggestions. */
  onSelect?: (item: MediaItem) => void
}

export function Navbar({ links, activeId, query, onQueryChange, onNavigate, onSelect }: NavbarProps) {
  const [isScrolled, setIsScrolled] = useState(false)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  // TV: moving onto the search box mustn't pop up the on-screen keyboard, so
  // it stays read-only until OK is pressed on it.
  const tv = isTvMode()
  const [typing, setTyping] = useState(false)
  const refocusing = useRef(false)
  const headerRef = useRef<HTMLElement>(null)
  // Suggestions: shown while the search box (or a suggestion, on TV) has focus.
  const [searchUsed, setSearchUsed] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const suggestions = useSuggestions(query, searchUsed && Boolean(onSelect))
  const showSuggestions = suggesting && suggestions.length > 0
  const pick = (item: MediaItem) => {
    setSuggesting(false)
    setActiveIndex(-1)
    onSelect?.(item)
  }

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // The header is fixed, and on phones and tablets it wraps onto two rows. Pages
  // leave room for it with --header-height, its real height (taken with the menu
  // closed, so opening the menu doesn't move the page).
  useEffect(() => {
    const header = headerRef.current
    if (!header || isMenuOpen || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const measure = () => {
      const height = Math.ceil(header.getBoundingClientRect().height)
      if (height > 0) root.style.setProperty('--header-height', `${height}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [isMenuOpen])

  const navigate = (link: NavLink) => {
    setIsMenuOpen(false)
    onNavigate(link)
  }

  const badges = showNewBadges()
  const focusSearch = () => {
    setIsMenuOpen(false)
    window.scrollTo({ top: 0 })
    headerRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
  }

  return (
    <>
    <header ref={headerRef} className={`navbar ${isScrolled || isMenuOpen ? 'navbar--solid' : ''}`}>
      <div className="navbar__inner">
        <button
          type="button"
          className="navbar__menu-toggle"
          aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={isMenuOpen}
          aria-controls="primary-navigation"
          onClick={() => setIsMenuOpen((open) => !open)}
        >
          {isMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>

        <button type="button" className="navbar__logo" onClick={() => navigate(links[0])}>
          <img src="/favicon.svg" alt="" className="brand-mark" /> NAIJA TR
        </button>

        <nav
          id="primary-navigation"
          className={`navbar__links ${isMenuOpen ? 'navbar__links--open' : ''}`}
          aria-label="Primary"
        >
          {links.map((link) => (
            <button
              key={link.id}
              type="button"
              className={`navbar__link ${link.id === activeId ? 'navbar__link--active' : ''}${link.menuOnly ? ' navbar__link--menu-only' : ''}`}
              aria-current={link.id === activeId ? 'page' : undefined}
              onClick={() => navigate(link)}
            >
              {link.label}
              {badges && NEW_SECTIONS.has(link.id) && <span className="new-badge" aria-hidden="true">New</span>}
            </button>
          ))}
          <button
            type="button"
            className="navbar__link navbar__tour"
            title="Take the tour"
            onClick={() => {
              setIsMenuOpen(false)
              replayTour()
            }}
          >
            <Sparkles aria-hidden="true" /> <span className="navbar__tour-label">Take the tour</span>
          </button>
          <TelegramMenuLink />
          <InviteFriendsLink className="navbar__link navbar__link--menu-only navbar__invite" onOpen={() => setIsMenuOpen(false)} />
        </nav>

        <form
          className="navbar__search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            setSuggesting(false)
            // Results show as you type; Enter may also open the ad (src/ads/adManager.ts).
            if (query.trim()) searchAd(event.nativeEvent)
          }}
          onFocus={() => {
            setSearchUsed(true)
            setSuggesting(true)
          }}
          onBlur={(event) => {
            // Moving between the box and its suggestions (TV remote) keeps them open.
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSuggesting(false)
          }}
        >
          <Search className="navbar__search-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder={tv ? 'Search: press OK to type' : 'Search titles, genres, years'}
            aria-label="Search titles"
            aria-controls={showSuggestions ? SUGGESTIONS_ID : undefined}
            aria-activedescendant={showSuggestions && activeIndex >= 0 ? suggestionId(activeIndex) : undefined}
            autoComplete="off"
            readOnly={tv && !typing}
            onChange={(event) => {
              setSuggesting(true)
              setActiveIndex(-1)
              onQueryChange(event.target.value)
            }}
            onClick={() => tv && setTyping(true)}
            onBlur={() => !refocusing.current && setTyping(false)}
            onKeyDown={(event) => {
              // TV: the remote moves focus onto the suggestions itself (src/tv/remote.ts).
              if (showSuggestions && !tv && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault()
                const step = event.key === 'ArrowDown' ? 1 : -1
                // -1 (the box itself), 0 … n-1, then round again.
                const stops = suggestions.length + 1
                setActiveIndex((i) => ((i + 1 + step + stops) % stops) - 1)
                return
              }
              if (showSuggestions && event.key === 'Enter' && activeIndex >= 0 && activeIndex < suggestions.length) {
                event.preventDefault()
                pick(suggestions[activeIndex])
                return
              }
              if (event.key === 'Escape') {
                setSuggesting(false)
                onQueryChange('')
              }
              if (tv && event.key === 'Enter' && !typing) {
                event.preventDefault()
                setTyping(true)
                // Re-focus once editable, which brings up the TV's keyboard.
                const input = event.currentTarget
                window.setTimeout(() => {
                  refocusing.current = true
                  input.blur()
                  input.focus()
                  refocusing.current = false
                }, 0)
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="navbar__search-clear"
              aria-label="Clear search"
              onClick={() => onQueryChange('')}
            >
              <X aria-hidden="true" />
            </button>
          )}
          {showSuggestions && <SearchSuggestions items={suggestions} activeIndex={activeIndex} onPick={pick} />}
        </form>

        <GoAdFreeButton />

        <TelegramHeaderLink />

        <InstallAppButton className="navbar__install navbar__install--download" />
        <AccountMenu />
      </div>
    </header>
    {!tv && <BottomNav links={links} activeId={activeId} onNavigate={navigate} onSearch={focusSearch} badges={badges} />}
    </>
  )
}
