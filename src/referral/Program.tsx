import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Gift, X } from 'lucide-react'
import { useAccount } from '../account/account'
import { goHome, goToPage } from '../account/pages'
import { NO_AD_ATTR } from '../ads/authGuard'
import { holdAdsThisTap, isPlaybackOpen, useAdOverlay } from '../ads/adManager'
import { isTvMode } from '../tv/tvMode'
import { useHoldNotices } from '../ui/noticeQueue'
import { useDismiss } from '../ui/useDismiss'
import { joinedText, lagosDate, shareText } from './copy'
import { closeReferralPopup, rememberNever, reportReferralPopup, useReferralPopupOpen } from './popupStore'
import {
  daysText,
  neverShowReferralPopup,
  referralJoinsSeen,
  referralRewardSeen,
  refreshReferralStatus,
  trialDaysOf,
  useReferralProgram,
  useReferralStatus,
  type ReferralProgram,
} from './status'
import './program.css'

/**
 * The referral program on the site (rules: server/referral/program.ts):
 * the daily "Ads are back" popup, /invite, the "🎉 … joined" toast, the
 * "👑 You unlocked…" popup and the "Invite friends" links. All of it only for
 * accounts that may use it (status.referral.eligible), and gone for good once
 * they've had the reward.
 */

const noAd = { [NO_AD_ATTR]: '' }

/** /invite with a full page load: it starts with no ad script. */
const openInvitePage = () => {
  holdAdsThisTap()
  goToPage('invite')
}

function ProgressBar({ program }: { program: ReferralProgram }) {
  return (
    <div className="ref-progress" {...noAd}>
      <p className="ref-progress__text" {...noAd}>
        {joinedText(program.counted, program.goal)}
      </p>
      <div className="ref-progress__bar" role="progressbar" aria-valuemin={0} aria-valuemax={program.goal} aria-valuenow={program.counted} {...noAd}>
        <span style={{ width: `${(Math.min(program.counted, program.goal) / program.goal) * 100}%` }} />
      </div>
    </div>
  )
}

// ---- The daily popup ----

/**
 * "😩 Ads are back…", once a day for eligible accounts (when: popupStore.ts).
 * ✕ closes it for today; "Never show this again" for good, on the account.
 */
export function ReferralPopupHost() {
  const open = useReferralPopupOpen()
  const status = useReferralStatus()
  const program = useReferralProgram()
  const learn = useRef<HTMLButtonElement>(null)
  const close = (event: 'referral-popup-close' | 'referral-popup-learn' | 'referral-popup-never') => {
    holdAdsThisTap()
    reportReferralPopup(event)
    closeReferralPopup()
  }
  useAdOverlay(open)
  useHoldNotices(open)
  useDismiss(open, () => close('referral-popup-close'))
  useEffect(() => {
    if (open) learn.current?.focus({ preventScroll: true })
  }, [open])
  // A video started after all: it goes (it's had its showing today).
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => {
      if (isPlaybackOpen()) closeReferralPopup()
    }, 500)
    return () => window.clearInterval(timer)
  }, [open])

  if (!open || !program) return null
  return (
    <div
      className="ref-popup"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ref-popup-title"
      aria-describedby="ref-popup-text"
      {...noAd}
      onClick={(event) => {
        if (event.target === event.currentTarget) close('referral-popup-close')
      }}
    >
      <div className="ref-popup__card" {...noAd}>
        <button type="button" className="ref-popup__close" aria-label="Close" {...noAd} onClick={() => close('referral-popup-close')}>
          <X aria-hidden="true" {...noAd} />
        </button>
        <h2 id="ref-popup-title" className="ref-popup__title" {...noAd}>
          😩 Ads are back…
        </h2>
        <p id="ref-popup-text" className="ref-popup__text" {...noAd}>
          Want to get rid of them? Invite {program.goal} friends to NAIJA TR and get {daysText(program.premiumDays)} of 👑 Premium (ad-free) FREE.
        </p>
        {program.counted > 0 && <ProgressBar program={program} />}
        <div className="ref-popup__actions" {...noAd}>
          <button
            ref={learn}
            type="button"
            className="ref-popup__primary"
            {...noAd}
            onClick={() => {
              close('referral-popup-learn')
              openInvitePage()
            }}
          >
            Learn more
          </button>
          <button
            type="button"
            className="ref-popup__never"
            {...noAd}
            onClick={() => {
              if (status?.userId) rememberNever(status.userId)
              close('referral-popup-never')
              void neverShowReferralPopup()
            }}
          >
            Never show this again
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- The toast and the reward popup ----

const TOAST_MS = 6000
const onInvitePage = () => /^\/invite(\/|$)/.test(window.location.pathname)

/**
 * "🎉 j*** joined with your link! 3 of 5" on the next visit after a friend
 * joins; and at 5, "👑 You unlocked 7 days of Premium!" once (not on /invite,
 * which says "You did it!" itself).
 */
export function ReferralNoticeHost() {
  const program = useReferralProgram()
  const popupOpen = useReferralPopupOpen()
  const [toast, setToast] = useState<{ name: string; counted: number; goal: number } | null>(null)
  const rewardDue = Boolean(program?.rewardDue) && !onInvitePage() && !isTvMode()
  const join = !rewardDue && program?.eligible && program.newJoins.length > 0 ? program.newJoins[program.newJoins.length - 1] : null

  useEffect(() => {
    if (!join || !program || popupOpen || onInvitePage()) return
    setToast({ name: join.name.split('@')[0], counted: program.counted, goal: program.goal })
    void referralJoinsSeen(program.counted)
  }, [join, program, popupOpen])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toast])

  useHoldNotices(Boolean(toast))
  useAdOverlay(rewardDue && !popupOpen)

  if (rewardDue && !popupOpen && program) {
    const done = () => {
      holdAdsThisTap()
      void referralRewardSeen()
    }
    return (
      <div className="ref-popup" role="dialog" aria-modal="true" aria-labelledby="ref-reward-title" {...noAd}>
        <div className="ref-popup__card" {...noAd}>
          <h2 id="ref-reward-title" className="ref-popup__title" {...noAd}>
            👑 You unlocked {daysText(program.premiumDays)} of Premium!
          </h2>
          <p className="ref-popup__text" {...noAd}>
            {program.goal} friends joined NAIJA TR with your link. Thank you! ❤️ No ads, Server 2 and the crown
            {program.premiumUntil ? ` until ${lagosDate(program.premiumUntil)}` : ''}, on every device you sign in on.
          </p>
          <div className="ref-popup__actions" {...noAd}>
            <button type="button" className="ref-popup__primary" {...noAd} onClick={done}>
              Enjoy 🍿
            </button>
          </div>
        </div>
      </div>
    )
  }
  if (!toast) return null
  return (
    <div className="ref-toast" role="status" {...noAd}>
      <p className="ref-toast__text" {...noAd}>
        🎉 {toast.name} joined with your link! {toast.counted} of {toast.goal}
      </p>
      <button type="button" className="ref-toast__close" aria-label="Close" {...noAd} onClick={() => setToast(null)}>
        <X aria-hidden="true" />
      </button>
    </div>
  )
}

// ---- "Invite friends" links ----

/** The account page's and the menu's "🎁 Invite friends" (eligible accounts only). */
export function InviteFriendsLink({ className, onOpen }: { className: string; onOpen?: () => void }) {
  const program = useReferralProgram()
  if (!program?.eligible || isTvMode()) return null
  return (
    <a
      href="/invite"
      className={className}
      onClick={(event) => {
        event.preventDefault()
        onOpen?.()
        openInvitePage()
      }}
    >
      <Gift aria-hidden="true" /> Invite friends
    </a>
  )
}

// ---- /invite ----

function useCopy(): [string | null, (key: string, text: string) => Promise<void>] {
  const [copied, setCopied] = useState<string | null>(null)
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(key)
      window.setTimeout(() => setCopied(null), 2000)
    } catch {
      window.prompt('Copy:', text)
    }
  }
  return [copied, copy]
}

/**
 * /invite: the personal link, sharing, progress and the rules. Eligible
 * accounts only (anyone else goes to the home page); always a full page load,
 * with no ad script (src/account/pages.ts NO_AD_SCRIPT_PAGES).
 */
export function ReferralPage() {
  const { status: account } = useAccount()
  const status = useReferralStatus()
  const program = useReferralProgram()
  const [copied, copy] = useCopy()
  // "You did it!" stays on this page once shown (it's marked seen on the server meanwhile).
  const [celebrating, setCelebrating] = useState(false)
  useEffect(() => {
    if (account === 'signedIn') void refreshReferralStatus()
  }, [account])

  const known = account === 'signedOut' || account === 'disabled' || (account === 'signedIn' && status !== null)
  const rewardDue = Boolean(program?.rewardDue)
  const allowed = Boolean(program?.eligible) || rewardDue || celebrating
  useEffect(() => {
    if (rewardDue && !celebrating) {
      setCelebrating(true)
      void referralRewardSeen({ keepPage: true })
    }
  }, [rewardDue, celebrating])
  useEffect(() => {
    if (known && !allowed) goHome()
  }, [known, allowed])

  if (!known || !allowed || !program) {
    return (
      <section className="account-page ref-page" aria-labelledby="ref-title" data-quiet-ads="" {...noAd}>
        <h1 id="ref-title" className="account-page__title">
          🎁 Invite friends
        </h1>
        <p className="account-page__lead" role="status">
          Loading…
        </p>
      </section>
    )
  }

  if (celebrating || program.completed) {
    return (
      <section className="account-page ref-page" aria-labelledby="ref-title" data-quiet-ads="" {...noAd}>
        <h1 id="ref-title" className="account-page__title ref-page__done">
          🎉 You did it! Enjoy {daysText(program.premiumDays)} of 👑 Premium
        </h1>
        <p className="account-page__lead">
          {program.goal} friends joined NAIJA TR with your link. No ads, Server 2 and the crown
          {program.premiumUntil ? ` until ${lagosDate(program.premiumUntil)}` : ''}. Thank you! ❤️
        </p>
        <button type="button" className="account-page__primary" onClick={() => goHome()}>
          Start watching 🍿
        </button>
      </section>
    )
  }

  const link = program.link ?? ''
  const text = shareText(link, trialDaysOf(status))
  const shares = [
    { name: 'WhatsApp', href: `https://wa.me/?text=${encodeURIComponent(text)}`, className: 'ref-share--whatsapp' },
    {
      name: 'Telegram',
      href: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text.replace(` ${link}`, ''))}`,
      className: 'ref-share--telegram',
    },
    { name: 'X', href: `https://x.com/intent/post?text=${encodeURIComponent(text)}`, className: 'ref-share--x' },
  ]
  const more = async () => {
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: text.replace(` ${link}`, ''), url: link })
        return
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') return
      }
    }
    await copy('message', text)
  }
  const circles = Array.from({ length: program.goal }, (_, i) => i < program.counted)

  return (
    <section className="account-page ref-page" aria-labelledby="ref-title" data-quiet-ads="" {...noAd}>
      <h1 id="ref-title" className="account-page__title">
        Invite {program.goal} friends, get {daysText(program.premiumDays)} of 👑 Premium free
      </h1>

      <div className="account-card">
        <h2 className="account-card__title">Your link</h2>
        <input className="ref-page__link" readOnly value={link} aria-label="Your invite link" onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className="ref-page__copy" onClick={() => void copy('link', link)}>
          {copied === 'link' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied === 'link' ? 'Copied!' : 'Copy link'}
        </button>
        <div className="ref-share" role="group" aria-label="Share your link">
          {shares.map((share) => (
            <a key={share.name} className={`ref-share__button ${share.className}`} href={share.href} target="_blank" rel="noopener noreferrer">
              {share.name}
            </a>
          ))}
          <button type="button" className="ref-share__button ref-share--more" onClick={() => void more()}>
            {copied === 'message' ? 'Copied!' : 'More'}
          </button>
        </div>
        <p className="ref-page__message-label">Your message:</p>
        <p className="ref-page__message">{text}</p>
      </div>

      <div className="account-card">
        <h2 className="account-card__title">{joinedText(program.counted, program.goal)}</h2>
        <ol className="ref-circles" aria-hidden="true">
          {circles.map((filled, i) => (
            <li key={i} className={filled ? 'ref-circles__circle ref-circles__circle--on' : 'ref-circles__circle'}>
              {filled ? '✓' : i + 1}
            </li>
          ))}
        </ol>
        {program.joined.length > 0 ? (
          <ul className="ref-joined" aria-label="Friends who joined">
            {program.joined.map((friend) => (
              <li key={`${friend.name}-${friend.at}`}>✅ {friend.name}</li>
            ))}
          </ul>
        ) : (
          <p className="account-card__muted">No friends yet. Share your link to get started!</p>
        )}
      </div>

      <div className="account-card">
        <h2 className="account-card__title">How it works</h2>
        <ol className="ref-rules">
          <li>Share your link.</li>
          <li>Your friend signs up and confirms their email.</li>
          <li>
            When {program.goal} friends join, you get {daysText(program.premiumDays)} of Premium.
          </li>
        </ol>
        <p className="account-card__muted">One-time reward per account.</p>
      </div>
    </section>
  )
}
