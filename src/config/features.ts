/**
 * Switches for features that are off for now but kept in the code.
 *
 * PUBLIC_PREMIUM: the 👑 crown and the "👑 Premium" label on the account.
 * Off: Premium is never shown anywhere public. Premium accounts (given by hand
 * on /admin/live, or AD_FREE_EMAILS) still play on Server 2 automatically.
 *
 * REFERRAL_PROGRAM: invite links (/r/CODE) are claimed and counted. Off: an
 * old link just opens the home page; nothing is sent to the server.
 *
 * Also off elsewhere: ads (VITE_ADS_ENABLED, src/config/ads.ts) and the
 * welcome trial for new sign-ups (TRIAL_ENABLED on the server, server/trial.ts).
 */
export const PUBLIC_PREMIUM = false
export const REFERRAL_PROGRAM = false
