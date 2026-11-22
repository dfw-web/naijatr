import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExploreRow } from './ExploreRow'

const fixture = (short: string) => ({ fixture: { id: Math.random(), date: new Date().toISOString(), status: { short, long: '', elapsed: null } } })

afterEach(() => vi.unstubAllGlobals())

describe('ExploreRow', () => {
  it('lists every section; a tap counts it and opens it', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
    const onExplore = vi.fn()
    render(<ExploreRow onExplore={onExplore} />)
    const tiles = within(screen.getByRole('region', { name: 'Explore' })).getAllByRole('button')
    expect(tiles.map((t) => t.querySelector('.explore__label')!.firstChild!.textContent)).toEqual([
      'Movies', 'Series', 'Short Dramas', 'Live Football', 'Anime', 'K-Drama', 'Nollywood',
    ])
    // "New" on Short Dramas and Live Football for a new visitor.
    expect(screen.getAllByText('New').map((badge) => badge.closest('button')!.className)).toEqual([
      'explore__tile explore__tile--dramas',
      'explore__tile explore__tile--football',
    ])
    await userEvent.click(screen.getByRole('button', { name: /K-Drama/ }))
    expect(onExplore).toHaveBeenCalledWith('kdrama')
  })

  it('Live Football: today’s matches, and a pulsing LIVE dot while one is on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [fixture('2H'), fixture('NS'), fixture('FT')] }))))
    render(<ExploreRow onExplore={() => {}} />)
    const tile = screen.getByRole('button', { name: /Live Football/ })
    expect(await within(tile).findByText('3 matches today')).toBeInTheDocument()
    expect(within(tile).getByLabelText('1 live now')).toHaveTextContent('LIVE')
    expect(vi.mocked(fetch).mock.calls[0][0]).toMatch(/^\/api\/football\/fixtures\?date=\d{4}-\d{2}-\d{2}$/)
  })

  it('no LIVE dot when nothing is on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [fixture('NS')] }))))
    render(<ExploreRow onExplore={() => {}} />)
    expect(await screen.findByText('1 match today')).toBeInTheDocument()
    expect(screen.queryByText('LIVE')).toBeNull()
  })
})
