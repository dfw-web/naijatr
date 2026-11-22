/**
 * Our own subtitles (src/subtitles: the CC button under the video, the text over
 * it, sync/version/speed and "Subtitles out of sync?"). Follows SUBTITLES_ENABLED
 * at build time (vite.config.ts), the same switch /api/subtitles uses. Off: none
 * of it shows and nothing is fetched; the player's own subtitles and CC menu
 * (inside its iframe) are untouched. Tests always have it on.
 */
export const SUBTITLES_ON: boolean = __SUBTITLES_ENABLED__
