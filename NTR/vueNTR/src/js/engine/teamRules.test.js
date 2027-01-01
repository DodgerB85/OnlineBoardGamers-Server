import { describe, expect, it } from 'vitest'
import { ActionType } from './actions.js'
import { MachineState } from './states.js'
import { Side } from './pieces.js'
import { TeamRules, activeTeamSeat, assertTeamOrder } from './teamRules.js'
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
