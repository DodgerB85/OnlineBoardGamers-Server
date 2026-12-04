// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/actions/{attackEnd,lossRecord}.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh

/** The public record of an attack, kept by the action that ended it: the game state no longer has the attack once it is over. */
export function endedAttackOf(attack, state) {
  const ended = structuredClone(attack)
  for (const key of ['attackPlan', 'defensePlan', 'awaits', 'orders', 'pending', 'lossesSettled']) {
    delete ended[key]
  }
  const demoralizedId = [attack.attackerId, attack.defenderId].find((playerId) => state.isDemoralized(playerId))
  return demoralizedId === undefined ? ended : { ...ended, demoralizedId }
}

/** The metadata of a combat action: losses, penalties and, once known, the result. endedAttack is added by the performer wrapper. */
export function combatMetadata(outcome, initialResult, account) {
  return {
    losses: outcome?.losses ?? [],
    penalties: outcome?.penalties ?? [],
    initialResult,
    account,
    finalResult: outcome?.finalResult,
    attackerWon: outcome?.attackerWon,
    loserId: outcome?.morale?.loserId,
    moraleLost: outcome?.morale?.moraleLost,
    demoralizedId: outcome?.morale?.demoralizedId
  }
}

/** The public record of the attack an action ended, if it ended one. */
export function attackEndedBy(action) {
  return action?.metadata?.endedAttack
}
