// Ported from justinkwaugh/tabletop games/napoleons-triumph/src/definition/actions.ts @97c318af, MIT License, Copyright (c) 2025 Justin Waugh
// PlaceBid, PassBid and ChooseSide are not ported.
export const ActionType = {
  DeployArmy: 'DeployArmy',
  Move: 'Move',
  Attach: 'Attach',
  ThreatenAttack: 'ThreatenAttack',
  DeclareDefense: 'DeclareDefense',
  DeclareFeint: 'DeclareFeint',
  PressAttack: 'PressAttack',
  LeadDefense: 'LeadDefense',
  DeclareAttack: 'DeclareAttack',
  CounterAttack: 'CounterAttack',
  AssignLosses: 'AssignLosses',
  Regroup: 'Regroup',
  Advance: 'Advance',
  Retreat: 'Retreat',
  Occupy: 'Occupy',
  EndTurn: 'EndTurn',
  AcknowledgeReveal: 'AcknowledgeReveal',
  StayInReserve: 'StayInReserve'
}
