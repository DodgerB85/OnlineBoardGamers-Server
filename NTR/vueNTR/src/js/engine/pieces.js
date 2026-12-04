// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/components/pieces.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Faces are plain {type, strength, guard?}; typebox schemas are gone.

export const Side = { French: 'French', Allied: 'Allied' }

export function opposingSide(side) {
  return side === Side.French ? Side.Allied : Side.French
}

export const UnitType = { Infantry: 'Infantry', Cavalry: 'Cavalry', Artillery: 'Artillery' }

const ELITE_STRENGTH = 3

export function isGuard(face) {
  return face.guard === true
}

export function isHeavyCavalry(face) {
  return face.type === UnitType.Cavalry && face.strength === ELITE_STRENGTH
}

export function sameFace(a, b) {
  return a.type === b.type && a.strength === b.strength && isGuard(a) === isGuard(b)
}

/** Designer ruling: Guard infantry that takes a loss becomes ordinary infantry. */
export function reducedFace(face, losses) {
  const strength = face.strength - losses
  return strength > 0 ? { type: face.type, strength } : undefined
}

function faces(count, type, strength, guard) {
  return Array.from({ length: count }, () => (guard ? { type, strength, guard } : { type, strength }))
}

export const STARTING_ARMIES = {
  [Side.French]: [
    ...faces(3, UnitType.Artillery, 1),
    ...faces(5, UnitType.Cavalry, 2),
    ...faces(3, UnitType.Cavalry, 3),
    ...faces(16, UnitType.Infantry, 2),
    ...faces(7, UnitType.Infantry, 3),
    ...faces(2, UnitType.Infantry, 3, true)
  ],
  [Side.Allied]: [
    ...faces(4, UnitType.Artillery, 1),
    ...faces(3, UnitType.Cavalry, 1),
    ...faces(6, UnitType.Cavalry, 2),
    ...faces(2, UnitType.Cavalry, 3),
    ...faces(2, UnitType.Infantry, 1),
    ...faces(19, UnitType.Infantry, 2),
    ...faces(5, UnitType.Infantry, 3),
    ...faces(3, UnitType.Infantry, 3, true)
  ]
}

const UNIT_ID_PREFIX = { [Side.French]: 'F', [Side.Allied]: 'A' }

export function unitId(side, index) {
  return `${UNIT_ID_PREFIX[side]}${String(index + 1).padStart(2, '0')}`
}

export const MAX_CORPS_UNITS = 8

function commander(id, name, side, minimumUnits, reinforcement) {
  return reinforcement ? { id, name, side, minimumUnits, reinforcement } : { id, name, side, minimumUnits }
}

export const COMMANDERS = [
  commander('bernadotte', 'Bernadotte', Side.French, 4, true),
  commander('bessieres', 'Bessières', Side.French, 4),
  commander('davout', 'Davout', Side.French, 4, true),
  commander('lannes', 'Lannes', Side.French, 4),
  commander('legrand', 'Legrand', Side.French, 3),
  commander('murat', 'Murat', Side.French, 4),
  commander('st-hilaire', 'St. Hilaire', Side.French, 3),
  commander('vandamme', 'Vandamme', Side.French, 3),
  commander('bagration', 'Bagration', Side.Allied, 4),
  commander('constantine', 'Constantine', Side.Allied, 4),
  commander('dokhturov', 'Dokhturov', Side.Allied, 4),
  commander('kienmayer', 'Kienmayer', Side.Allied, 3),
  commander('kollowrath', 'Kollowrath', Side.Allied, 3),
  commander('langeron', 'Langeron', Side.Allied, 4),
  commander('liechtenstein', 'Liechtenstein', Side.Allied, 4),
  commander('miloradovich', 'Miloradovich', Side.Allied, 3),
  commander('prebyshevsky', 'Prebyshevsky', Side.Allied, 4)
]

export function commanderDefinition(id) {
  const definition = COMMANDERS.find((candidate) => candidate.id === id)
  if (!definition) {
    throw Error(`Unknown commander ${id}`)
  }
  return definition
}

export function commandersOf(side) {
  return COMMANDERS.filter((candidate) => candidate.side === side)
}

export const STARTING_MORALE = { [Side.French]: 23, [Side.Allied]: 27 }

export const INDEPENDENT_COMMANDS = { [Side.French]: 4, [Side.Allied]: 3 }

export const ALLIED_CORPS_COMMAND_LIMIT = 5
export const FRENCH_REINFORCEMENT_MORALE = 4
export const HEAVY_CAVALRY_COMMITMENT_PENALTY = 2
export const GUARD_COMMITMENT_PENALTY = 4
export const FAILED_GUARD_ATTACK_PENALTY = 3
