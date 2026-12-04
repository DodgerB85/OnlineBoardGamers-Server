// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/playerState.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// A player is {playerId, side, morale, moraleLost, corpsCommandsUsed, independentCommandsUsed, heavyCavalryCommitted, guardCommitted,
// guardAttackForfeited, armyDisplay, artilleryFire}. moraleLost counts points lost so far, for the night recovery (rule 14);
// armyDisplay is the army's units face-up on its display (rule 6, step 5), public to both players;
// artilleryFire maps an attack approach to the last round this army's artillery led an attack from it (rule 11, step 5).

export function newPlayerState(playerId) {
  return {
    playerId,
    morale: 0,
    moraleLost: 0,
    corpsCommandsUsed: 0,
    independentCommandsUsed: 0,
    heavyCavalryCommitted: false,
    guardCommitted: false,
    guardAttackForfeited: false,
    artilleryFire: {}
  }
}

/** Rule 13: morale worn down never falls below one, so it cannot break the army. */
export function wearDownLoss(player, points) {
  return Math.min(points, player.morale - 1)
}
