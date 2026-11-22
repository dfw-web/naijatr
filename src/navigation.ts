export type View = 'home' | 'movies' | 'series'

export interface NavLink {
  id: string
  label: string
  view: View
  /** Homepage section to scroll to after navigating. */
  section?: string
  /** A separate section with its own page (e.g. /football), opened by path instead of view. */
  href?: string
  /** Only in the phone/tablet menu (and the footer): the desktop header has no room. */
  menuOnly?: boolean
}

export const NAV_LINKS: NavLink[] = [
  { id: 'home', label: 'Home', view: 'home' },
  { id: 'movies', label: 'Movies', view: 'movies' },
  { id: 'series', label: 'Series', view: 'series' },
  { id: 'recent', label: 'New & Recent', view: 'home', section: 'recent' },
  { id: 'football', label: 'Football', view: 'home', href: '/football' },
  { id: 'dramas', label: 'Short Dramas', view: 'home', href: '/dramas' },
  { id: 'my-list', label: 'My List', view: 'home', href: '/my-list', menuOnly: true },
]

/** Views live in the URL hash (#/movies, #/series) so Back and deep links work. */
export const viewFromHash = (hash: string): View =>
  hash === '#/movies' ? 'movies' : hash === '#/series' ? 'series' : 'home'

export const hashForView = (view: View) => (view === 'home' ? '' : `#/${view}`)
