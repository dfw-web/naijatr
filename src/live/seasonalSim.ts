/**
 * /admin/live's "Pretend today is" switch for the Christmas theme: which day
 * the owner's account sees (/api/account/seasonal-sim, stored in Redis,
 * server/seasonal.ts). Nobody else is affected.
 */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const LABELS: Record<string, string> = { dec1: 'Dec 1', dec10: 'Dec 10', dec24: 'Dec 24', dec25: 'Dec 25', dec28: 'Dec 28', dec31: 'Dec 31', jan1: 'Jan 1', normal: 'Normal day', '': 'Real date' }
const MESSAGES: Record<string, string> = {
  'no-store': 'Couldn’t save it: Redis (KV_REST_API_*) isn’t reachable.',
  'not-configured': 'ADMIN_PASSWORD isn’t set.',
  unauthorized: 'Wrong password: sign out and in again.',
}

let getPassword: () => string = () => ''
let current: string | null = null

function render(error?: string) {
  $('xm-state').textContent = current === null ? '–' : LABELS[current] ?? current
  for (const button of $('xm-choices').querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed', String(current !== null && button.dataset.simulate === current))
  }
  const problem = $('xm-error')
  problem.hidden = !error
  problem.textContent = error ?? ''
}

async function call(method: 'GET' | 'POST', simulate?: string) {
  const response = await fetch('/api/account/seasonal-sim', {
    method,
    headers: { Authorization: `Bearer ${getPassword()}`, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
    body: method === 'POST' ? JSON.stringify({ simulate: simulate || null }) : undefined,
    cache: 'no-store',
  })
  const data = (await response.json().catch(() => ({}))) as { simulate?: string | null; error?: string }
  if (!response.ok || !('simulate' in data)) throw new Error(MESSAGES[data.error ?? ''] ?? 'Couldn’t reach /api/account.')
  current = data.simulate ?? ''
  render()
}

export async function loadSeasonalSim() {
  try {
    await call('GET')
  } catch (error) {
    render((error as Error).message)
  }
}

export function initSeasonalSim(password: () => string) {
  getPassword = password
  $('xm-choices').addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-simulate]')
    if (!button) return
    call('POST', button.dataset.simulate ?? '').catch((error: Error) => render(error.message))
  })
}
