import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { NAV_LINKS } from '../navigation'
import { Navbar } from './Navbar'

const renderNavbar = (onNavigate = vi.fn()) =>
  render(<Navbar links={NAV_LINKS} activeId="home" query="" onQueryChange={() => {}} onNavigate={onNavigate} />)

describe('Navbar: menu and bottom bar', () => {
  it('lists every section in the menu, My List and "Take the tour" included, with NEW on Football and Short Dramas', () => {
    renderNavbar()
    const menu = screen.getByRole('navigation', { name: 'Primary' })
    for (const name of ['Home', 'Movies', 'Series', 'New & Recent', 'Football', 'Short Dramas', 'My List', 'Take the tour']) {
      expect(within(menu).getByRole('button', { name })).toBeInTheDocument()
    }
    const badged = within(menu).getAllByText('New').map((b) => b.closest('button')!.textContent)
    expect(badged).toEqual(['FootballNew', 'Short DramasNew'])
  })

  it('the bottom bar: Home, Football, Short Dramas, Search, My List; Search goes to the search box', async () => {
    const onNavigate = vi.fn()
    renderNavbar(onNavigate)
    expect(document.documentElement).toHaveClass('has-bottom-nav')
    const bar = screen.getByRole('navigation', { name: 'Sections' })
    expect(within(bar).getAllByRole('button').map((b) => b.querySelector('.bottom-nav__label')!.textContent)).toEqual([
      'Home', 'Football', 'Short Dramas', 'Search', 'My List',
    ])
    expect(within(bar).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(within(bar).getByRole('button', { name: 'Search' }))
    expect(screen.getByRole('searchbox', { name: 'Search titles' })).toHaveFocus()
    await userEvent.click(within(bar).getByRole('button', { name: 'Football' }))
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ id: 'football', href: '/football' }))
    await userEvent.click(within(bar).getByRole('button', { name: 'My List' }))
    expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'my-list', href: '/my-list' }))
  })
})
