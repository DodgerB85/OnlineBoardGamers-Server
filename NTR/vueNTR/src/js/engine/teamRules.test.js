import { describe, expect, it } from 'vitest'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { Side } from './pieces.js'
import { TeamRules, activeTeamSeat, assertTeamOrder, canSeatCommandCommander, canSeatCommandUnit } from './teamRules.js'
import { TestGame, arrangeBattlefield, infantry } from './harness.js'
import { suggestedDeployment } from './suggestedDeployment.js'
import { AUSTERLITZ } from './austerlitz.js'

function teamGame() {
  return new TestGame({ teamSize: 2, teamRules: TeamRules.Full })
}

describe('full rule 19 team command', () => {
  it('assigns every commander to a teammate and starts with the senior seat only', () => {
    const game = teamGame()
    expect(game.state.teamRules).toBe('full')
    expect(game.state.teamPlay.members[Side.Allied]).toEqual([0, 1])
    expect(game.state.teamPlay.members[Side.French]).toEqual([2, 3])
    expect(Object.keys(game.state.teamPlay.assignments)).toHaveLength(17)
    expect(activeTeamSeat(game.state)).toBe(0)
  })

  it('takes sub-turns in seniority order without ending the side turn early', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    expect(game.state.machineState).toBe(MachineState.FrenchSetup)
    expect(activeTeamSeat(game.state)).toBe(2)
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(activeTeamSeat(game.state)).toBe(0)
    expect(() => game.act(ActionType.EndTurn, allied, { seat: 1 })).toThrow(/teammate/)
    game.act(ActionType.EndTurn, allied, { seat: 0 })
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(game.state.turnPlayerId).toBe(allied)
    expect(activeTeamSeat(game.state)).toBe(1)
    game.act(ActionType.EndTurn, allied, { seat: 1 })
    expect(game.state.turnPlayerId).toBe(french)
    expect(activeTeamSeat(game.state)).toBe(2)
  })

  it('refuses a corps command for another teammate and allows the owner', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    const commanderId = 'langeron'
    const owner = game.state.teamPlay.assignments[commanderId]
    const otherSeat = owner === 0 ? 1 : 0
    const units = game.hydrated.corpsUnits(commanderId).map((unit) => unit.id)
    const order = { kind: 'Corps', commanderId, unitIds: units }
    expect(() => assertTeamOrder(game.hydrated, owner, order)).not.toThrow()
    expect(() => assertTeamOrder(game.hydrated, otherSeat, order)).toThrow(/another teammate/)
    const unit = game.state.units.find((candidate) => candidate.commanderId === commanderId)
    expect(() => assertTeamOrder(game.hydrated, owner, { kind: 'Unit', unitIds: [unit.id] })).not.toThrow()
    expect(() => assertTeamOrder(game.hydrated, owner === 0 ? 3 : 2, { kind: 'Unit', unitIds: [unit.id] })).toThrow(/closest commander/)
  })

  it('gives the defender response to the teammate nearest the defending locale', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    game.act(ActionType.EndTurn, allied, { seat: 0 })
    game.act(ActionType.EndTurn, allied, { seat: 1 })
    expect(activeTeamSeat(game.state)).toBe(2)
    arrangeBattlefield(game, [
      { id: 'F-unit', side: Side.French, face: infantry(2), locale: 95, commanderId: 'davout' },
      { id: 'A-unit', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'langeron' },
    ])
    const approach = AUSTERLITZ.approachBetween(95, 108).id
    game.act(ActionType.ThreatenAttack, french, { seat: 2, approach })
    expect(game.state.attack.attackerSeat).toBe(2)
    expect(activeTeamSeat(game.state)).toBe(1)
    expect(() => game.act(ActionType.DeclareDefense, allied, { seat: 0, unitIds: ['A-unit'] })).toThrow(/teammate/)
    game.act(ActionType.DeclareDefense, allied, { seat: 1, unitIds: ['A-unit'] })
    expect(game.state.machineState).toBe(MachineState.FeintDecision)
    expect(activeTeamSeat(game.state)).toBe(2)
    game.act(ActionType.PressAttack, french, { seat: 2 })
    expect(activeTeamSeat(game.state)).toBe(1)
  })

  it('switches to the defender and back through the attack, refusal and retreat steps', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    game.act(ActionType.EndTurn, allied, { seat: 0 })
    game.act(ActionType.EndTurn, allied, { seat: 1 })
    arrangeBattlefield(game, [
      { id: 'F-unit', side: Side.French, face: infantry(3), locale: 95, commanderId: 'davout' },
      { id: 'A-unit', side: Side.Allied, face: infantry(3), locale: 108, commanderId: 'langeron' },
    ])
    const approach = AUSTERLITZ.approachBetween(95, 108).id
    game.act(ActionType.ThreatenAttack, french, { seat: 2, approach })
    expect(activeTeamSeat(game.state)).toBe(1)
    game.act(ActionType.DeclareDefense, allied, { seat: 1, unitIds: ['A-unit'] })
    expect(activeTeamSeat(game.state)).toBe(2)
    game.act(ActionType.PressAttack, french, { seat: 2 })
    expect(activeTeamSeat(game.state)).toBe(1)
    game.act(ActionType.LeadDefense, allied, { seat: 1, leaderIds: ['A-unit'] })
    expect(activeTeamSeat(game.state)).toBe(2)
    expect(() =>
      game.act(ActionType.DeclareAttack, french, {
        seat: 2,
        orders: [
          { kind: 'Corps', commanderId: 'davout', unitIds: ['F-unit'] },
          { kind: 'Corps', commanderId: 'lannes', unitIds: [] },
        ],
        wide: false,
        leaderIds: ['F-unit'],
      })
    ).toThrow(/another teammate/)
    game.act(ActionType.DeclareAttack, french, {
      seat: 2,
      orders: [{ kind: 'Corps', commanderId: 'davout', unitIds: ['F-unit'] }],
      wide: false,
      leaderIds: ['F-unit'],
    })
    expect(game.state.machineState).toBe(MachineState.Retreating)
    expect(activeTeamSeat(game.state)).toBe(1)
    expect(() =>
      game.act(ActionType.Retreat, allied, { seat: 0, losses: {}, destinations: {}, kept: {} })
    ).toThrow(/teammate/)
    const destination = AUSTERLITZ.passableApproachesOf(108).map((approach) => approach.neighbour).find((locale) => locale !== 95)
    game.act(ActionType.Retreat, allied, { seat: 1, losses: {}, destinations: { 'A-unit': destination }, kept: {} })
    expect(game.state.machineState).toBe(MachineState.Commanding)
    expect(activeTeamSeat(game.state)).toBe(2)
    expect(game.hydrated.unit('A-unit').position.locale).toBe(destination)
  })

  it('gives a defended position handled by two teammates to the senior defender', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    game.act(ActionType.EndTurn, allied, { seat: 0 })
    game.act(ActionType.EndTurn, allied, { seat: 1 })
    arrangeBattlefield(game, [
      { id: 'F-unit', side: Side.French, face: infantry(3), locale: 95, commanderId: 'davout' },
      { id: 'A-one', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'bagration' },
      { id: 'A-two', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'langeron' },
    ])
    const approach = AUSTERLITZ.approachBetween(95, 108).id
    game.act(ActionType.ThreatenAttack, french, { seat: 2, approach })
    expect(activeTeamSeat(game.state)).toBe(0)
    game.act(ActionType.DeclareDefense, allied, { seat: 0, unitIds: ['A-one', 'A-two'] })
    game.act(ActionType.PressAttack, french, { seat: 2 })
    expect(activeTeamSeat(game.state)).toBe(0)
  })

  it('assigns 3- and 4-player teams to the right seats', () => {
    for (const size of [3, 4]) {
      const game = new TestGame({ teamSize: size, teamRules: TeamRules.Full })
      expect(game.state.teamPlay.members[Side.Allied]).toEqual(Array.from({ length: size }, (_, index) => index))
      expect(game.state.teamPlay.members[Side.French]).toEqual(Array.from({ length: size }, (_, index) => size + index))
      expect(Object.keys(game.state.teamPlay.assignments)).toHaveLength(17)
      for (const commander of game.state.commanders) {
        const owner = game.state.teamPlay.assignments[commander.id]
        const side = commander.playerId === game.playerOf(Side.French) ? Side.French : Side.Allied
        expect(game.state.teamPlay.members[side]).toContain(owner)
      }
    }
  })

  it('resets seniority at the start of each side turn across rounds', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    const end = (seat) => game.act(ActionType.EndTurn, game.state.turnPlayerId, { seat })
    for (const round of [1, 2]) {
      expect(game.state.rounds.count).toBe(round)
      expect(activeTeamSeat(game.state)).toBe(0)
      end(0)
      expect(activeTeamSeat(game.state)).toBe(1)
      end(1)
      expect(activeTeamSeat(game.state)).toBe(2)
      end(2)
      expect(activeTeamSeat(game.state)).toBe(3)
      end(3)
    }
    expect(game.state.rounds.count).toBe(3)
    expect(activeTeamSeat(game.state)).toBe(0)
  })

  it('tells the UI which commanders and detached units each seat may command', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    expect(canSeatCommandCommander(game.state, 2, 'davout')).toBe(true)
    expect(canSeatCommandCommander(game.state, 3, 'davout')).toBe(false)
    expect(canSeatCommandCommander(game.state, 0, 'bagration')).toBe(true)
    expect(canSeatCommandCommander(game.state, 1, 'bagration')).toBe(false)
    const detachedId = game.state.units.find((unit) => unit.playerId === french && unit.commanderId === 'davout').id
    game.arrange((state) => {
      const unit = state.unit(detachedId)
      state.detach(unit)
      unit.position = { locale: 72 }
      state.commander('davout').position = { locale: 72 }
      state.commander('lannes').position = { locale: 73 }
    })
    expect(canSeatCommandUnit(game.state, 2, game.state.units.find((unit) => unit.id === detachedId))).toBe(true)
    expect(canSeatCommandUnit(game.state, 3, game.state.units.find((unit) => unit.id === detachedId))).toBe(false)
    game.arrange((state) => {
      state.commander('davout').position = { locale: 75 }
      state.commander('lannes').position = { locale: 72 }
    })
    expect(canSeatCommandUnit(game.state, 3, game.state.units.find((unit) => unit.id === detachedId))).toBe(true)
    expect(canSeatCommandUnit(game.state, 2, game.state.units.find((unit) => unit.id === detachedId))).toBe(false)
  })

  it('allows an attack plan only from a commander the acting teammate owns', () => {
    const game = teamGame()
    const allied = game.playerOf(Side.Allied)
    const french = game.playerOf(Side.French)
    game.act(ActionType.DeployArmy, allied, { seat: 0, deployment: suggestedDeployment(game.hydrated, Side.Allied) })
    game.act(ActionType.DeployArmy, french, { seat: 2, deployment: suggestedDeployment(game.hydrated, Side.French) })
    game.act(ActionType.EndTurn, allied, { seat: 0 })
    game.act(ActionType.EndTurn, allied, { seat: 1 })
    arrangeBattlefield(game, [
      { id: 'F-unit', side: Side.French, face: infantry(2), locale: 95, commanderId: 'davout' },
      { id: 'A-unit', side: Side.Allied, face: infantry(2), locale: 108, commanderId: 'langeron' },
    ])
    const approach = AUSTERLITZ.approachBetween(95, 108).id
    const other = { kind: 'Corps', commanderId: 'lannes', unitIds: [] }
    expect(() => game.act(ActionType.ThreatenAttack, french, { seat: 2, approach, plan: other })).toThrow(/another teammate/)
    game.act(ActionType.ThreatenAttack, french, {
      seat: 2,
      approach,
      plan: { kind: 'Corps', commanderId: 'davout', unitIds: ['F-unit'] },
    })
    expect(game.state.attack.attackerSeat).toBe(2)
  })
})
