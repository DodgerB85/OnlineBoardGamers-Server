// NTRreference.js - Constants shared by the client; the rules live in ./engine

export const SIDE_ALLIED = "ALLIED"
export const SIDE_FRENCH = "FRENCH"

// The server's turn/phase columns: whose side is up, or over
export const PHASE_ALLIED_TURN = 0
export const PHASE_FRENCH_TURN = 1
export const PHASE_GAME_OVER = 2

// startingMap.scenario slug (see NTR/NTRconstants.py SCENARIO_SLUGS) -> engine Scenario
export const SCENARIO_ENGINE = { dec_01: "December1", dec_02: "December2" }

// Shared starting option (Lobby/sharedFunctions/constants.py): one user plays both seats
export const SO_TRAINING_GAME = 102

export const SAVE_VERSION = 2
