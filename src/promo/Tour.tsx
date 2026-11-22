import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { authButton, NO_AD_ATTR, onAuthTap } from '../ads/authGuard'
import { useAccount } from '../account/account'
import { daysText, trialDaysOf, useReferralStatus } from '../referral/status'
import { useDismiss } from '../ui/useDismiss'
import { useHoldNotices } from '../ui/noticeQueue'
import { isTvMode } from '../tv/tvMode'
import { closeTour, goFromTour, reportSiteEvent, useTourOpen, type TourTarget } from './tourStore'
import './Tour.css'

const noAd = { [NO_AD_ATTR]: '' }

/** The source a sign-up from the tour is counted under (profiles.signup_source, /admin/live). */
export const TOUR_SOURCE = 'tour'

interface Card {
  id: string
  emoji: string
  title: string
  text: string
  /** "Take me there" (none on the first and the sign-up cards). */
  target?: TourTarget
  /** The sign-up card: a "Sign up free" button instead of "Take me there". */
  signUp?: boolean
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
  gift: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <rect x="16" y="40" width="64" height="44" rx="6" fill="#1a1a22" stroke="#e50914" strokeWidth="3" />
      <rect x="12" y="30" width="72" height="14" rx="4" fill="#e50914" />
      <rect x="44" y="30" width="8" height="54" fill="#f5c518" />
      <path d="M48 30 C40 16 24 18 28 26 C31 32 42 30 48 30 Z M48 30 C56 16 72 18 68 26 C65 32 54 30 48 30 Z" fill="#f5c518" />
      <path d="M30 60 L36 54 M60 70 L66 64" stroke="#b3b3bd" strokeWidth="3" strokeLinecap="round" />
    </svg>
  ),
  heart: (
    <svg viewBox="0 0 96 96" aria-hidden="true">
      <path d="M48 80 C20 60 12 46 12 34 C12 22 22 14 32 14 C40 14 45 19 48 24 C51 19 56 14 64 14 C74 14 84 22 84 34 C84 46 76 60 48 80 Z" fill="#e50914" />
      <path d="M38 40 L45 47 L60 32" stroke="#f5f5f7" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
}

/** Signed out: first, there are ads, and signing up takes them away for a week (no button here). */
const introCard = (days: string): Card => ({
  id: 'intro',
  emoji: '👋',
  title: 'Welcome to NAIJA TR',
  text: `NAIJA TR is free, with ads. Sign up free and get ${days} ad-free (👑 Premium).`,
  art: ART.gift,
})

/** Signed out: last, sign up (with the button). */
const signUpCard = (days: string): Card => ({
  id: 'signup',
  emoji: '❤️',
  title: 'Sign up free',
  text: `${days} ad-free, plus My List and Continue Watching on all your devices.`,
  signUp: true,
  art: ART.heart,
})

/** The cards for a signed-out visitor, or (signed in) the four about the site. */
export function tourCards(signedIn: boolean, days: string): Card[] {
  if (signedIn) return TOUR_CARDS
  return [introCard(days), ...TOUR_CARDS.slice(0, 3), signUpCard(days)]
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
  // A fresh dialog (back on the first card) each time it opens.
  return useTourOpen() !== null ? <TourDialog /> : null
}

function TourDialog() {
  const open = true
  const account = useAccount()
  const status = useReferralStatus()
  // Signed out: the ads / 7 days ad-free card first and the sign-up card last.
  const signedIn = account.status === 'signedIn'
  const cards = tourCards(signedIn, daysText(trialDaysOf(status)))
  const [index, setIndex] = useState(0)
  const nextRef = useRef<HTMLButtonElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const tv = isTvMode()
  useDismiss(open, () => closeTour('skip'))
  useHoldNotices(open)

  useEffect(() => {
    if (open) nextRef.current?.focus({ preventScroll: true })
  }, [open, index])

  // Arrow keys move between cards (not on TVs, where they move the focus).
  useEffect(() => {
    if (!open || tv) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, cards.length - 1))
      if (event.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, tv, cards.length])

  // "Sign up free": the auth guard opens /signup (a full page load); counted first.
  useEffect(() => {
    if (!open) return
    return onAuthTap((button) => {
      if (button.dataset.tourEvent === 'tour-signup') reportSiteEvent('tour-signup')
    })
  }, [open])

  if (!open) return null
  const last = index >= cards.length - 1
  const card = cards[Math.min(index, cards.length - 1)]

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
          setIndex((i) => (dx < 0 ? Math.min(i + 1, cards.length - 1) : Math.max(i - 1, 0)))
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
            {cards.map((c, i) => (
              <section
                key={c.id}
                className="tour__slide"
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} of ${cards.length}: ${c.title}`}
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
                {c.signUp ? (
                  <button
                    type="button"
                    className="tour__signup"
                    tabIndex={i === index ? 0 : -1}
                    data-tour-event="tour-signup"
                    {...authButton('signup', TOUR_SOURCE)}
                  >
                    Sign up free
                  </button>
                ) : c.target ? (
                  <button type="button" className="tour__link" tabIndex={i === index ? 0 : -1} {...noAd} onClick={() => goFromTour(c.target!)}>
                    Take me there →
                  </button>
                ) : (
                  <span className="tour__link-space" aria-hidden="true" />
                )}
              </section>
            ))}
          </div>
        </div>

        <div className="tour__dots" {...noAd}>
          {cards.map((c, i) => (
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
          className={last && card.signUp ? 'tour__next tour__next--quiet' : 'tour__next'}
          {...noAd}
          onClick={() => (last ? closeTour('done') : setIndex(index + 1))}
        >
          {last ? (card.signUp ? 'Maybe later, start watching' : 'Start watching') : 'Next'}
        </button>
        <p className="tour__sr" aria-live="polite" {...noAd}>
          {card.title}
        </p>
      </div>
    </div>
  )
}
