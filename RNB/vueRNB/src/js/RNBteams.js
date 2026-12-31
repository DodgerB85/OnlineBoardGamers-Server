/**
 * Team game helpers (RNB, optional SO_TEAM_GAME starting option).
 * Every helper preserves normal-game behaviour when team mode is off.
 */
import { useModelStore } from "../stores/RNBstore.js"
import * as rf from "./RNBreference.js"

export function isTeamGame() {
	const store = useModelStore()
	return !!store.gameOptions.useTeams && Array.isArray(store.teamNumbers) && store.teamNumbers.length === store.players.length && store.players.length > 1
}

export function teamOf(seat) {
	const store = useModelStore()
	if (seat === undefined || seat === null || seat < 0) return -1
	if (!isTeamGame()) return seat
	const team = store.teamNumbers[seat]
	return team === undefined || team === null || team < 0 ? seat : team
}

export function isSameTeam(a, b) {
	if (a === undefined || b === undefined || a === null || b === null) return false
	if (a < 0 || b < 0) return a === b
	if (!isTeamGame()) return a === b
	return teamOf(a) === teamOf(b)
}

export function teamNumbersList() {
	const store = useModelStore()
	if (!isTeamGame()) return store.players.map((_p, idx) => idx)
	return [...new Set(store.teamNumbers.filter((t) => Number.isInteger(t) && t >= 0))].sort((a, b) => a - b)
}

export function teamMembers(teamNumber) {
	const store = useModelStore()
	if (!isTeamGame()) return teamNumber >= 0 && teamNumber < store.players.length ? [teamNumber] : []
	const members = []
	for (let i = 0; i < store.players.length; i++) if (store.teamNumbers[i] === teamNumber) members.push(i)
	return members
}

export function leaderOfTeam(teamNumber) {
	const members = teamMembers(teamNumber)
	return members.length > 0 ? members[0] : teamNumber
}

export function leaderSeat(seat) {
	if (!isTeamGame() || seat < 0) return seat
	return leaderOfTeam(teamOf(seat))
}

export function teammateOf(seat) {
	if (!isTeamGame() || seat < 0) return -1
	const team = teamOf(seat)
	return teamMembers(team).find((member) => member !== seat) ?? -1
}

export function isTeamActive(teamNumber) {
	const members = teamMembers(teamNumber)
	return members.some((seat) => !isSeatInactive(seat))
}

export function allUnitSeats() {
	const store = useModelStore()
	if (!isTeamGame()) return store.players.map((_p, idx) => idx)
	return teamNumbersList()
		.filter((team) => isTeamActive(team))
		.map((team) => leaderOfTeam(team))
}

export function unitCount() {
	return allUnitSeats().length
}

export function expandTeamOrder(unitOrder) {
	if (!isTeamGame()) return [...unitOrder]
	const expanded = []
	const seenTeams = new Set()
	for (const unit of unitOrder) {
		const team = teamOf(unit)
		if (seenTeams.has(team) || !isTeamActive(team)) continue
		seenTeams.add(team)
		for (const member of teamMembers(team)) expanded.push(member)
	}
	return expanded
}

export function teamOrderFromPlayerOrder(order) {
	if (!isTeamGame()) return [...order]
	const units = []
	const seen = new Set()
	for (const seat of order) {
		const team = teamOf(seat)
		if (team < 0 || seen.has(team)) continue
		seen.add(team)
		units.push(leaderOfTeam(team))
	}
	return units
}

export function isTeamUnitPhase(phase) {
	return rf.ALL_PHASE_CONFLICTS.includes(phase)
}

export function isSeatInactive(seat) {
	const store = useModelStore()
	if (seat < 0 || seat >= store.players.length) return true
	return store.players[seat].displayName === rf.BOT_NAME
}

/** The turn-order seat `pov` acts for. Teams decide on conflict simultaneously, so any undecided team may answer. */
export function activeSeatFor(pov) {
	const { phase, turnOrder } = useModelStore().gameflow
	if (isTeamGame() && rf.PHASE_CONFLICT_DECISIONS.includes(phase) && turnOrder.some((seat) => isSameTeam(seat, pov))) return leaderSeat(pov)
	return turnOrder[0]
}

/** Can `pov` legally act as the active turn-order seat in this phase? */
export function canPovPlayActive(pov, activeSeat, phase) {
	if (!isTeamGame()) return pov === activeSeat
	const store = useModelStore()
	if (pov < 0 || pov >= store.players.length) return false
	if (activeSeat === undefined || activeSeat === null || activeSeat < 0 || activeSeat >= store.players.length) return false
	if (isTeamUnitPhase(phase)) return teamOf(pov) === teamOf(activeSeat)
	if (pov === activeSeat) return true
	return isSeatInactive(activeSeat) && teammateOf(activeSeat) === pov
}

export function actingSeatForPov(pov, phase) {
	const store = useModelStore()
	const active = store.gameflow.turnOrder[0]
	if (active !== undefined && canPovPlayActive(pov, active, phase)) return active
	return pov
}

function hasMemberActedInPhaseThisTurn(seat, phase) {
	const store = useModelStore()
	for (let i = store.history.length - 1; i >= 0; i--) {
		const entry = store.history[i]
		if (entry[0] === rf.HIST_NEW_TURN) return false
		if (entry[1] !== seat) continue
		if (entry[0] === rf.HIST_STACK_ACTIONS && entry[3] && entry[3][0] === phase) return true
		if (entry[0] === rf.HIST_NO_PRODUCTION_ACTIONS && rf.PHASE_PRODUCTIONS.includes(phase)) return true
		if (entry[0] === rf.HIST_NO_MOVEMENT_ACTIONS && rf.PHASE_MOVEMENTS.includes(phase)) return true
		if (entry[0] === rf.HIST_NO_BUILDING_ACTIONS && rf.PHASE_BUILDINGS.includes(phase)) return true
		if (entry[0] === rf.HIST_NO_WONDER_ACTIONS && rf.PHASE_WONDERS.includes(phase)) return true
	}
	return false
}

export function hasTeammateActedInPhaseThisTurn(seat, phase) {
	if (!isTeamGame()) return false
	const teammate = teammateOf(seat)
	return teammate !== -1 && hasMemberActedInPhaseThisTurn(teammate, phase)
}

/** Reset moved markers at the start of a team turn, but not between its two members. */
export function shouldResetMovedMarkers(activeSeat, phase) {
	if (!isTeamGame()) return true
	if (!rf.MAIN_PHASES.includes(phase)) return true
	return !hasTeammateActedInPhaseThisTurn(activeSeat, phase)
}

export function isMemberDoneThisPhase(seat, phase) {
	return hasMemberActedInPhaseThisTurn(seat, phase)
}

export function teamLetter(teamNumber) {
	return String.fromCharCode(65 + Math.max(0, teamNumber))
}

export function teamLabel(teamNumber) {
	return `Team ${teamLetter(teamNumber)}`
}

function rawPlayerName(seat) {
	const store = useModelStore()
	const player = store.players[seat]
	if (!player) return ""
	return player.displayName === rf.BOT_NAME ? player.name : player.displayName || player.name
}

/** Display name with the team letter, e.g. "Alice (A)" in team games. */
export function playerLabel(seat) {
	const base = rawPlayerName(seat)
	if (!base || !isTeamGame() || seat < 0) return base
	return `${base} (${teamLetter(teamOf(seat))})`
}

export function teamMemberNames(teamNumber) {
	return teamMembers(teamNumber).map(rawPlayerName).filter(Boolean)
}

export function teamNameWithMembers(teamNumber) {
	const names = teamMemberNames(teamNumber)
	return names.length > 0 ? `${teamLabel(teamNumber)} (${names.join(" & ")})` : teamLabel(teamNumber)
}

/** Walls: a wall is usable by its owner, every teammate, and everyone for neutral walls. */
export function wallAllowsPlayer(wallOwner, playerIndex) {
	if (wallOwner === -1) return true
	if (!isTeamGame()) return wallOwner === playerIndex
	return isSameTeam(wallOwner, playerIndex)
}

export function wallBlocksPlayer(wallOwner, playerIndex) {
	if (wallOwner === -1) return false
	if (!isTeamGame()) return wallOwner !== playerIndex
	return !isSameTeam(wallOwner, playerIndex)
}

export function wallIsOwnOrTeam(wallOwner, playerIndex) {
	if (wallOwner === -1) return false
	if (!isTeamGame()) return wallOwner === playerIndex
	return isSameTeam(wallOwner, playerIndex)
}

/** Shared research: learning a technology unlocks it for the whole team. */
export function grantResearch(playerIndex, researchIdx) {
	const store = useModelStore()
	const seats = isTeamGame() ? teamMembers(teamOf(playerIndex)) : [playerIndex]
	for (const seat of seats) {
		if (store.players[seat]) store.players[seat].RnD[researchIdx] = 1
	}
}

/** Compact team state for exportRNBmodel: [teamNumbers, movedResourcePairs, movedTransporterIDs]. */
export function buildTeamExportTail(forGameOver) {
	if (!isTeamGame()) return undefined
	const teamNumbers = storeTeamNumbers()
	const store = useModelStore()
	if (forGameOver) {
		const finalOrder = store.gameflow.phase === rf.PHASE_GAME_OVER && Array.isArray(store.gameflow.fullTurnOrder) ? [...store.gameflow.fullTurnOrder] : []
		return finalOrder.length > 0 ? [teamNumbers, finalOrder] : [teamNumbers]
	}
	const movedResources = []
	for (const res of store.ALL_RESOURCES) {
		if (res.movedTransporterID !== -1 && res.movedTransporterID !== undefined && res.movedTransporterID !== null) movedResources.push(res.id, res.movedTransporterID)
	}
	const movedTransporters = []
	for (const transporter of store.ALL_TRANSPORTERS) {
		if (transporter.movedThisTurn) movedTransporters.push(transporter.id)
	}
	return [teamNumbers, movedResources, movedTransporters]
}

function storeTeamNumbers() {
	const store = useModelStore()
	return store.players.map((_player, idx) => teamOf(idx))
}

export function importTeamRoster(inputModel) {
	const store = useModelStore()
	if (!store.gameOptions.useTeams) {
		store.teamNumbers.splice(0)
		return
	}
	const tail = inputModel && inputModel[8]
	if (Array.isArray(tail) && Array.isArray(tail[0])) {
		store.teamNumbers.splice(0)
		store.teamNumbers.push(...tail[0])
		return
	}
	// No tail (older/corrupt team save): seed from the server roster when available.
	const fallback = typeof window !== "undefined" && window.initData && Array.isArray(window.initData.teamNumbers) ? window.initData.teamNumbers : []
	if (fallback.length === store.players.length && fallback.every((t) => t >= 0)) {
		store.teamNumbers.splice(0)
		store.teamNumbers.push(...fallback)
	} else {
		store.teamNumbers.splice(0)
		for (let i = 0; i < store.players.length; i++) store.teamNumbers.push(Math.floor(i / 2))
	}
}

export function restoreTeamMovedLocks(inputModel) {
	if (!isTeamGame()) return
	const tail = inputModel && inputModel[8]
	if (!Array.isArray(tail)) return
	const store = useModelStore()
	const movedResources = Array.isArray(tail[1]) ? tail[1] : []
	for (let i = 0; i + 1 < movedResources.length; i += 2) {
		const res = store.ALL_RESOURCES[movedResources[i]]
		if (res) res.movedTransporterID = movedResources[i + 1]
	}
	const movedTransporters = Array.isArray(tail[2]) ? tail[2] : []
	for (const id of movedTransporters) {
		const transporter = store.ALL_TRANSPORTERS[id]
		if (transporter) transporter.movedThisTurn = true
	}
}
