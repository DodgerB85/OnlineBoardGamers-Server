// Ported from justinkwaugh/tabletop games/napoleons-triumph-ui/scripts/build-scenarios.mjs @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Each position is built through the engine, as the script does, and compared with scenarios.golden.json: the key fields
// (machine state, round, units, commanders, limits, morale, artillery fire, action types) of the UI repo's generated src/scenarios/*.json.
// The script writes 14 positions, not 11. The golden holds sides, not player ids (the UI's p0/p1 are the Allies and French here too).
import { describe, expect, it } from 'vitest'
import { AUSTERLITZ } from './austerlitz.js'
import { Side } from './pieces.js'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { CommandKind } from './attackTypes.js'
import { TestGame, arrangeBattlefield, artillery, cavalry, infantry, passTurns } from './harness.js'
import { artilleryMayFire, restingArtillery } from './attackOrders.js'
import { objectiveHolds } from './victory.js'
import golden from './scenarios.golden.json'

const ST_HILAIRE = 93
const WIDE_INTO = 94
const FLANK = 83
const FLAT_FROM = 72
const FLAT_INTO = 74
const HILL_FROM = 25
const HILL_INTO = 38
const CENTRE = 83

const french = (id, face, locale, more = {}) => ({ id, side: Side.French, face, locale, ...more })
const allied = (id, face, locale, more = {}) => ({ id, side: Side.Allied, face, locale, ...more })
const alliedCorps = (commanderId, locale, ids, more = {}) =>
  ids.map((id, i) => allied(id, infantry(i === 0 ? 3 : 2), locale, { commanderId, ...more }))
const approach = (from, into) => AUSTERLITZ.approachBetween(from, into).id

/** A French turn, in the first round or a later one, with only the pieces placed on the map. */
function frenchTurn(placements, { round = 1 } = {}) {
  const game = new TestGame()
  game.deployBoth()
  passTurns(game, 1 + 2 * (round - 1))
  arrangeBattlefield(game, placements)
  game.played = []
  return game
}

/** A French turn played on by `play`, which acts as a side, keeping the processed actions. */
function played(placements, play) {
  const game = frenchTurn(placements)
  play((side, type, payload) => game.played.push(...game.act(type, game.playerOf(side), payload)))
  return game
}

const firedLastRound = (game, from, into) =>
  game.arrange((state) => {
    state.playerOf(Side.French).artilleryFire = { [String(approach(from, into))]: state.round - 1 }
  })

const alliedBlockers = alliedCorps('miloradovich', FLAT_INTO, ['A01', 'A02', 'A03'])

function flatGuns() {
  const game = frenchTurn(
    [
      french('F01', artillery(), FLAT_FROM, { facing: FLAT_INTO }),
      french('F03', infantry(3), FLAT_FROM, { commanderId: 'vandamme' }),
      ...alliedBlockers
    ],
    { round: 2 }
  )
  firedLastRound(game, FLAT_FROM, FLAT_INTO)
  return game
}

function hillGuns() {
  const game = frenchTurn(
    [
      french('F01', artillery(), HILL_FROM, { facing: HILL_INTO }),
      french('F03', infantry(3), HILL_FROM, { commanderId: 'vandamme' }),
      ...alliedCorps('miloradovich', HILL_INTO, ['A01', 'A02', 'A03'])
    ],
    { round: 2 }
  )
  firedLastRound(game, HILL_FROM, HILL_INTO)
  return game
}

function crowded() {
  const game = frenchTurn(
    [
      french('F01', artillery(), CENTRE, { facing: FLAT_INTO }),
      french('F02', artillery(), CENTRE, { facing: FLAT_INTO }),
      french('F03', artillery(), CENTRE, { facing: FLAT_FROM }),
      french('F04', infantry(3), CENTRE, { commanderId: 'st-hilaire', facing: WIDE_INTO }),
      french('F05', artillery(), CENTRE, { commanderId: 'st-hilaire', facing: WIDE_INTO }),
      french('F06', infantry(3), CENTRE, { commanderId: 'vandamme' }),
      french('F07', infantry(2), CENTRE, { commanderId: 'vandamme' }),
      french('F08', infantry(3), CENTRE, { commanderId: 'legrand', facing: 95 }),
      allied('A01', artillery(), FLAT_INTO, { facing: CENTRE }),
      ...alliedCorps('miloradovich', FLAT_INTO, ['A02', 'A03']),
      allied('A04', artillery(), FLAT_FROM, { facing: CENTRE }),
      ...alliedCorps('kollowrath', FLAT_FROM, ['A05', 'A06']),
      ...alliedCorps('prebyshevsky', WIDE_INTO, ['A07', 'A08', 'A09']),
      ...alliedCorps('langeron', 95, ['A10', 'A11'])
    ],
    { round: 3 }
  )
  game.arrange((state) => {
    const fired = (from, into, roundsAgo) => [String(approach(from, into)), state.round - roundsAgo]
    state.playerOf(Side.French).artilleryFire = Object.fromEntries([
      fired(CENTRE, FLAT_INTO, 1),
      fired(CENTRE, FLAT_FROM, 0),
      fired(CENTRE, WIDE_INTO, 1)
    ])
    state.limits.bombardedApproaches = [approach(CENTRE, FLAT_FROM)]
    state.playerOf(Side.Allied).artilleryFire = Object.fromEntries([fired(FLAT_INTO, CENTRE, 1), fired(FLAT_FROM, CENTRE, 1)])
  })
  return game
}

const bigBattle = [
  french('F01', infantry(3), ST_HILAIRE, { commanderId: 'st-hilaire', facing: WIDE_INTO }),
  french('F02', infantry(3), ST_HILAIRE, { commanderId: 'st-hilaire', facing: WIDE_INTO }),
  french('F03', infantry(2), ST_HILAIRE, { commanderId: 'st-hilaire' }),
  french('F04', cavalry(2), ST_HILAIRE, { commanderId: 'st-hilaire' }),
  french('F05', infantry(3), ST_HILAIRE, { commanderId: 'vandamme' }),
  allied('A01', infantry(2), WIDE_INTO, { commanderId: 'prebyshevsky', facing: ST_HILAIRE }),
  allied('A02', infantry(1), WIDE_INTO, { commanderId: 'prebyshevsky', facing: ST_HILAIRE }),
  allied('A03', infantry(2), WIDE_INTO, { commanderId: 'langeron', facing: 105 }),
  allied('A04', infantry(1), WIDE_INTO, { commanderId: 'langeron', facing: 105 }),
  allied('A05', infantry(1), WIDE_INTO, { commanderId: 'prebyshevsky' }),
  allied('A06', infantry(2), WIDE_INTO, { commanderId: 'prebyshevsky' }),
  allied('A07', artillery(), WIDE_INTO, { commanderId: 'prebyshevsky' })
]

// The blockers of 93 into 94 are destroyed in the fight, leaving the Allies to retreat.
function foughtToTheRetreat(act) {
  act(Side.French, ActionType.ThreatenAttack, { approach: approach(ST_HILAIRE, WIDE_INTO) })
  act(Side.French, ActionType.PressAttack)
  act(Side.Allied, ActionType.LeadDefense, { leaderIds: ['A01'] })
  act(Side.French, ActionType.DeclareAttack, {
    orders: [{ kind: CommandKind.Corps, commanderId: 'st-hilaire', unitIds: ['F01', 'F02', 'F03', 'F04'] }],
    wide: true,
    leaderIds: ['F01', 'F02']
  })
  act(Side.Allied, ActionType.CounterAttack, { unitIds: [] })
}

const SCENARIOS = {
  'artillery-pair-detached-on-a-wide-approach': () =>
    frenchTurn([
      french('F01', artillery(), ST_HILAIRE, { facing: WIDE_INTO }),
      french('F02', artillery(), ST_HILAIRE, { facing: WIDE_INTO }),
      ...alliedCorps('prebyshevsky', WIDE_INTO, ['A01', 'A02', 'A03'])
    ]),
  'artillery-pair-in-a-corps-on-a-wide-approach': () =>
    frenchTurn([
      french('F01', artillery(), ST_HILAIRE, { facing: WIDE_INTO, commanderId: 'st-hilaire' }),
      french('F02', artillery(), ST_HILAIRE, { facing: WIDE_INTO, commanderId: 'st-hilaire' }),
      french('F03', infantry(3), ST_HILAIRE, { facing: WIDE_INTO, commanderId: 'st-hilaire' }),
      ...alliedCorps('prebyshevsky', WIDE_INTO, ['A01', 'A02', 'A03'])
    ]),
  'artillery-pair-alone-in-a-corps-on-a-wide-approach': () =>
    frenchTurn([
      french('F01', artillery(), ST_HILAIRE, { facing: WIDE_INTO, commanderId: 'st-hilaire' }),
      french('F02', artillery(), ST_HILAIRE, { facing: WIDE_INTO, commanderId: 'st-hilaire' }),
      ...alliedCorps('prebyshevsky', WIDE_INTO, ['A01', 'A02', 'A03'])
    ]),
  'artillery-pair-on-a-narrow-approach': () =>
    frenchTurn([
      french('F01', artillery(), FLAT_FROM, { facing: FLAT_INTO }),
      french('F02', artillery(), FLAT_FROM, { facing: FLAT_INTO }),
      ...alliedBlockers
    ]),
  'bombardment-then-assault-across-one-approach': () =>
    frenchTurn([
      french('F01', artillery(), FLAT_FROM, { facing: FLAT_INTO }),
      french('F02', artillery(), FLAT_FROM, { facing: FLAT_INTO }),
      french('F03', infantry(3), FLAT_FROM, { commanderId: 'vandamme' }),
      french('F04', infantry(3), FLAT_FROM, { commanderId: 'vandamme' }),
      french('F05', infantry(2), FLAT_FROM, { commanderId: 'vandamme' }),
      ...alliedBlockers
    ]),
  'guns-that-fired-last-round': flatGuns,
  'guns-that-fired-last-round-from-a-hill': hillGuns,
  'guns-resting-on-a-crowded-front': crowded,
  'second-attack-after-a-repulse-or-feint': () =>
    frenchTurn([
      french('F01', infantry(2), ST_HILAIRE, { commanderId: 'st-hilaire' }),
      french('F02', infantry(2), ST_HILAIRE, { commanderId: 'st-hilaire' }),
      french('F03', infantry(3), ST_HILAIRE, { commanderId: 'vandamme' }),
      french('F04', infantry(2), ST_HILAIRE, { commanderId: 'vandamme' }),
      french('F05', infantry(3), FLANK, { commanderId: 'legrand' }),
      french('F06', infantry(2), FLANK, { commanderId: 'legrand' }),
      ...alliedCorps('prebyshevsky', WIDE_INTO, ['A01', 'A02', 'A03'], { facing: ST_HILAIRE })
    ]),
  'objective-stars-held': () =>
    frenchTurn(
      [
        french('F01', infantry(3), 126, { commanderId: 'lannes' }),
        french('F02', infantry(2), 126, { commanderId: 'lannes' }),
        french('F03', cavalry(3), 128, { commanderId: 'murat' }),
        french('F04', cavalry(2), 128, { commanderId: 'murat' }),
        ...alliedCorps('bagration', 62, ['A01', 'A02'])
      ],
      { round: 4 }
    ),
  // Murat can ride by road from 52 through 53 into 63, which Bagration's screen may give up, and end the turn still riding.
  'cavalry-still-riding-at-the-end-of-the-turn': () =>
    frenchTurn([
      french('F01', cavalry(3), 52, { commanderId: 'murat' }),
      french('F02', cavalry(2), 52, { commanderId: 'murat' }),
      allied('A01', cavalry(2), 63)
    ]),
  'big-battle-at-the-retreat': () => played(bigBattle, foughtToTheRetreat),
  'big-battle-after-the-retreat': () =>
    played(bigBattle, (act) => {
      foughtToTheRetreat(act)
      act(Side.Allied, ActionType.Retreat, {
        losses: { A03: 2, A05: 1, A06: 1 },
        destinations: { A04: 105, A06: 107, A07: 83 },
        kept: {}
      })
    }),
  'retreat-before-combat-with-retreat-losses': () =>
    played(
      [
        french('F01', infantry(3), ST_HILAIRE, { commanderId: 'st-hilaire', facing: WIDE_INTO }),
        french('F02', infantry(3), ST_HILAIRE, { commanderId: 'st-hilaire' }),
        french('F03', cavalry(2), ST_HILAIRE, { commanderId: 'st-hilaire' }),
        allied('A01', infantry(3), WIDE_INTO, { commanderId: 'prebyshevsky' }),
        allied('A02', infantry(2), WIDE_INTO, { commanderId: 'prebyshevsky' }),
        allied('A03', infantry(2), WIDE_INTO, { commanderId: 'langeron', facing: 105 }),
        allied('A04', infantry(1), WIDE_INTO, { commanderId: 'langeron', facing: 105 }),
        allied('A05', infantry(2), WIDE_INTO, { commanderId: 'prebyshevsky' }),
        allied('A06', infantry(1), WIDE_INTO, { commanderId: 'prebyshevsky' }),
        allied('A07', artillery(), WIDE_INTO, { commanderId: 'prebyshevsky' })
      ],
      (act) => {
        act(Side.French, ActionType.ThreatenAttack, { approach: approach(ST_HILAIRE, WIDE_INTO) })
        act(Side.Allied, ActionType.Retreat, {
          losses: { A01: 1, A03: 1, A04: 1, A06: 1 },
          destinations: { A01: 83, A02: 83, A03: 105, A05: 106, A07: 106 },
          kept: { prebyshevsky: 'A01' }
        })
      }
    )
}

/** The key fields of a position, by side as the golden has them, without the fields that are undefined. */
function keyFields(game) {
  const { state } = game
  const side = Object.fromEntries(state.players.map((player) => [player.playerId, player.side]))
  const bySide = (piece) => ({ ...piece, playerId: side[piece.playerId] })
  const byId = (a, b) => a.id.localeCompare(b.id)
  const fields = ['side', 'morale', 'moraleLost', 'artilleryFire', 'corpsCommandsUsed', 'independentCommandsUsed']
  const flags = ['heavyCavalryCommitted', 'guardCommitted', 'guardAttackForfeited']
  return JSON.parse(
    JSON.stringify({
      machineState: state.machineState,
      round: state.rounds.count,
      active: state.activePlayerIds.map((id) => side[id]),
      units: state.units.map(bySide).sort(byId),
      commanders: state.commanders.map(bySide).sort(byId),
      limits: state.limits,
      players: state.players
        .map((player) => Object.fromEntries([...fields, ...flags].map((key) => [key, player[key]])))
        .sort((a, b) => a.side.localeCompare(b.side)),
      actions: game.played.map((action) => action.type)
    })
  )
}

describe('the positions of the UI scenarios, built through the engine', () => {
  it('has a position for every golden entry', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(Object.keys(golden).sort())
  })

  it.each(Object.keys(SCENARIOS))('%s ends where the script leaves it', (slug) => {
    expect(keyFields(SCENARIOS[slug]())).toEqual(golden[slug])
  })
})

describe('what the scenarios are for (their README)', () => {
  const sequence = (game, orders, leaderIds, wide) => {
    const by = (side, type, payload) => game.act(type, game.playerOf(side), payload)
    return {
      by,
      threaten: (from, into) => by(Side.French, ActionType.ThreatenAttack, { approach: approach(from, into) }),
      stand: (...unitIds) => by(Side.Allied, ActionType.DeclareDefense, { unitIds }),
      press: () => {
        by(Side.French, ActionType.PressAttack)
        by(Side.Allied, ActionType.LeadDefense, { leaderIds: [] })
      },
      declare: (declaration = { orders, wide, leaderIds }) => by(Side.French, ActionType.DeclareAttack, declaration)
    }
  }
  const unitMove = (id) => ({ kind: CommandKind.Unit, unitIds: [id] })
  const pairedByUnitMoves = { orders: [unitMove('F01'), unitMove('F02')], wide: true, leaderIds: ['F01', 'F02'] }

  function pressedAcross(game, from, into, ...defenders) {
    const play = sequence(game)
    play.threaten(from, into)
    if (defenders.length > 0) play.stand(...defenders)
    play.press()
    return play
  }

  it('lets two detached batteries fire together across a wide approach, a Unit Move each', () => {
    const game = SCENARIOS['artillery-pair-detached-on-a-wide-approach']()
    pressedAcross(game, ST_HILAIRE, WIDE_INTO, 'A01', 'A02', 'A03').declare(pairedByUnitMoves)
    expect(game.state.attack.attackLeaderIds).toEqual(['F01', 'F02'])
    expect(game.state.attack.artilleryLed).toBe(true)
    expect(game.state.attack.wide).toBe(true)
  })

  it('lets a corps’ two batteries fire together by a Unit Move each, and a Detach Move of both', () => {
    for (const orders of [
      [unitMove('F01'), unitMove('F02')],
      [{ kind: CommandKind.Detach, commanderId: 'st-hilaire', unitIds: ['F01', 'F02'] }]
    ]) {
      const game = SCENARIOS['artillery-pair-in-a-corps-on-a-wide-approach']()
      pressedAcross(game, ST_HILAIRE, WIDE_INTO, 'A01', 'A02', 'A03').declare({ orders, wide: true, leaderIds: ['F01', 'F02'] })
      expect(game.state.attack.attackLeaderIds).toEqual(['F01', 'F02'])
    }
  })

  it('does not let a corps of only two batteries fire together, but lets one fire alone', () => {
    const together = [unitMove('F01'), unitMove('F02')]
    const refused = SCENARIOS['artillery-pair-alone-in-a-corps-on-a-wide-approach']()
    const play = pressedAcross(refused, ST_HILAIRE, WIDE_INTO, 'A01', 'A02', 'A03')
    expect(() => play.declare({ orders: together, wide: true, leaderIds: ['F01', 'F02'] })).toThrow(/cannot detach its last unit/)
    expect(() =>
      play.declare({
        orders: [{ kind: CommandKind.Detach, commanderId: 'st-hilaire', unitIds: ['F01', 'F02'] }],
        wide: true,
        leaderIds: ['F01', 'F02']
      })
    ).toThrow(/cannot detach its last unit/)
    play.declare({ orders: [unitMove('F01')], wide: true, leaderIds: ['F01'] })
    expect(refused.state.attack.attackLeaderIds).toEqual(['F01'])
  })

  it('lets only one unit lead across a narrow approach, so two batteries never fire together', () => {
    const game = SCENARIOS['artillery-pair-on-a-narrow-approach']()
    const play = pressedAcross(game, FLAT_FROM, FLAT_INTO, 'A01', 'A02', 'A03')
    expect(() => play.declare({ ...pairedByUnitMoves, wide: false })).toThrow()
    play.declare({ orders: [unitMove('F01')], wide: false, leaderIds: ['F01'] })
    expect(game.state.attack?.attackLeaderIds ?? ['F01']).toEqual(['F01'])
  })

  it('bars the second battery after a bombardment across the same approach, not an assault', () => {
    const game = SCENARIOS['bombardment-then-assault-across-one-approach']()
    const first = pressedAcross(game, FLAT_FROM, FLAT_INTO, 'A01', 'A02', 'A03')
    first.declare({ orders: [unitMove('F01')], wide: false, leaderIds: ['F01'] })
    first.by(Side.Allied, ActionType.AssignLosses, { allocation: { A01: 1 } })
    expect(game.state.limits.bombardedApproaches).toEqual([approach(FLAT_FROM, FLAT_INTO)])
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(artilleryMayFire(game.hydrated, game.playerOf(Side.French), approach(FLAT_FROM, FLAT_INTO))).toBe(false)

    const second = pressedAcross(game, FLAT_FROM, FLAT_INTO, 'A01', 'A02', 'A03')
    expect(() => second.declare({ orders: [unitMove('F02')], wide: false, leaderIds: ['F02'] })).toThrow(/Artillery may not lead/)
    second.declare({
      orders: [{ kind: CommandKind.Corps, commanderId: 'vandamme', unitIds: ['F03', 'F04'] }],
      wide: false,
      leaderIds: ['F03']
    })
    expect(game.state.attack.attackLeaderIds).toEqual(['F03'])
  })

  it('bars guns that fired last round across a flat approach but not down from a hill', () => {
    const flat = flatGuns()
    const hill = hillGuns()
    expect(artilleryMayFire(flat.hydrated, flat.playerOf(Side.French), approach(FLAT_FROM, FLAT_INTO))).toBe(false)
    expect(artilleryMayFire(hill.hydrated, hill.playerOf(Side.French), approach(HILL_FROM, HILL_INTO))).toBe(true)
    expect(restingArtillery(flat.hydrated)).toEqual([
      { attackApproach: approach(FLAT_FROM, FLAT_INTO), playerId: flat.playerOf(Side.French), ready: flat.hydrated.round + 1 }
    ])
    expect(restingArtillery(hill.hydrated)).toEqual([])
  })

  it('tags the approaches each army’s guns rest on, on a crowded front', () => {
    const game = crowded()
    const resting = restingArtillery(game.hydrated)
    const of = (side) => resting.filter((guns) => guns.playerId === game.playerOf(side)).map((guns) => guns.attackApproach)
    expect(of(Side.French).sort()).toEqual(
      [approach(CENTRE, FLAT_INTO), approach(CENTRE, FLAT_FROM), approach(CENTRE, WIDE_INTO)].sort()
    )
    expect(of(Side.Allied).sort()).toEqual([approach(FLAT_INTO, CENTRE), approach(FLAT_FROM, CENTRE)].sort())
  })

  it('closes the approach for the turn after a repulse, leaving the others open', () => {
    const game = SCENARIOS['second-attack-after-a-repulse-or-feint']()
    const play = pressedAcross(game, ST_HILAIRE, WIDE_INTO)
    play.declare({
      orders: [{ kind: CommandKind.Corps, commanderId: 'st-hilaire', unitIds: ['F01', 'F02'] }],
      wide: true,
      leaderIds: []
    })
    play.by(Side.Allied, ActionType.CounterAttack, { unitIds: [] })
    play.by(Side.French, ActionType.Regroup, { keep: { 'st-hilaire': 'F01' } })
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(game.state.limits.closedApproaches).toEqual([approach(ST_HILAIRE, WIDE_INTO)])
    expect(() => play.threaten(ST_HILAIRE, WIDE_INTO)).toThrow(/No further attack/)
    play.threaten(FLANK, WIDE_INTO)
    expect(game.state.attack.attackApproach).toBe(approach(FLANK, WIDE_INTO))
  })

  it('shows the stars each army holds, cavalry holding none', () => {
    const game = SCENARIOS['objective-stars-held']()
    const holds = (side) => objectiveHolds(game.hydrated, game.playerOf(side)).filter(({ locales }) => locales.length > 0)
    expect(holds(Side.French).map(({ star, locales }) => [star, locales.map((l) => l.locale)])).toEqual([
      ['Red', [126]],
      ['Black', [126]]
    ])
    expect(holds(Side.Allied).map(({ star, locales }) => [star, locales.map((l) => l.locale)])).toEqual([['Blue', [62]]])
  })

  it('ends the turn with Murat still riding, and shows his blocks to the Allies as their turn opens', () => {
    const game = SCENARIOS['cavalry-still-riding-at-the-end-of-the-turn']()
    const play = sequence(game)
    const murat = { kind: CommandKind.Corps, commanderId: 'murat', unitIds: ['F01', 'F02'] }
    play.threaten(53, 63)
    play.by(Side.Allied, ActionType.Retreat, { losses: {}, destinations: { A01: 64 }, kept: {} })
    play.by(Side.French, ActionType.Occupy, { orders: [{ ...murat, road: [53] }] })
    expect(game.state.roadMarch).toBeDefined()
    play.by(Side.French, ActionType.EndTurn)
    expect(game.state.machineState).toBe(MachineState.RideRevealed)
    expect(game.state.revealedRide.unitIds).toEqual(['F01', 'F02'])
    expect(game.hydrated.unit('F01').shown).toEqual(cavalry(3))
    play.by(Side.Allied, ActionType.AcknowledgeReveal)
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(game.hydrated.unit('F01').shown).toBeUndefined()
  })

  it('leaves the Allies at the retreat after the blockers are destroyed, and the French in 94 after it', () => {
    const at = SCENARIOS['big-battle-at-the-retreat']()
    expect(at.state.activePlayerIds).toEqual([at.playerOf(Side.Allied)])
    expect(at.state.attack.defenderStepsLost).toBeGreaterThan(0)
    const after = SCENARIOS['big-battle-after-the-retreat']()
    expect(after.hydrated.commander('st-hilaire').position).toEqual({ locale: WIDE_INTO })
    expect(after.state.attack).toBeUndefined()
  })

  it('leaves the French to move into the locale the Allies gave up, paid for with retreat losses', () => {
    const game = SCENARIOS['retreat-before-combat-with-retreat-losses']()
    expect(game.state.machineState).toBe(MachineState.Occupying)
    expect(game.played.at(-1).metadata).toMatchObject({ beforeCombat: true, fromLocale: WIDE_INTO })
    expect(game.played.at(-1).metadata.losses.length).toBeGreaterThan(0)
  })
})
