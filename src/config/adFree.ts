/**
 * Premium (called ad-free in the code and the database): the durations the
 * admin can give at /admin/live (Give Premium). Nothing is sold on the site
 * any more; prices are kept only for the old grant log.
 */

export interface AdFreePlan {
  id: string
  /** "1 Month" */
  label: string
  /** Days added to the account's ad-free time. */
  days: number
  /** Price in naira. */
  price: number
  /** Shown after the price, e.g. "🔥 (save ₦1,000)". */
  extra?: string
}

export const AD_FREE_PLANS: AdFreePlan[] = [
  { id: '1m', label: '1 Month', days: 30, price: 2000 },
  { id: '3m', label: '3 Months', days: 90, price: 5000, extra: '🔥 (save ₦1,000)' },
]

/** "₦2,000" */
export const naira = (amount: number) => `₦${amount.toLocaleString('en-NG')}`
