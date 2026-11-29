/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import {
  isDownloadConfigured,
  isPlaybackConfigured,
  readNextStreamConfig,
  type NextStreamConfig,
} from './server/nextstream.ts'
import { handleDownload, handlePlay, readTmdbCredentials, splitApiUrl } from './server/handlers.ts'
import { createMovieboxDownloads, readMovieboxConfig, type MovieboxConfig } from './server/moviebox.ts'
import { readRedisEnv } from './server/redis.ts'
import { createIndexStore, handleSearchIndex } from './server/searchIndex.ts'
import {
  createWorkerDownloads,
  readJsonBody,
  readWorkerDownloadConfig,
  type WorkerDownloadConfig,
} from './server/workerDownloads.ts'
import { footballApi } from './server/football/vite.ts'
import { dramasApi } from './server/dramas/vite.ts'
import { handleSubtitles, readSubtitlesEnv } from './server/subtitles/handlers.ts'
import { TELEGRAM_CHANNEL_URL } from './src/config/telegram.ts'
import { parseSeasonalMode, SEASON } from './src/config/seasonal.ts'

/**
 * The auth pages' Content-Security-Policy (vercel.json), sent by the dev and
 * preview servers too, so the browser tests (e2e/) check the real header.
 */
function authPageHeaders(): Plugin {
  const config = JSON.parse(readFileSync(resolve('vercel.json'), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[]
  }
  const csp = config.headers.find((h) => h.source === '/auth/:path*')?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? ''
  const AUTH = /^\/(login|signup|account)\/?$|^\/auth\//
  const addCsp = (middlewares: { use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void }) =>
    middlewares.use((req, res, next) => {
      const path = (req.url ?? '').split('?')[0]
      if (csp && AUTH.test(path)) res.setHeader('Content-Security-Policy', csp)
      next()
    })
  return {
    name: 'auth-page-headers',
    configureServer: (server) => void addCsp(server.middlewares),
    configurePreviewServer: (server) => void addCsp(server.middlewares),
  }
}

/**
 * /go/telegram (go/telegram/index.html, its own page): fills in the channel
 * link, and serves the page at /go/telegram in dev and preview like Vercel does.
 * Same for the private /admin/live, /admin/feedback and /admin/referrals pages
 * (/admin/ad-free opens /admin/live, which has the "Give ad-free" section).
 */
function telegramPage(): Plugin {
  const rewrite = (req: IncomingMessage, _res: ServerResponse, next: () => void) => {
    if (req.url && /^\/go\/telegram\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/go\/telegram\/?/, '/go/telegram/index.html')
    if (req.url && /^\/admin\/live\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/admin\/live\/?/, '/admin/live/index.html')
    if (req.url && /^\/admin\/feedback\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/admin\/feedback\/?/, '/admin/feedback/index.html')
    if (req.url && /^\/admin\/referrals\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/admin\/referrals\/?/, '/admin/referrals/index.html')
    if (req.url && /^\/admin\/streams-test\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/admin\/streams-test\/?/, '/admin/streams-test/index.html')
    if (req.url && /^\/admin\/ad-free\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/admin\/ad-free\/?/, '/admin/live/index.html')
    next()
  }
  return {
    name: 'telegram-page',
    transformIndexHtml: (html) => html.replaceAll('%TELEGRAM_CHANNEL_URL%', TELEGRAM_CHANNEL_URL),
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  }
}

/**
 * The Christmas theme's dates and SEASONAL_THEME (src/config/seasonal.ts) for
 * index.html's splash, which decides on its Santa hat and snow before any of the
 * app's code has loaded.
 */
function seasonalSplash(mode: string): Plugin {
  const season = JSON.stringify({ mode, start: SEASON.start, end: SEASON.end })
  return { name: 'seasonal-splash', transformIndexHtml: (html) => html.replace('"%NT_SEASON%"', season) }
}

/**
 * Stamps every build into dist/sw.js (its BUILD and cache name), so each deploy
 * is a changed service worker: the installed app picks it up, drops the old
 * caches and offers "New update available, tap to refresh" (src/pwa.ts).
 */
/**
 * The splash (index.html) paints at once on slow networks: the app's built
 * stylesheet loads without blocking the first paint (preloaded, then switched
 * on), and src/ui/splash.ts waits for it (data-app-css) before showing the app.
 */
function nonBlockingAppCss(): Plugin {
  return {
    name: 'non-blocking-app-css',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) =>
        ctx.path !== '/index.html'
          ? html
          : html.replace(
              /<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+\.css)">/g,
              `<link rel="preload" as="style" crossorigin href="$1">
    <link rel="stylesheet" crossorigin href="$1" media="print" onload="this.media='all'" data-app-css>
    <noscript><link rel="stylesheet" crossorigin href="$1"></noscript>`,
            ),
    },
  }
}

function swBuildId(): Plugin {
  // The commit (on Vercel) plus the time, so a redeploy of the same commit is still new.
  const buildId = `${process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local'}-${Date.now().toString(36)}`
  let outDir = 'dist'
  return {
    name: 'sw-build-id',
    apply: 'build',
    configResolved: (config) => void (outDir = resolve(config.root, config.build.outDir)),
    closeBundle: () => {
      const file = resolve(outDir, 'sw.js')
      writeFileSync(file, readFileSync(file, 'utf8').replace('__BUILD_ID__', buildId))
    },
  }
}

/**
 * Serves /api/play/... and /api/download/... in dev and preview. The handlers
 * live in server/handlers.ts and are shared with the Vercel functions in api/.
 */
function nextStreamPlayback(config: NextStreamConfig, movieboxConfig: MovieboxConfig, workerConfig: WorkerDownloadConfig): Plugin {
  // Connect strips the mount path, so req.url is e.g. /movie/123?check=1.
  const middleware = (req: IncomingMessage, res: ServerResponse) => {
    const { path, params } = splitApiUrl(req.url ?? '', '')
    void handlePlay(config, path, params, res)
  }

  // /api/download/options: the Download button's MovieBox Worker options (server/moviebox.ts).
  const moviebox = createMovieboxDownloads(movieboxConfig)
  // /api/download/job...: download jobs on the naijatr-download-worker (server/workerDownloads.ts).
  const workerDownloads = createWorkerDownloads(workerConfig)
  const download = (req: IncomingMessage, res: ServerResponse) => {
    const { path, params } = splitApiUrl(req.url ?? '', '')
    if (path === '/options') return void moviebox.handle(params, res)
    if (path === '/job' || path.startsWith('/job/')) {
      const method = req.method ?? 'GET'
      return void (method === 'POST' ? readJsonBody(req) : Promise.resolve(null)).then((body) => workerDownloads.handle(method, path, body, res))
    }
    handleDownload(config, path, res)
  }

  return {
    name: 'nextstream-playback',
    configureServer: (server) => {
      server.middlewares.use('/api/play', middleware)
      server.middlewares.use('/api/download', download)
    },
    configurePreviewServer: (server) => {
      server.middlewares.use('/api/play', middleware)
      server.middlewares.use('/api/download', download)
    },
  }
}

/** /api/search-index in dev and preview, like the Vercel function in api/search-index.ts. */
function searchIndexApi(env: Record<string, string>): Plugin {
  const store = createIndexStore(readRedisEnv(env))
  const middleware = (_req: IncomingMessage, res: ServerResponse) => void handleSearchIndex(readTmdbCredentials(env), store, res)
  return {
    name: 'search-index',
    configureServer: (server) => void server.middlewares.use('/api/search-index', middleware),
    configurePreviewServer: (server) => void server.middlewares.use('/api/search-index', middleware),
  }
}

/** /api/subtitles in dev and preview, like the Vercel function in api/subtitles.ts. */
function subtitlesApi(env: Record<string, string>): Plugin {
  const subtitles = readSubtitlesEnv(env)
  const middleware = (req: IncomingMessage, res: ServerResponse) => {
    const { path, params } = splitApiUrl(req.url ?? '', '')
    void handleSubtitles(subtitles, path.replace(/^\/+|\/+$/g, ''), params, req, res)
  }
  return {
    name: 'subtitles',
    configureServer: (server) => void server.middlewares.use('/api/subtitles', middleware),
    configurePreviewServer: (server) => void server.middlewares.use('/api/subtitles', middleware),
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Load every variable (empty prefix) for use *here*, on the server only.
  // The credentials are attached by the proxy below and are never referenced
  // from src/, so they are not bundled. (VITE_TMDB_API_KEY is accepted for
  // convenience; Vite only inlines VITE_ variables that client code reads.)
  const env = loadEnv(mode, process.cwd(), '')
  const readToken = env.TMDB_READ_ACCESS_TOKEN?.trim()
  const apiKey = (env.TMDB_API_KEY || env.VITE_TMDB_API_KEY)?.trim()
  // Tests (Vitest runs in "test" mode) always use the local sample provider.
  const tmdbEnabled = mode !== 'test' && Boolean(readToken || apiKey)

  // NextStream credentials and URL templates stay server-side as well.
  const nextStream = readNextStreamConfig(env)
  const playback =
    mode === 'test' ? { movie: false, tv: false } : isPlaybackConfigured(nextStream)
  const downloads =
    mode === 'test' ? { movie: false, tv: false } : isDownloadConfigured(nextStream)
  // MovieBox Worker downloads (/api/download/options): the secret stays server-side.
  const moviebox = readMovieboxConfig(env, readRedisEnv(env))
  // naijatr-download-worker jobs (/api/download/job...): WORKER_API_KEY stays server-side.
  const workerDownloads = readWorkerDownloadConfig(env)

  const seasonalMode = mode === 'test' ? 'off' : parseSeasonalMode(env.SEASONAL_THEME)

  const tmdbProxy: Record<string, ProxyOptions> = {
    '/api/tmdb': {
      target: 'https://api.themoviedb.org',
      changeOrigin: true,
      rewrite: (path) => {
        const upstream = path.replace(/^\/api\/tmdb/, '/3')
        if (readToken || !apiKey) return upstream
        const separator = upstream.includes('?') ? '&' : '?'
        return `${upstream}${separator}api_key=${encodeURIComponent(apiKey)}`
      },
      headers: readToken ? { Authorization: `Bearer ${readToken}` } : {},
    },
  }

  return {
    plugins: [react(), authPageHeaders(), nonBlockingAppCss(), swBuildId(), telegramPage(), seasonalSplash(seasonalMode), nextStreamPlayback(nextStream, moviebox, workerDownloads), searchIndexApi(env), subtitlesApi(env), footballApi(env.API_FOOTBALL_KEY?.trim() ?? '', env.RAPIDAPI_KEY?.trim() ?? ''), dramasApi(env)],
    define: {
      __TMDB_ENABLED__: JSON.stringify(tmdbEnabled),
      __PLAYBACK_ENABLED__: JSON.stringify(playback),
      __DOWNLOAD_ENABLED__: JSON.stringify(downloads),
      // The second Monetag Multitag (src/config/ads.ts): on unless MULTITAG_2_ENABLED=false.
      __MULTITAG_2_ENABLED__: JSON.stringify(env.MULTITAG_2_ENABLED?.trim().toLowerCase() !== 'false'),
      // Our subtitles' UI (src/config/subtitles.ts): the server's SUBTITLES_ENABLED switch; on in tests.
      __SUBTITLES_ENABLED__: JSON.stringify(mode === 'test' || env.SUBTITLES_ENABLED?.trim().toLowerCase() === 'true'),
      // The Christmas theme (src/config/seasonal.ts): SEASONAL_THEME auto / on / off; off in unit tests (its own tests pass a mode).
      __SEASONAL_THEME__: JSON.stringify(seasonalMode),
    },
    // Smart TVs run old Chromium (2019+ Samsung/LG: Chromium 64-94), so the
    // bundle is compiled down for them; src/tv/polyfills.ts fills the APIs.
    build: {
      target: ['es2019', 'chrome64', 'safari12', 'firefox68', 'edge79'],
      cssTarget: ['chrome64', 'safari12', 'firefox68', 'edge79'],
      // The app, plus the /go/telegram redirect page and the private /admin/live, /admin/feedback and /admin/referrals pages.
      rolldownOptions: { input: { main: 'index.html', telegram: 'go/telegram/index.html', admin: 'admin/live/index.html', feedback: 'admin/feedback/index.html', referrals: 'admin/referrals/index.html', streamsTest: 'admin/streams-test/index.html' } },
    },
    server: { proxy: tmdbProxy },
    // naijatr-e2e.test: the browser tests' host (e2e/), not a dev host, so the ads run as on the live site.
    preview: { proxy: tmdbProxy, allowedHosts: ['naijatr-e2e.test'] },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      // e2e/: Playwright's (npm run test:e2e).
      exclude: ['**/node_modules/**', 'e2e/**'],
      // The ad tests need ads on; src/ads/adsOff.test.tsx checks the real default (off).
      // The Telegram gate would stop every Play: off, except in src/gate's own tests.
      // EmbedMaster (Server 2) and accounts (Supabase) are off whatever .env.local says; their tests switch them on.
      env: {
        VITE_ADS_ENABLED: 'true',
        VITE_TELEGRAM_GATE_ENABLED: 'false',
        VITE_EMBEDMASTER_PLAYER_ID: '',
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_ANON_KEY: '',
      },
      // The App tests click through whole pages: slow when every file runs in parallel.
      testTimeout: 15_000,
    },
  }
})
