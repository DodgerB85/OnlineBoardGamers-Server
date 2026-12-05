// withArmyDisplays (the shim for saves made before the display existed) is not ported: every state here has one.

export function facesOfArmy(units, playerId) {
  const army = units.filter((unit) => unit.playerId === playerId)
  const faces = army.flatMap((unit) => (unit.face ? [{ ...unit.face }] : []))
  return faces.length === army.length ? faces : undefined
}
