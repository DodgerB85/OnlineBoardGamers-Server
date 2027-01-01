import { test, expect } from '@playwright/test'
import {
  APP_URL,
  buildBattleGameData,
  deployBoth,
  deploySide,
  endTurn,
  initData,
  moveSelectedGroup,
  openGame,
  openMapTools,
  playPassTurns,
  selectMovableGroup,
  serveAppHtml,
  startingMap,
} from './ntrE2eHelpers.js'

test.describe('Napoleon’s Triumph E2E', () => {
  test('morale auction, seat swap and handicap', async ({ page }) => {
    await openGame(page, {
      startingMap: JSON.stringify(startingMap({ sideSelection: 'auction', handicap: { allied: 5, french: 2 } })),
    })
    await expect(page.getByRole('heading', { name: 'Morale auction' })).toBeVisible()

    await page.getByLabel('Bid', { exact: true }).fill('4')
    await page.getByRole('button', { name: 'Bid', exact: true }).click()
    await page.getByLabel('Bid', { exact: true }).fill('6')
    await page.getByRole('button', { name: 'Bid', exact: true }).click()
    await page.getByRole('button', { name: 'Pass', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Choose a side' })).toBeVisible()
    await page.getByRole('button', { name: /Command the French/ }).click()

    await expect(page.getByRole('heading', { name: 'Allied deployment' })).toBeVisible()
    await expect(page.locator('#playerTable .playerRow').nth(0)).toHaveClass(/allied/)
    await expect(page.locator('#playerTable .playerRow').nth(1)).toHaveClass(/french/)
    await expect(page.locator('.playerMorale .moraleValue')).toHaveText(['22', '15'])
  })

  test('Santon setup keeps the fixed battery in reserve', async ({ page }) => {
    await openGame(page, { startingMap: JSON.stringify(startingMap({ santon: true })) })
    await expect(page.getByRole('heading', { name: 'Allied deployment' })).toBeVisible()
    await deploySide(page)
    await expect(page.getByRole('heading', { name: 'French deployment' })).toBeVisible()
    await expect(page.locator('.batteryReserve')).toBeVisible()
    await page.getByRole('button', { name: 'Use suggested deployment' }).click()
    await page.getByRole('button', { name: 'Confirm deployment' }).click()
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()
  })

  test('map tools, board image, moves, Undo and history arrows', async ({ page }) => {
    await openGame(page)
    await deployBoth(page)
    await openMapTools(page)
    await page.getByLabel('Objectives').check()
    await expect(page.locator('.objectiveStar').first()).toBeVisible()
    await page.getByLabel('Moves this turn').check()

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save board image' }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/^ntr-board-4242\.png$/)

    await page.getByRole('button', { name: 'Allies', exact: true }).click()
    await expect(page.locator('.mapContainer.rotated')).toBeVisible()
    await expect(page.locator('.mapSvg')).toHaveAttribute('viewBox', '0 0 6600 5100')
    await page.getByRole('button', { name: 'North', exact: true }).click()
    await page.locator('.mapTools summary').click()

    await selectMovableGroup(page)
    const localeLabel = page.locator('.localeLabel:visible').first()
    await expect(localeLabel).toBeVisible()
    await localeLabel.click()
    await expect(page.locator('.mapSvg')).toHaveAttribute('style', /scale\(2\)/)
    await page.getByRole('button', { name: 'Fit', exact: true }).click()

    await moveSelectedGroup(page)
    await expect(page.locator('.turnMoveLine')).toHaveCount(1)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.locator('.turnMoveLine')).toHaveCount(0)

    await selectMovableGroup(page)
    await moveSelectedGroup(page)
    await page.getByRole('button', { name: 'History', exact: true }).click()
    const moveRow = page.locator('.log').filter({ hasText: /moved/ }).last()
    await expect(moveRow).toBeVisible()
    await moveRow.click()
    await expect(page.locator('.historyMoveLine').first()).toBeVisible()
  })

  test('history phases, replay controls and spoiler-free reload', async ({ page, context }) => {
    const { saves, data } = await openGame(page)
    await deployBoth(page)
    await expect.poll(() => saves.length).toBeGreaterThanOrEqual(2)

    await page.getByRole('button', { name: 'History', exact: true }).click()
    await expect(page.locator('.turnHeader').filter({ hasText: 'Setup' })).toBeVisible()
    await page.getByRole('button', { name: 'History', exact: true }).click()

    await page.getByRole('button', { name: 'Replay', exact: true }).click()
    await expect(page.locator('#replayArea')).toBeVisible()
    await expect(page.locator('.replayStepSpan')).toHaveText('2 / 2')
    await page.locator('#replayArea').getByRole('button', { name: '<', exact: true }).click()
    await expect(page.locator('.replayStepSpan')).toHaveText('1 / 2')
    await expect(page.locator('#replayArea .replaySummary')).toContainText('deployed the army')
    await page.getByRole('button', { name: 'Exit Replay', exact: true }).click()
    await expect(page.locator('#replayArea')).toHaveCount(0)

    const savedGame = saves.at(-1).gameData
    const other = await context.newPage()
    await serveAppHtml(other)
    await other.addInitScript((payload) => {
      window.initData = payload
    }, initData({ gameData: savedGame, spoilerFree: true, replayStep: 1, startingOptions: [102] }))
    await other.route(
      (url) => new URL(url).pathname.startsWith('/NTR/'),
      (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ latestUpdate: 5 }) })
    )
    await other.goto(APP_URL)
    await expect(other.locator('#actionArea')).toBeVisible()
    await expect(other.locator('#replayArea')).toBeVisible()
    await expect(other.locator('.replayStepSpan')).toHaveText('1 / 2')
    await expect(other.locator('.replaySummary')).toContainText('deployed the army')
    await other.close()
    expect(data.gameID).toBe(4242)
  })

  test('shared-command team handoff', async ({ page }) => {
    await openGame(page, {
      playerNames: ['Seat 0', 'Seat 1', 'Seat 2', 'Seat 3'],
      startingMap: JSON.stringify(startingMap({ teamSize: 2, teamRules: 'shared' })),
    })
    await deployBoth(page)
    await expect(page.locator('#playerTable .playerRow.acting')).toHaveCount(2)
    await expect(page.locator('#playerTable .playerRow').nth(0)).toHaveClass(/acting/)
    await expect(page.locator('#playerTable .playerRow').nth(1)).toHaveClass(/acting/)
    await endTurn(page)
    await expect(page.locator('#playerTable .playerRow.acting')).toHaveCount(2)
    await expect(page.locator('#playerTable .playerRow').nth(2)).toHaveClass(/acting/)
    await expect(page.locator('#playerTable .playerRow').nth(3)).toHaveClass(/acting/)
  })

  test('full rule 19 seniority handoff', async ({ page }) => {
    await openGame(page, {
      playerNames: ['Seat 0', 'Seat 1', 'Seat 2', 'Seat 3'],
      startingMap: JSON.stringify(startingMap({ teamSize: 2, teamRules: 'full' })),
    })
    await deployBoth(page)
    await expect(page.locator('#playerTable .playerRow.acting')).toHaveCount(1)
    await expect(page.locator('#playerTable .playerRow').nth(0)).toHaveClass(/acting/)
    await endTurn(page)
    await expect(page.locator('#playerTable .playerRow.acting')).toHaveCount(1)
    await expect(page.locator('#playerTable .playerRow').nth(1)).toHaveClass(/acting/)
    await expect(page.locator('#playerTable .playerRow').nth(1).locator('.youBadge')).toBeVisible()
    await endTurn(page)
    await expect(page.locator('#playerTable .playerRow.acting')).toHaveCount(1)
    await expect(page.locator('#playerTable .playerRow').nth(2)).toHaveClass(/acting/)
  })

  test('battle attack chain, map feedback, retreat breakdown and history report', async ({ page }) => {
    const gameData = await buildBattleGameData(page)
    await openGame(page, { gameData })
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()

    await page.locator('.group[aria-label^="Davout"]').click()
    await expect(page.locator('.approachTarget.threat').first()).toBeVisible()
    await page.locator('.approachTarget.threat').first().click()
    await page.getByRole('button', { name: 'Threaten attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Defense response' })).toBeVisible()

    await page.locator('.unitChip').first().click()
    await page.getByRole('button', { name: 'Defend', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Feint or press the attack' })).toBeVisible()
    await expect(page.locator('.bar.attackPicked').first()).toBeVisible()
    await page.getByRole('button', { name: 'Press the attack', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Lead the defense' })).toBeVisible()
    await page.locator('.unitChip').first().click()
    await page.getByRole('button', { name: 'Lead with these', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Declare the attack' })).toBeVisible()
    await expect(page.locator('.bar.attackPicked').first()).toBeVisible()
    await page.locator('.leadPill').first().click()
    await expect(page.locator('.bar.attackLeader').first()).toBeVisible()
    await page.getByRole('button', { name: 'Attack', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Retreat' })).toBeVisible()
    await expect(page.locator('.retreatSummary')).toContainText('Retreat summary')
    await expect(page.locator('.retreatTotal')).toContainText('Steps lost: 1')
    await expect(page.locator('.preview .losses')).toContainText('Own losses')
    await page.getByRole('button', { name: 'Retreat', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()

    await page.getByRole('button', { name: 'History', exact: true }).click()
    const attackRow = page.locator('.log').filter({ hasText: /declared an attack/ }).last()
    await expect(attackRow).toBeVisible()
    await expect(attackRow.locator('.accountTerm').first()).toBeVisible()
    await expect(attackRow).toContainText('Attack leaders')
    await expect(attackRow).toContainText('Defense leaders')
    await expect(attackRow).toContainText('losses')
    const retreatRow = page.locator('.log').filter({ hasText: /retreated/ }).last()
    await expect(retreatRow).toContainText('losses')
  })

  test('full rule 19 attack and defense handoff follows the acting teammate', async ({ page }) => {
    const gameData = await buildBattleGameData(page, 'full')
    await openGame(page, {
      gameData,
      playerNames: ['Seat 0', 'Seat 1', 'Seat 2', 'Seat 3'],
      startingMap: JSON.stringify(startingMap({ teamSize: 2, teamRules: 'full' })),
    })
    const row = (index) => page.locator('#playerTable .playerRow').nth(index)
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()
    await expect(row(2)).toHaveClass(/acting/)
    await expect(row(2).locator('.youBadge')).toBeVisible()

    await page.locator('.group[aria-label^="Davout"]').click()
    await page.locator('.approachTarget.threat').first().click()
    await page.getByRole('button', { name: 'Threaten attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Defense response' })).toBeVisible()
    await expect(row(1)).toHaveClass(/acting/)
    await expect(row(1).locator('.youBadge')).toBeVisible()

    await page.locator('.unitChip').first().click()
    await page.getByRole('button', { name: 'Defend', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Feint or press the attack' })).toBeVisible()
    await expect(row(2)).toHaveClass(/acting/)
    await page.getByRole('button', { name: 'Press the attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Lead the defense' })).toBeVisible()
    await expect(row(1)).toHaveClass(/acting/)
    await page.locator('.unitChip').first().click()
    await page.getByRole('button', { name: 'Lead with these', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Declare the attack' })).toBeVisible()
    await expect(row(2)).toHaveClass(/acting/)
    await page.locator('.leadPill').first().click()
    await page.getByRole('button', { name: 'Attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Retreat' })).toBeVisible()
    await expect(row(1)).toHaveClass(/acting/)
    await expect(page.locator('.retreatSummary')).toBeVisible()

    await page.getByRole('button', { name: 'Retreat', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()
    await expect(row(2)).toHaveClass(/acting/)
  })

  test('wide attack shows defense-leader, target and counter-attack map feedback', async ({ page }) => {
    const gameData = await buildBattleGameData(page, 'shared', { wide: true })
    await openGame(page, { gameData })
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()

    await page.locator('.group[aria-label^="Davout"]').click()
    await page.locator('.approachTarget.threat').first().click()
    await page.getByRole('button', { name: 'Threaten attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Defense response' })).toBeVisible()
    const defenders = page.locator('.unitChip')
    await expect(defenders).toHaveCount(3)
    for (let index = 0; index < 3; index++) await defenders.nth(index).click()
    await page.getByRole('button', { name: 'Defend', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Feint or press the attack' })).toBeVisible()
    await page.getByRole('button', { name: 'Press the attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Lead the defense' })).toBeVisible()
    await expect(page.locator('.mapPickLegend .pickDot.leader')).toBeVisible()
    const leaders = page.locator('.unitChip')
    await leaders.nth(0).click()
    await leaders.nth(1).click()
    await expect(page.locator('.bar.attackLeader')).toHaveCount(2)
    await page.getByRole('button', { name: 'Lead with these', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Declare the attack' })).toBeVisible()
    await expect(page.locator('.bar.attackPicked')).toHaveCount(2)
    await page.locator('.leadPill').first().click()
    await expect(page.locator('.bar.attackLeader')).toHaveCount(1)
    await page.getByRole('button', { name: 'Narrow', exact: true }).click()
    await expect(page.locator('.mapPickLegend .pickDot.target')).toBeVisible()
    await expect(page.locator('.bar.attackTarget')).toHaveCount(1)
    const targets = page.locator('.fieldRow .unitChip')
    await expect(targets).toHaveCount(2)
    await targets.nth(1).click()
    await expect(page.locator('.bar.attackTarget')).toHaveCount(1)
    await page.getByRole('button', { name: 'Attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Counter-attack' })).toBeVisible()
    await expect(page.locator('.mapPickLegend .pickDot.counter')).toBeVisible()
    await page.locator('.unitChip').first().click()
    await expect(page.locator('.bar.attackCounter')).toHaveCount(1)
  })

  test('full rule 19 refuses another teammate’s corps in an attack', async ({ page }) => {
    const gameData = await buildBattleGameData(page, 'full', { otherTeammate: true })
    await openGame(page, {
      gameData,
      playerNames: ['Seat 0', 'Seat 1', 'Seat 2', 'Seat 3'],
      startingMap: JSON.stringify(startingMap({ teamSize: 2, teamRules: 'full' })),
    })
    await expect(page.getByRole('heading', { name: 'Commanding' })).toBeVisible()
    await page.locator('.group[aria-label^="Lannes"]').click()
    await page.locator('.approachTarget.threat').first().click()
    await page.getByRole('button', { name: 'Threaten attack', exact: true }).click()
    await expect(page.locator('.gameError')).toBeVisible()
    await expect(page.locator('.gameError')).toContainText('another teammate')

    await page.locator('.group[aria-label^="Davout"]').dispatchEvent('click')
    await page.locator('.approachTarget.threat').first().click()
    await page.getByRole('button', { name: 'Threaten attack', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Defense response' })).toBeVisible()
    await expect(page.locator('#playerTable .playerRow').nth(1)).toHaveClass(/acting/)
  })

  test('full pass playthrough reaches game over', async ({ page }) => {
    test.setTimeout(180000)
    await openGame(page)
    await deployBoth(page)
    await playPassTurns(page)
    await expect(page.locator('.gameOverPanel')).toBeVisible()
    await expect(page.locator('.gameOverPanel .resultRow')).toHaveCount(2)
  })
})
