// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/model/armyDisplay.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// withArmyDisplays (the shim for tabletop saves made before the display existed) is not ported: every state here has one.

export function facesOfArmy(units, playerId) {
  const army = units.filter((unit) => unit.playerId === playerId)
  const faces = army.flatMap((unit) => (unit.face ? [{ ...unit.face }] : []))
  return faces.length === army.length ? faces : undefined
}
