import { X } from 'lucide-react'
import { NO_AD_ATTR } from '../ads/authGuard'
import { NEXLOFT_EMAIL, NEXLOFT_SITE, NEXLOFT_SITE_LABEL, reportNexloft, useSpotlight } from './nexloftStore'
import './Nexloft.css'

const noAd = { [NO_AD_ATTR]: '' }
const external = { href: NEXLOFT_SITE, target: '_blank', rel: 'noopener' } as const

/** The full-width "Built by Nexloft Digital" band under the footer (every page but /admin, never over the player). */
export function NexloftBand() {
  return (
    <aside className="nexloft-band" aria-label="Built by Nexloft Digital" {...noAd}>
      <div className="nexloft-band__inner" {...noAd}>
        <p className="nexloft-band__title" {...noAd}>
          <span aria-hidden="true">🚀</span> This site was designed &amp; built by{' '}
          <a {...external} {...noAd} onClick={() => reportNexloft('nexloft-site-footer')}>
            Nexloft Digital
          </a>
        </p>
        <p className="nexloft-band__text" {...noAd}>
          We build fast, modern websites &amp; apps for businesses. Want one like NAIJA TR?
        </p>
        <a className="nexloft-band__cta" {...external} {...noAd} onClick={() => reportNexloft('nexloft-talk-footer')}>
          Let's talk →
        </a>
        <p className="nexloft-band__contact" {...noAd}>
          <a {...external} {...noAd} onClick={() => reportNexloft('nexloft-site-footer')}>
            {NEXLOFT_SITE_LABEL}
          </a>
          <span aria-hidden="true"> · </span>
          <a href={`mailto:${NEXLOFT_EMAIL}`} {...noAd} onClick={() => reportNexloft('nexloft-email')}>
            {NEXLOFT_EMAIL}
          </a>
        </p>
      </div>
    </aside>
  )
}

/** The one-time slide-up card (rules: nexloft.ts). */
export function NexloftSpotlightHost() {
  const [state, close] = useSpotlight()
  if (state !== 'shown') return null
  return (
    <aside className="nexloft-spot" aria-label="Built by Nexloft Digital" {...noAd}>
      <p className="nexloft-spot__text" {...noAd}>
        <span aria-hidden="true">💼</span> <strong>Built by Nexloft Digital.</strong> We make websites like this for businesses.
      </p>
      <a
        className="nexloft-spot__cta"
        {...external}
        {...noAd}
        onClick={() => {
          reportNexloft('nexloft-talk-spotlight')
          close()
        }}
      >
        Let's talk →
      </a>
      <button
        type="button"
        className="nexloft-spot__close"
        aria-label="Close"
        {...noAd}
        onClick={() => {
          reportNexloft('nexloft-close')
          close()
        }}
      >
        <X aria-hidden="true" {...noAd} />
      </button>
    </aside>
  )
}
