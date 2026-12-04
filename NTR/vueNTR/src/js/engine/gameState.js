// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/gameState.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// The game state is plain JSON:
//   {scenario, santon (always false), machineState, activePlayerIds, players[], turnPlayerId, rounds: {count, open}, units[], commanders[],
//    frenchReinforcementsEntered, limits, attack?, roadMarch?, revealedRide?, victory?, result?, winningPlayerIds, rng}
// `Game` is the Hydrated class of tabletop made plain: new Game(state) deep-copies the state, the methods read and mutate that copy,
// game.dehydrate() gives plain state back. A rule function that takes `state` takes a Game.
import { AUSTERLITZ } from './austerlitz.js'
import {
  FAILED_GUARD_ATTACK_PENALTY,
  GUARD_COMMITMENT_PENALTY,
  HEAVY_CAVALRY_COMMITMENT_PENALTY,
  isGuard,
  isHeavyCavalry,
  opposingSide,
  reducedFace,
  sameFace
} from './pieces.js'
import { roundDefinition } from './timeTrack.js'
import { MoralePenaltyKind } from './attackTypes.js'
import { assert, assertExists } from './legality.js'
import { nextRandom } from './rng.js'
import { wearDownLoss } from './playerState.js'
import { faceOf, inReserve, isOnMap, samePosition } from './units.js'

export const VictoryKind = { Decisive: 'Decisive', Marginal: 'Marginal' }

/**
 * limits: closedApproaches (rule 11: no further attack crosses an approach where one was feinted or repulsed this turn),
 * bombardedApproaches (a second attack across an approach artillery fired over may not be led by artillery),
 * stormedLocales (only the attackers enter a locale won in combat this turn),
 * marchedLocales (rule 10: no other unit uses a reserve a corps of two or more units marched into).
 */
export function emptyTurnLimits() {
  return { closedApproaches: [], bombardedApproaches: [], stormedLocales: [], marchedLocales: [] }
}

export class Game {
  constructor(state) {
    Object.assign(this, structuredClone(state))
    // Set by an action that shows its player an enemy block or otherwise cannot be taken back; not part of the state.
    Object.defineProperty(this, 'revealed', { value: false, writable: true, enumerable: false })
  }

  dehydrate() {
    return JSON.parse(JSON.stringify(this))
  }

  /** A float in [0, 1) from the generator kept in the state. */
  random() {
    return nextRandom(this.rng)
  }

  get map() {
    return AUSTERLITZ
  }

  get roundInProgress() {
    return this.rounds.open
  }

  get round() {
    assert(this.rounds.open, 'No round is in progress')
    return this.rounds.count - 1
  }

  get currentRound() {
    return roundDefinition(this.scenario, this.round)
  }

  getPlayerState(playerId) {
    return assertExists(
      this.players.find((player) => player.playerId === playerId),
      `Unknown player ${playerId}`
    )
  }

  sideOf(playerId) {
    return assertExists(this.getPlayerState(playerId).side, `Player ${playerId} has no side yet`)
  }

  playerOf(side) {
    return assertExists(
      this.players.find((candidate) => candidate.side === side),
      `No player commands the ${side} army`
    )
  }

  opponentOf(playerId) {
    return this.playerOf(opposingSide(this.sideOf(playerId)))
  }

  unit(id) {
    return assertExists(
      this.units.find((candidate) => candidate.id === id),
      `Unknown unit ${id}`
    )
  }

  /** Rule 11: the cavalry whose move by road is still open. */
  riders() {
    return (this.roadMarch?.unitIds ?? []).map((id) => this.unit(id))
  }

  findUnit(id) {
    return this.units.find((candidate) => candidate.id === id)
  }

  commander(id) {
    return assertExists(
      this.commanders.find((candidate) => candidate.id === id),
      `Unknown commander ${id}`
    )
  }

  unitsOf(playerId) {
    return this.units.filter((unit) => unit.playerId === playerId)
  }

  commandersOf(playerId) {
    return this.commanders.filter((commander) => commander.playerId === playerId)
  }

  corpsUnits(commanderId) {
    return this.units.filter((unit) => unit.commanderId === commanderId)
  }

  unitsIn(locale, playerId) {
    return this.units.filter(
      (unit) => unit.position?.locale === locale && (playerId === undefined || unit.playerId === playerId)
    )
  }

  commandersIn(locale, playerId) {
    return this.commanders.filter(
      (commander) =>
        commander.position?.locale === locale && (playerId === undefined || commander.playerId === playerId)
    )
  }

  unitsAt(position, playerId) {
    return this.units.filter(
      (unit) => samePosition(unit.position, position) && (playerId === undefined || unit.playerId === playerId)
    )
  }

  commandersAt(position, playerId) {
    return this.commanders.filter(
      (commander) =>
        samePosition(commander.position, position) && (playerId === undefined || commander.playerId === playerId)
    )
  }

  occupantOf(locale) {
    return (
      this.units.find((unit) => unit.position?.locale === locale)?.playerId ??
      this.commanders.find((commander) => commander.position?.locale === locale)?.playerId
    )
  }

  isEnemyOccupied(locale, playerId) {
    const occupant = this.occupantOf(locale)
    return occupant !== undefined && occupant !== playerId
  }

  freeCapacity(locale, playerId, leaving = []) {
    const present = this.unitsIn(locale, playerId).filter((unit) => !leaving.includes(unit.id))
    return this.map.locale(locale).capacity - present.length
  }

  /** Enemy corps of two or more units in a locale (rule 10, road movement). */
  largeCorpsCommander(locale, playerId) {
    return this.commandersIn(locale, playerId).find((commander) => this.corpsUnits(commander.id).length >= 2)
  }

  unitsHiddenFrom(playerId) {
    return this.units.filter((unit) => unit.playerId !== playerId && unit.shown === undefined)
  }

  reveal(unit) {
    unit.shown = { ...faceOf(unit) }
  }

  revealAll(units) {
    for (const unit of units) {
      this.reveal(unit)
    }
  }

  setFace(unit, face) {
    unit.face = face
    if (unit.shown) {
      unit.shown = { ...face }
    }
  }

  wearDown(player, points) {
    const lost = wearDownLoss(player, points)
    player.morale -= lost
    player.moraleLost += lost
    return lost
  }

  /** Rule 15: the first use of heavy cavalry or of the Guard costs its army morale. */
  commit(unit) {
    const player = this.getPlayerState(unit.playerId)
    const { playerId } = player
    const face = faceOf(unit)
    const penalties = []
    if (isHeavyCavalry(face) && !player.heavyCavalryCommitted) {
      player.heavyCavalryCommitted = true
      penalties.push({
        playerId,
        kind: MoralePenaltyKind.HeavyCavalryCommitted,
        moraleLost: this.wearDown(player, HEAVY_CAVALRY_COMMITMENT_PENALTY)
      })
    }
    if (isGuard(face) && !player.guardCommitted) {
      player.guardCommitted = true
      penalties.push({
        playerId,
        kind: MoralePenaltyKind.GuardCommitted,
        moraleLost: this.wearDown(player, GUARD_COMMITMENT_PENALTY)
      })
    }
    return penalties
  }

  /** Rule 15: the caller commits the unit before it takes the loss. */
  takeLoss(unit, steps) {
    assert(steps > 0, 'A loss must remove at least one step')
    const before = faceOf(unit)
    const taken = Math.min(steps, before.strength)
    const after = reducedFace(before, taken)
    this.updateArmyDisplay(unit.playerId, before, after)
    if (after) {
      this.setFace(unit, after)
    } else {
      this.eliminate(unit)
    }
    return { unitId: unit.id, steps: taken, eliminated: !after, face: before }
  }

  updateArmyDisplay(playerId, before, after) {
    const display = this.getPlayerState(playerId).armyDisplay
    assertExists(display, `The army display of ${playerId} is not set`)
    const index = display.findIndex((face) => sameFace(face, before))
    assert(index >= 0, `The army display of ${playerId} has no unit like the one that took a loss`)
    if (after) {
      display.splice(index, 1, { ...after })
    } else {
      display.splice(index, 1)
    }
  }

  eliminate(unit) {
    this.units = this.units.filter((candidate) => candidate.id !== unit.id)
    const commanderId = unit.commanderId
    if (commanderId !== undefined && this.corpsUnits(commanderId).length === 0) {
      const commander = this.commander(commanderId)
      commander.eliminated = true
      commander.position = undefined
    }
  }

  /** Rule 13: a loss from an artillery-led attack cannot be the one that breaks an army. */
  loseMorale(playerId, points, fromArtillery = false) {
    const player = this.getPlayerState(playerId)
    if (player.morale - points >= 1 || fromArtillery) {
      return this.wearDown(player, points)
    }
    const lost = player.morale
    player.moraleLost += lost
    player.morale = 0
    return lost
  }

  failGuardAttack(playerId) {
    this.getPlayerState(playerId).guardAttackForfeited = true
    return {
      playerId,
      kind: MoralePenaltyKind.GuardAttackDefeated,
      moraleLost: this.loseMorale(playerId, FAILED_GUARD_ATTACK_PENALTY)
    }
  }

  isDemoralized(playerId) {
    return this.getPlayerState(playerId).morale <= 0
  }

  detach(unit) {
    unit.commanderId = undefined
  }

  /** Rules 11 and 12: a corps beaten back or retreating keeps only one of the units that were in it. */
  detachAllBut(kept, corps) {
    for (const unit of corps) {
      if (unit !== kept) {
        this.detach(unit)
      }
    }
  }

  place(pieces, position) {
    for (const piece of pieces) {
      piece.position = { ...position }
    }
  }

  piecesOnMap(playerId) {
    return [...this.unitsOf(playerId), ...this.commandersOf(playerId)].filter(isOnMap)
  }

  blockers(approach, playerId) {
    const locale = this.map.approach(approach).locale
    return this.unitsAt({ locale, approach }, playerId)
  }

  reserveUnits(locale, playerId) {
    return this.unitsIn(locale, playerId).filter((unit) => unit.position !== undefined && inReserve(unit.position))
  }
}
