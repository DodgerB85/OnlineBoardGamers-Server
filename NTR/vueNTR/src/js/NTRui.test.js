import { describe, expect, it } from 'vitest'
import { ActionType, applyAction, Game, MachineState, createGame, Side } from './engine/index.js'
import { frenchTurn, infantry, cavalry } from './engine/harness.js'
import { BATTLE_FROM, BATTLE_INTO } from './engine/battles.js'
import { AUSTERLITZ } from './engine/austerlitz.js'
import { suggestedDeployment } from './engine/suggestedDeployment.js'
import { initialDraft, deploymentOf, moveTargets, threatTargets, previewAction, emptySelection, stepKey, errorText, defaultRetreat, attackerGroups, attackCommand, CommandKind } from './NTRui.js'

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
    expect(previewAction(game.state, { type: ActionType.Retreat, playerId: allied, ...plan }).ok).toBe(true)
    game.act(ActionType.Retreat, allied, plan)
    expect(game.state.machineState).toBe(MachineState.Occupying)
    const [group] = attackerGroups(game.state, true)
    const command = attackCommand(game.state, group.unitIds, undefined, true)
    expect(command.orders).toBeDefined()
    expect(previewAction(game.state, { type: ActionType.Occupy, playerId: french, orders: command.orders }).ok).toBe(true)
  })
})
