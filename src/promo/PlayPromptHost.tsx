import { X } from 'lucide-react'
import { authButton } from '../ads/authGuard'
import { openSignUpFrom } from '../account/account'
import { useAdOverlay } from '../ads/adManager'
import { useHoldNotices } from '../ui/noticeQueue'
import { closePlayPrompt, continueWithoutAccount, usePlayPromptOpen } from './playPrompt'
import './PlayPrompt.css'

/** The Play popup for signed-out visitors (playPrompt.ts): an account saves their progress. */
export function PlayPromptHost() {
  const open = usePlayPromptOpen()
  useAdOverlay(open)
  useHoldNotices(open)
  if (!open) return null
  return (
    <div className="promo" role="dialog" aria-modal="true" aria-labelledby="play-prompt-title">
      <div className="promo__panel">
        <button type="button" className="promo__close" aria-label="Close" onClick={continueWithoutAccount}>
          <X aria-hidden="true" />
        </button>
        <p id="play-prompt-title" className="promo__title">
          🎬 Save your progress
        </p>
        <p className="promo__text">Sign up free to save your progress and continue on any device.</p>
        <div className="promo__actions">
          <button
            type="button"
            className="promo__primary"
            {...authButton('signup', 'play-popup')}
            onClick={() => {
              closePlayPrompt()
              openSignUpFrom('play-popup')
            }}
          >
            Sign up free
          </button>
          <button type="button" className="promo__ghost" onClick={continueWithoutAccount}>
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
