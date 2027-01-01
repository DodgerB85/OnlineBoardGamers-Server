// Shared Playwright harness: loads the built frontend with mock initData and mocked server endpoints.
import { expect } from '@playwright/test'

export const BASE_URL = 'http://127.0.0.1:3066/static/'
export const APP_URL = `${BASE_URL}e2e.html`

const APP_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Napoleon's Triumph E2E</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/static/@vite/client"></script>
    <script type="module" src="/static/main.js"></script>
  </body>
</html>`

export async function serveAppHtml(page) {
  await page.route('**/static/e2e.html', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: APP_HTML }))
}

export function startingMap(overrides = {}) {
  return {
    scenario: 'dec_02',
    version: 1,
    santon: false,
    sideSelection: 'random',
    teamSize: 1,
    teamRules: 'shared',
    handicap: { allied: 0, french: 0 },
    displayNames: {},
    ...overrides,
  }
}

export function initData(overrides = {}) {
  return {
    gameID: 4242,
    gameName: 'E2E game',
    name: '',
    locale: 'en',
    pov: 0,
    playerNames: ['Alice', 'Bob'],
    currentPlayers: [],
    startingOptions: [102], // practice game: one viewer can drive every seat
    startingMap: JSON.stringify(startingMap()),
    gameData: '',
    latestUpdate: 1000,
    gameCreationTimestamp: 0,
    myZoomLevel: 16,
    KickoutFlexiDataArray: [],
    deleteVotesData: {},
    statsExcludeVotesData: {},
    finishedGame: false,
    winnerSeats: [],
    chatData: '',
    notes: '',
    nextURL: '/',
    bgStatsEnabled: 0,
    kickoutVotesData: {},
    kickoutVoteThreshold: 0,
    secondsToNextKickout: 0,
    kickoutRequired: 0,
    yourTurnAudioType: 0,
    ...overrides,
  }
}

export async function openGame(page, overrides = {}) {
  const saves = []
  const data = initData(overrides)
  await serveAppHtml(page)
  await page.addInitScript((payload) => {
    window.initData = payload
  }, data)
  await page.route(
    (url) => new URL(url).pathname.startsWith('/NTR/'),
    async (route) => {
      const request = route.request()
      if (request.method() === 'POST') {
        const body = request.postDataJSON?.() ?? {}
        if (body.action === 'saveGame') saves.push(body)
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            latestUpdate: Number(body.latestUpdate || 1) + 1,
            secondsToNextKickout: 0,
            kickoutRequired: 0,
            KickoutFlexiDataArray: [],
            finishedGame: false,
            winnerSeats: [],
          }),
        })
        return
      }
      await route.continue()
    }
  )
  await page.goto(APP_URL)
  await expect(page.locator('#actionArea')).toBeVisible()
  return { saves, data }
}

export async function deploySide(page) {
  await page.getByRole('button', { name: 'Use suggested deployment' }).click()
  await page.getByRole('button', { name: 'Confirm deployment' }).click()
}

export async function deployBoth(page) {
  await expect(page.getByRole('heading', { name: 'Allied deployment' })).toBeVisible()
  await deploySide(page)
  await expect(page.getByRole('heading', { name: 'French deployment' })).toBeVisible()
  await deploySide(page)
  await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()
}

export async function endTurn(page) {
  await page.getByRole('button', { name: 'End turn' }).click()
  await page.getByRole('button', { name: 'Yes' }).click()
}

export async function openMapTools(page) {
  const details = page.locator('.mapTools')
  if (!(await details.evaluate((element) => element.open))) {
    await details.locator('summary').click()
  }
  return details
}

export async function selectMovableGroup(page) {
  const groups = page.locator('.group')
  const count = await groups.count()
  for (let index = 0; index < count; index++) {
    await groups.nth(index).click()
    if ((await page.locator('.locale.moveTarget, .locale.roadTarget').count()) > 0) return
  }
  throw new Error('No group in the opening position has a legal move')
}

export async function moveSelectedGroup(page) {
  const target = page.locator('.locale.moveTarget, .locale.roadTarget').first()
  await target.click()
  const routes = page.locator('.routes button')
  if ((await routes.count()) > 0) await routes.first().click()
}

export async function playPassTurns(page, limit = 60) {
  for (let turn = 0; turn < limit; turn++) {
    if ((await page.locator('.gameOverPanel').count()) > 0) return
    if ((await page.getByRole('button', { name: 'End turn' }).count()) === 0) return
    await endTurn(page)
    await page.waitForTimeout(20)
  }
}
