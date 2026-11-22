/** True when TMDB credentials are configured server-side. Defined in vite.config.ts. */
declare const __TMDB_ENABLED__: boolean


/** Which NextStream player URL templates are configured server-side. Defined in vite.config.ts. */
declare const __PLAYBACK_ENABLED__: { movie: boolean; tv: boolean }

/** Which NextStream download URL templates are configured server-side. Defined in vite.config.ts. */
declare const __DOWNLOAD_ENABLED__: { movie: boolean; tv: boolean }

/** The second Monetag Multitag is on (MULTITAG_2_ENABLED isn't "false"). Defined in vite.config.ts. */
declare const __MULTITAG_2_ENABLED__: boolean

/** Our own subtitles are on (SUBTITLES_ENABLED=true; always on in tests). Defined in vite.config.ts. */
declare const __SUBTITLES_ENABLED__: boolean
