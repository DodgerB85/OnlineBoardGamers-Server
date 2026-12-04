// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/definition/states.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// Bidding and ChoosingSide are not ported (sides are fixed by seat).
export const MachineState = {
  AlliedSetup: 'AlliedSetup',
  FrenchSetup: 'FrenchSetup',
  Commanding: 'Commanding',
  RideRevealed: 'RideRevealed',
  EndingRide: 'EndingRide',
  DefenseResponse: 'DefenseResponse',
  FeintDecision: 'FeintDecision',
  DefenseDeclaration: 'DefenseDeclaration',
  AttackDeclaration: 'AttackDeclaration',
  CounterAttackDecision: 'CounterAttackDecision',
  ResolvingAttack: 'ResolvingAttack',
  Retreating: 'Retreating',
  Occupying: 'Occupying',
  EndOfGame: 'EndOfGame'
}
