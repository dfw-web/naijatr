import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { MediaItem } from '../types/media'
import { PlayerPanel } from './PlayerPanel'

// SUBTITLES_ENABLED=false (the live setting for now): our subtitles are off.
vi.mock('../config/subtitles', () => ({ SUBTITLES_ON: false }))

const movie: MediaItem = {
  id: 'tmdb-movie-550',
  tmdbId: 550,
  title: 'Fight Club',
  type: 'movie',
  year: 1999,
  releaseDate: '1999-10-15',
  genres: [],
  score: 8.4,
  voteCount: 1000,
  popularity: 1,
  description: '',
  poster: null,
  backdrop: null,
}

describe('PlayerPanel with our subtitles off', () => {
  it('shows no CC button, overlay or tips of ours, and fetches no subtitles', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ available: true })))
    vi.stubGlobal('fetch', fetchImpl)
    try {
      render(<PlayerPanel item={movie} availability={{ movie: true, tv: true }} fetchImpl={fetchImpl as unknown as typeof fetch} />)
      await userEvent.click(screen.getByRole('button', { name: 'Play' }))
      const frame = await screen.findByTitle('Fight Club player')
      // The player reports its time: with ours on, that's when CC shows.
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { source: 'embedmaster_player', event: 'time', info: 12 },
            source: (frame as HTMLIFrameElement).contentWindow,
          }),
        )
      })
      expect(screen.queryByRole('button', { name: /CC/ })).not.toBeInTheDocument()
      expect(screen.queryByText(/out of sync/i)).not.toBeInTheDocument()
      // Only the player's own CC is pointed to.
      expect(screen.getByText('Subtitles: tap the CC button in the player to choose a language.')).toBeInTheDocument()
      expect(fetchImpl.mock.calls.some(([url]) => String(url).startsWith('/api/subtitles'))).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
