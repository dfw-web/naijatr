import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { NO_AD_ATTR } from '../ads/authGuard'
import { useDismiss } from '../ui/useDismiss'
import { useHoldNotices } from '../ui/noticeQueue'
import { isTvMode } from '../tv/tvMode'
import { closeTour, goFromTour, useTourOpen, type TourTarget } from './tourStore'
import './Tour.css'

const noAd = { [NO_AD_ATTR]: '' }

interface Card {
  id: string
  emoji: string
  title: string
  text: string
  target: TourTarget
  art: ReactNode
}

/** Small drawings in the site's colours (dark, red, gold). */
const ART = {
  film: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <rect x="10" y="22" width="76" height="52" rx="8" fill="#1a1a22" stroke="#e50914" strokeWidth="3" />
      {[18, 32, 46, 60, 74].map((x) => (
        <g key={x}>
          <rect x={x - 3} y="27" width="6" height="5" rx="1" fill="#e50914" />
          <rect x={x - 3} y="64" width="6" height="5" rx="1" fill="#e50914" />
        </g>
      ))}
      <path d="M41 38 L60 48 L41 58 Z" fill="#f5c518" />
    </svg>
  ),
  phone: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <rect x="30" y="10" width="36" height="76" rx="8" fill="#1a1a22" stroke="#e50914" strokeWidth="3" />
      <rect x="35" y="19" width="26" height="52" rx="3" fill="#e50914" opacity="0.25" />
      <path d="M44 36 L56 45 L44 54 Z" fill="#f5c518" />
      <rect x="42" y="76" width="12" height="3" rx="1.5" fill="#b3b3bd" />
      <circle cx="74" cy="22" r="4" fill="#e50914" />
      <circle cx="80" cy="34" r="2.5" fill="#f5c518" />
    </svg>
  ),
  ball: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <circle cx="48" cy="48" r="34" fill="#f5f5f7" stroke="#e50914" strokeWidth="3" />
      <path d="M48 32 L61 41 L56 57 L40 57 L35 41 Z" fill="#101015" />
      <path d="M48 14 L48 32 M61 41 L80 36 M56 57 L67 74 M40 57 L29 74 M35 41 L16 36" stroke="#101015" strokeWidth="2.5" />
      <circle cx="80" cy="16" r="6" fill="#e50914" />
    </svg>
  ),
  heart: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <path d="M48 80 C20 60 12 46 12 34 C12 22 22 14 32 14 C40 14 45 19 48 24 C51 19 56 14 64 14 C74 14 84 22 84 34 C84 46 76 60 48 80 Z" fill="#e50914" />
      <path d="M38 40 L45 47 L60 32" stroke="#f5f5f7" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
}

export const TOUR_CARDS: Card[] = [
  {
    id: 'movies',
    emoji: '🎬',
    title: 'Movies & Series',
    text: 'Thousands of movies and series: Hollywood, Nollywood, Anime and K-Drama.',
    target: 'movies',
    art: ART.film,
  },
  {
    id: 'dramas',
    emoji: '📱',
    title: 'Short Dramas',
    text: 'Quick, binge-worthy episodes, a few minutes each.',
    target: 'dramas',
    art: ART.phone,
  },
  {
    id: 'football',
    emoji: '⚽',
    title: 'Live Football',
    text: 'Today’s matches, live scores and streams.',
    target: 'football',
    art: ART.ball,
  },
  {
    id: 'stuff',
    emoji: '❤️',
    title: 'Your stuff',
    text: 'My List and Continue Watching on all your devices. Sign up free to save them.',
    target: 'my-list',
    art: ART.heart,
  },
]

/** A swipe this far (px) moves to the next or previous card. */
const SWIPE_PX = 40

/**
 * The first-visit tour (rules: tourStore.ts). Easy to leave: Skip and ✕ on
 * every card, a tap outside, Esc and the phone's Back button all close it.
 */
export function TourHost() {
  const source = useTourOpen()
  const open = source !== null
  const [index, setIndex] = useState(0)
  const nextRef = useRef<HTMLButtonElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const tv = isTvMode()
  useDismiss(open, () => closeTour('skip'))
  useHoldNotices(open)

  useEffect(() => {
    if (open) setIndex(0)
  }, [open])
  useEffect(() => {
    if (open) nextRef.current?.focus({ preventScroll: true })
  }, [open, index])

  // Arrow keys move between cards (not on TVs, where they move the focus).
  useEffect(() => {
    if (!open || tv) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, TOUR_CARDS.length - 1))
      if (event.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, tv])

  if (!open) return null
  const last = index === TOUR_CARDS.length - 1
  const card = TOUR_CARDS[index]

  return (
    <div
      className="tour"
      role="dialog"
      aria-modal="true"
      aria-roledescription="carousel"
      aria-label="Welcome to NAIJA TR"
      {...noAd}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeTour('skip')
      }}
    >
      <div
        className="tour__card"
        {...noAd}
        onPointerDown={(event) => {
          swipe.current = { x: event.clientX, y: event.clientY }
        }}
        onPointerUp={(event) => {
          const start = swipe.current
          swipe.current = null
          if (!start) return
          const dx = event.clientX - start.x
          if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(event.clientY - start.y)) return
          setIndex((i) => (dx < 0 ? Math.min(i + 1, TOUR_CARDS.length - 1) : Math.max(i - 1, 0)))
        }}
        onPointerCancel={() => (swipe.current = null)}
      >
        <div className="tour__top" {...noAd}>
          <button type="button" className="tour__skip" {...noAd} onClick={() => closeTour('skip')}>
            Skip
          </button>
          <button type="button" className="tour__close" aria-label="Close the tour" {...noAd} onClick={() => closeTour('skip')}>
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="tour__viewport" {...noAd}>
          <div className="tour__track" style={{ transform: `translateX(-${index * 100}%)` }} {...noAd}>
            {TOUR_CARDS.map((c, i) => (
              <section
                key={c.id}
                className="tour__slide"
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${TOUR_CARDS.length}: ${c.title}`}
                aria-hidden={i !== index}
                {...noAd}
              >
                <div className="tour__art" {...noAd}>
                  {c.art}
                </div>
                <h2 className="tour__title" {...noAd}>
                  <span aria-hidden="true">{c.emoji}</span> {c.title}
                </h2>
                <p className="tour__text" {...noAd}>
                  {c.text}
                </p>
                <button type="button" className="tour__link" tabIndex={i === index ? 0 : -1} {...noAd} onClick={() => goFromTour(c.target)}>
                  Take me there →
                </button>
              </section>
            ))}
          </div>
        </div>

        <div className="tour__dots" {...noAd}>
          {TOUR_CARDS.map((c, i) => (
            <button
              key={c.id}
              type="button"
              className={i === index ? 'tour__dot tour__dot--on' : 'tour__dot'}
              aria-label={`Card ${i + 1}: ${c.title}`}
              aria-current={i === index ? 'step' : undefined}
              {...noAd}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>

        <button
          ref={nextRef}
          type="button"
          className="tour__next"
          {...noAd}
          onClick={() => (last ? closeTour('done') : setIndex(index + 1))}
        >
          {last ? 'Start watching' : 'Next'}
        </button>
        <p className="tour__sr" aria-live="polite" {...noAd}>
          {card.title}
        </p>
      </div>
    </div>
  )
}
