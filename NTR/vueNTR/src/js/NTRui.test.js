import { describe, expect, it } from 'vitest'
import { ActionType, applyAction, applyActionDetailed, Game, MachineState, createGame, Side } from './engine/index.js'
import { alliedTurn, artillery, assault, defendWith, frenchTurn, guard, infantry, cavalry } from './engine/harness.js'
import { waitOffMap } from './engine/reinforcements.js'
import { BATTLE_FROM, BATTLE_INTO } from './engine/battles.js'
import { AUSTERLITZ } from './engine/austerlitz.js'
import { suggestedDeployment } from './engine/suggestedDeployment.js'
import { initialDraft, deploymentOf, moveTargets, threatTargets, previewAction, emptySelection, stepKey, errorText, defaultRetreat, retreatFacts, retreatSummary, withRetreatDestination, attackerGroups, attackCommand, CommandKind, combatReport, reportLines, routeLabel, detachmentLocales, draftPieces, localeName, setupFacts } from './NTRui.js'

function started(scenario = 'December2') {
  let state = createGame({ scenario, playerIds: ['0', '1'], seed: 7 })
  state = applyAction(state, { type: ActionType.DeployArmy, playerId: '0', deployment: suggestedDeployment(new Game(state), Side.Allied) })
  return applyAction(state, { type: ActionType.DeployArmy, playerId: '1', deployment: suggestedDeployment(new Game(state), Side.French) })
}

describe('NTR ui derivations', () => {
  it('turns the suggested deployment into a draft and back', () => {
    const state = createGame({ scenario: 'December2', playerIds: ['0', '1'], seed: 7 })
    const deployment = suggestedDeployment(new Game(state), Side.Allied)
    expect(deploymentOf(initialDraft(state))).toEqual(deployment)
    expect(previewAction(state, { type: ActionType.DeployArmy, playerId: '0', deployment: deploymentOf(initialDraft(state)) }).ok).toBe(true)
    const bad = { ...deployment, corps: deployment.corps.slice(1) }
    expect(previewAction(state, { type: ActionType.DeployArmy, playerId: '0', deployment: bad }).ok).toBe(false)
  })

  it('offers only destinations the engine accepts, and leaves the state alone', () => {
    const state = started()
    expect(state.machineState).toBe(MachineState.Commanding)
    const before = JSON.stringify(state)
    const commander = state.commanders.find((c) => c.playerId === '0' && c.position)
    const selection = { ...emptySelection(), kind: CommandKind.Corps, commanderId: commander.id, units: state.units.filter((u) => u.commanderId === commander.id && !u.fixed).map((u) => u.id) }
    const { targets } = moveTargets(state, '0', selection)
    expect(targets.size).toBeGreaterThan(0)
    for (const { to, order } of targets.values()) {
      expect(() => applyAction(state, { type: ActionType.Move, playerId: '0', order, to })).not.toThrow()
    }
    expect(JSON.stringify(state)).toBe(before)
    expect(moveTargets(state, '0', emptySelection()).targets.size).toBe(0)
  })

  it('finds threats only across approaches into enemy locales', () => {
    const state = started()
    for (const id of threatTargets(state, '0', emptySelection())) {
      expect(() => applyAction(state, { type: ActionType.ThreatenAttack, playerId: '0', approach: id })).not.toThrow()
    }
  })

  it('names the step and translates a known refusal', () => {
    expect(stepKey({ machineState: MachineState.Commanding })).toBe('step.Commanding')
    expect(stepKey({ machineState: MachineState.ResolvingAttack, attack: { pending: [{ kind: 'Regroup' }] } })).toBe('step.decision.Regroup')
    const t = (key, p) => (p ? `${key}:${p.reason}` : key)
    expect(errorText('Locale 5 cannot hold that many units', t)).toBe('err.full')
    expect(errorText('Zzz', t)).toBe('err.other:Zzz')
  })

  it('plans a retreat and picks attackers that the engine accepts', () => {
    const game = frenchTurn([
      { id: 'F-inf', side: Side.French, face: infantry(3), locale: BATTLE_FROM },
      { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: BATTLE_INTO, commanderId: 'langeron' },
      { id: 'A-cav', side: Side.Allied, face: cavalry(2), locale: BATTLE_INTO, commanderId: 'langeron' },
    ])
    const french = game.playerOf(Side.French)
    const allied = game.playerOf(Side.Allied)
    game.act(ActionType.ThreatenAttack, french, { approach: AUSTERLITZ.approachBetween(BATTLE_FROM, BATTLE_INTO).id })
    const plan = defaultRetreat(game.state)
    expect(retreatFacts(game.state).walkers).toEqual(['A-inf', 'A-cav'])
    const preview = previewAction(game.state, { type: ActionType.Retreat, playerId: allied, ...plan })
    expect(preview.ok).toBe(true)
    expect(preview.losses.length).toBeGreaterThan(0)
    expect(preview.losses.every((loss) => loss.steps > 0)).toBe(true)
    const summary = retreatSummary(game.state, plan)
    expect(summary.rows.map((row) => row.id)).toEqual(['A-inf', 'A-cav'])
    expect(summary.steps).toBe(preview.losses.reduce((sum, loss) => sum + loss.steps, 0))
    game.act(ActionType.Retreat, allied, plan)
    expect(game.state.machineState).toBe(MachineState.Occupying)
    const [group] = attackerGroups(game.state, true)
    const command = attackCommand(game.state, group.unitIds, undefined, true)
    expect(command.orders).toBeDefined()
    expect(previewAction(game.state, { type: ActionType.Occupy, playerId: french, orders: command.orders }).ok).toBe(true)
  })
})

it('breaks a retreat down by piece, including artillery destroyed and units left with no destination', () => {
  const game = frenchTurn([
    { id: 'F-inf', side: Side.French, face: infantry(3), locale: BATTLE_FROM },
    { id: 'A-inf', side: Side.Allied, face: infantry(2), locale: BATTLE_INTO, commanderId: 'langeron' },
    { id: 'A-art', side: Side.Allied, face: artillery(), locale: BATTLE_INTO, commanderId: 'langeron' },
    { id: 'A-lost', side: Side.Allied, face: cavalry(2), locale: BATTLE_INTO, commanderId: 'langeron' },
  ])
  const allied = game.playerOf(Side.Allied)
  game.act(ActionType.ThreatenAttack, game.playerOf(Side.French), {
    approach: AUSTERLITZ.approachBetween(BATTLE_FROM, BATTLE_INTO).id,
  })
  const base = defaultRetreat(game.state)
  expect(previewAction(game.state, { type: ActionType.Retreat, playerId: allied, ...base }).ok).toBe(true)
  const plan = { ...base, destinations: { ...base.destinations } }
  delete plan.destinations['A-lost']
  const summary = retreatSummary(game.state, plan)
  expect(summary.rows.find((row) => row.id === 'A-art')).toEqual({
    id: 'A-art',
    steps: 1,
    destination: undefined,
    destroyed: true,
  })
  expect(summary.rows.find((row) => row.id === 'A-lost')).toEqual({
    id: 'A-lost',
    steps: 2,
    destination: undefined,
    destroyed: false,
  })
  expect(summary.rows.find((row) => row.id === 'A-inf')).toEqual({
    id: 'A-inf',
    steps: plan.losses['A-inf'] ?? 0,
    destination: plan.destinations['A-inf'],
    destroyed: false,
  })
  expect(summary.steps).toBe((plan.losses['A-inf'] ?? 0) + 3)
})

it('offers only attack units the acting teammate may command', () => {
  const game = frenchTurn([
    { id: 'F-one', side: Side.French, face: infantry(3), locale: 95, commanderId: 'davout' },
    { id: 'F-two', side: Side.French, face: infantry(2), locale: 95, commanderId: 'lannes' },
    { id: 'A-one', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'langeron' },
  ])
  const frenchId = game.playerOf(Side.French)
  game.arrange((state) => {
    state.teamSize = 2
    state.teamRules = 'full'
    state.teamPlay = {
      rules: 'full',
      members: { [Side.Allied]: [0, 1], [Side.French]: [2, 3] },
      assignments: Object.fromEntries(
        state.commanders.map((commander) => [commander.id, commander.playerId === frenchId ? (commander.id === 'davout' ? 2 : 3) : 0])
      ),
      activeSeat: 2,
    }
  })
  game.act(ActionType.ThreatenAttack, game.playerOf(Side.French), {
    seat: 2,
    approach: AUSTERLITZ.approachBetween(95, 108).id,
    plan: { kind: CommandKind.Unit, unitIds: ['F-one'] },
  })
  expect(attackerGroups(game.state, false, 2).flatMap((group) => group.unitIds)).toEqual(['F-one'])
  expect(attackerGroups(game.state, false, 3).flatMap((group) => group.unitIds)).toEqual(['F-two'])
})

it('sets a retreat destination only to a locale that has room', () => {
  const plan = { losses: {}, destinations: { 'u1': 5 }, kept: {} }
  const room = [{ locale: 5, free: 0 }, { locale: 6, free: 1 }]
  expect(withRetreatDestination(plan, 'u1', 6, room)).toEqual({ ...plan, destinations: { u1: 6 } })
  expect(withRetreatDestination(plan, 'u1', 5, room)).toBe(plan)
  expect(withRetreatDestination(plan, 'u1', 9, room)).toBe(plan)
  expect(withRetreatDestination(plan, 'u1', null, room).destinations).toEqual({})
})

describe('what a preview may tell (rule 7)', () => {
  const approach = AUSTERLITZ.approachBetween(BATTLE_FROM, BATTLE_INTO).id
  const unitMove = (id) => [{ kind: CommandKind.Unit, unitIds: [id] }]

  // The French attack units in reserve whose faces are given; the two cases differ only in what is hidden.
  function pressed(attackFace, defenders, leaderIds, facing) {
    const game = frenchTurn([
      { id: 'F', side: Side.French, face: attackFace, locale: BATTLE_FROM, facing },
      ...defenders.map((face, i) => ({ id: `A${i}`, side: Side.Allied, face, locale: BATTLE_INTO, commanderId: 'langeron' })),
      { id: 'A-far', side: Side.Allied, face: infantry(2), locale: 20 },
    ])
    const [french, allied] = [game.playerOf(Side.French), game.playerOf(Side.Allied)]
    game.act(ActionType.ThreatenAttack, french, { approach })
    defendWith(game, allied, defenders.map((_, i) => `A${i}`))
    game.act(ActionType.PressAttack, french)
    game.act(ActionType.LeadDefense, allied, { leaderIds })
    return { game, french, allied }
  }

  it('is the same whether ordinary infantry, the Guard or heavy cavalry is hidden', () => {
    const previews = (hidden) => {
      const bombard = pressed(artillery(), [hidden], [], BATTLE_INTO)
      const storm = pressed(infantry(3), [infantry(2), hidden], ['A0'])
      const declare = ({ game, french }) => previewAction(game.state, { type: ActionType.DeclareAttack, playerId: french, orders: unitMove('F'), wide: false, leaderIds: ['F'] })
      return [declare(bombard), declare(storm)]
    }
    const plain = previews(infantry(2))
    expect(plain.map((preview) => preview.ok)).toEqual([true, true])
    expect(plain[1].initialResult).toBe(1)
    expect(previews(guard())).toEqual(plain)
    expect(previews(cavalry(3))).toEqual(plain)
  })

  it('does not show the defender the hidden attackers when a counter-attack is weighed', () => {
    const preview = (hidden) => {
      const game = frenchTurn([
        { id: 'F', side: Side.French, face: infantry(2), locale: BATTLE_FROM, commanderId: 'st-hilaire' },
        { id: 'F-hidden', side: Side.French, face: hidden, locale: BATTLE_FROM, commanderId: 'st-hilaire' },
        ...[0, 1].map((i) => ({ id: `A${i}`, side: Side.Allied, face: i ? cavalry(3) : infantry(3), locale: BATTLE_INTO, commanderId: 'langeron' })),
      ])
      assault(game, {
        attacker: Side.French, from: BATTLE_FROM, into: BATTLE_INTO, defenders: ['A0', 'A1'], defenseLeaders: ['A0'],
        orders: [{ kind: CommandKind.Corps, commanderId: 'st-hilaire', unitIds: ['F', 'F-hidden'] }], leaders: ['F'],
      })
      return previewAction(game.state, { type: ActionType.CounterAttack, playerId: game.playerOf(Side.Allied), unitIds: ['A1'] })
    }
    const plain = preview(infantry(2))
    expect(plain).toMatchObject({ ok: true, moraleDelta: [-2, 0], penalties: [{ kind: 'HeavyCavalryCommitted' }] })
    expect(preview(guard())).toEqual(plain)
    expect(preview(cavalry(3))).toEqual(plain)
  })

  it('leaves a bombardment on record for both players, with its leading gun', () => {
    const { game, french } = pressed(artillery(), [infantry(2)], [], BATTLE_INTO)
    const before = game.state
    const result = applyActionDetailed(before, { type: ActionType.DeclareAttack, playerId: french, orders: unitMove('F'), wide: false, leaderIds: ['F'] })
    const report = combatReport(before, result)
    expect(report).toMatchObject({ leaders: [artillery()], finalResult: 1, attackerWon: true, losses: [{ seat: 0, face: infantry(2), steps: 1 }], morale: [-1, 0] })
    const t = (key, params) => `${key}${params ? JSON.stringify(params) : ''}`
    expect(reportLines(report, t, before)).toEqual([
      'history.report.leaders{"units":"A1"}',
      'history.report.final{"result":1,"side":"map.french"}',
      'history.report.losses{"side":"map.allied","units":"I2 −1"}',
      'history.report.morale{"side":"map.allied","change":-1}',
    ])
    expect(reportLines(undefined, t)).toEqual([])
  })
})

describe('roads that lead to one place but differ in effect (rule 10)', () => {
  const routesTo = (game, side, commanderId, locale) => {
    const units = game.hydrated.corpsUnits(commanderId).map((unit) => unit.id)
    const { targets } = moveTargets(game.state, game.playerOf(side), { ...emptySelection(), commanderId, units })
    const { to, routes } = targets.get(`${locale}/`)
    for (const { order } of routes) expect(() => applyAction(game.state, { type: ActionType.Move, playerId: game.playerOf(side), order, to })).not.toThrow()
    return routes.map(({ order }) => routeLabel(order))
  }

  it('offers Dokhturov 119 by 105 or by 120, and a lone unit only one way', () => {
    const corps = (ids) => alliedTurn(ids.map((id) => ({ id, side: Side.Allied, face: infantry(2), locale: 121, commanderId: 'dokhturov' })))
    expect(routesTo(corps(['A1', 'A2']), Side.Allied, 'dokhturov', 119).toSorted()).toEqual(['#105 → #119', '#120 → #119'])
    expect(routesTo(corps(['A1']), Side.Allied, 'dokhturov', 119)).toHaveLength(1)
  })

  it('offers each entry road of 89 and 140 to French reinforcements, who may march on', () => {
    const game = frenchTurn([{ id: 'A-far', side: Side.Allied, face: infantry(1), locale: 20 }])
    waitOffMap(game, 'bernadotte', [{ id: 'F-1', face: infantry(2) }])
    expect(routesTo(game, Side.French, 'bernadotte', 89)).toEqual(['#89 (→ #79 Turaser Wald)', '#89 (→ #90)', '#89 (→ #100)'])
    const at140 = routesTo(game, Side.French, 'bernadotte', 140)
    expect(at140.length).toBeGreaterThan(1)
    expect(new Set(at140).size).toBe(at140.length)
  })
})

it('accepts a French detachment set up blocking an approach (rule 6, step 8)', () => {
  let state = createGame({ scenario: 'December2', playerIds: ['0', '1'], seed: 7 })
  state = applyAction(state, { type: ActionType.DeployArmy, playerId: '0', deployment: suggestedDeployment(new Game(state), Side.Allied) })
  const draft = initialDraft(state)
  const unitId = draft.corps.lannes.unitIds.find((id) => id !== draft.battery.unitId && !draft.detached[id])
  const locale = detachmentLocales(state, '1', 'lannes').find((id) => !state.units.some((unit) => unit.position?.locale === id))
  const approach = AUSTERLITZ.passableApproachesOf(locale)[0].id
  draft.detached[unitId] = { locale, approach }
  const action = { type: ActionType.DeployArmy, playerId: '1', deployment: deploymentOf(draft) }
  expect(applyAction(state, action).units.find((unit) => unit.id === unitId).position).toEqual({ locale, approach })
})

it('says why leading units are refused', () => {
  const t = (key) => key
  expect(errorText('Too many attack leading units', t)).toBe('err.leadersTooMany')
  expect(errorText('Guard infantry cannot be paired with other infantry', t)).toBe('err.leadersGuardPair')
  expect(errorText('A Corps Move attack cannot be led by artillery', t)).toBe('err.leadersCorpsArtillery')
  expect(errorText('Leading units are attacking pieces', t)).toBe('err.leaders')
})

it('shows the deployment draft on the map, including its stand', () => {
  const state = createGame({ scenario: 'December2', playerIds: ['0', '1'], seed: 7 })
  const draft = initialDraft(state)
  const home = String(setupFacts('bagration').home)
  const approach = setupFacts('bagration').approaches[0]
  draft.corps.bagration.approach = approach
  const pieces = draftPieces(state, draft)
  const commander = pieces.find((piece) => piece.kind === 'commander' && piece.id === 'bagration')
  expect(commander).toMatchObject({ locale: home, approach })
  const unit = pieces.find((piece) => piece.kind === 'unit' && piece.commanderId === 'bagration')
  expect(unit).toMatchObject({ locale: home, approach, mine: true })
  expect(new Set(pieces.map((piece) => piece.id)).size).toBe(pieces.length)
})

it('names both locales called Pratze Berg so labels are never ambiguous', () => {
  expect(localeName(106)).toBe('Pratze Berg (#106)')
  expect(localeName(121)).toBe('Pratze Berg (#121)')
  expect(localeName(49)).toBe('#49')
  expect(localeName(133)).toBe('Sokolnitz')
})
