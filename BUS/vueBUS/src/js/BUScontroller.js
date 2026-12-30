import * as rf from "./BUSreference.js"
import * as funcs from "./BUSfuncs.js"
import * as pitts from "./BUSpitts.js"
import * as Bot from "./BUSbot"
import * as IO from "../backend/BUS_IO"
import * as model from "./BUSmodel"
import * as view from "./BUSview.js"

import { useModelStore } from "../stores/BUSstore.js"
import { usePersonalStore } from "../stores/BUSpersonal.js"

import i18n from "../i18n"

// The action area row which each of these phases resolves
const PHASE_ACTIONS = {
	[rf.PHASE_LINE_EXPANSION]: 0,
	[rf.PHASE_ADD_BUS]: 1,
	[rf.PHASE_ADD_PAX]: 2,
	[rf.PHASE_ADD_BLDGS]: 3,
	[rf.PHASE_VROM]: 5,
}

// The history entry which a player's turn creates in each phase
export const PHASE_HISTORY_TYPES = {
	[rf.PHASE_SETUP_BLDGS]: rf.HIST_ADD_BLDG,
	[rf.PHASE_SETUP_LINES]: rf.HIST_ADD_LINE,
	[rf.PHASE_CHOOSE_ACTIONS]: rf.HIST_CHOOSE_ACTION,
	[rf.PHASE_LINE_EXPANSION]: rf.HIST_ADD_LINE,
	[rf.PHASE_ADD_PAX]: rf.HIST_ADD_PAX,
	[rf.PHASE_ADD_BLDGS]: rf.HIST_ADD_BLDG,
	[rf.PHASE_ALTER_TIME]: rf.HIST_ALTER_TIME,
	[rf.PHASE_VROM]: rf.HIST_VROM,
}

export function canPlayerVrom(forceCheck) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!forceCheck) {
		if (store.context.remainingVroms === 0) return false
		if (store.gameflow.phase !== rf.PHASE_VROM) return false
	}

	const player = currentPlayerObj()

	// Pittsburgh map: use network traversal to check if passengers can reach buildings
	if (personal.selectedBoard === rf.BOARD_PITTS) {
		// forceCheck callers (skipPlayersUnableToVrom, and the post-move checks) run before
		// startPlayerTurn has set up the eligible list for the current player,
		// so refresh it here or every player gets wrongly skipped
		if (forceCheck) setupPlayerVromPitts()
		if (getPaxJunctionsPitts(player).length === 0) return cannotVrom(1, "actionArea.noPassengersOrDesignersNetwork")
		if (store.context.eligibleJunctionsToVromPitts.length === 0) return cannotVrom(2, "actionArea.noPassengerReach")
		return true
	}

	// Other boards: use simple hasPax/hasBuilding logic
	const hasPax = player.playerJunctions.some((junction) => store.junctions[junction][rf.paxIdx] > 0)
	if (!hasPax) return cannotVrom(1, "actionArea.noPassengersNetwork")
	const hasBuilding = player.playerJunctions.some((junction) => store.junctions[junction].slice(0, -1).includes(store.desiredBuilding))
	if (!hasBuilding) return cannotVrom(2, "actionArea.noDesiredBuildingsNetwork")
	return true
}

// Reasons: 1 - no passengers in the network, 2 - no building they can go to
function cannotVrom(reason, message) {
	const store = useModelStore()
	store.context.turnEndingErrorMessage = i18n.global.t(message)
	// Moves have several items, so if the last entry has a single item then the reason has already been added
	const lastEntry = store.context.historyObj[store.context.historyObj.length - 1]
	if (lastEntry?.length !== 1) store.context.historyObj.push([reason])
	return false
}

// Pittsburgh: all junctions in the player's network with passengers (or Splotter Designers)
function getPaxJunctionsPitts(player) {
	const store = useModelStore()
	const designerJunctions = [store.jeroenStatus, store.jorisStatus].map(pitts.getDesignerStatusJunction)
	return model.getConnectedJunctions(player, player.playerJunctions).filter((junction) => store.junctions[junction][rf.paxIdx] > 0 || designerJunctions.includes(junction))
}

// Pittsburgh: set up the junctions from which a passenger can reach a building of the desired type
function setupPlayerVromPitts() {
	const store = useModelStore()
	const player = currentPlayerObj()
	store.context.eligibleJunctionsToVromPitts = getPaxJunctionsPitts(player).filter((junction) => canReachBuildingFromJunction(junction, player, store))
}

// Can the given token at startJunction reach a building of the desired type (Pittsburgh-aware)?
// `tokenIdx` is undefined for the any-token check (used to build the eligible-junction list),
// `null` for a passenger (no designer special rides), or the designer index for that designer's special rides
export function canReachBuildingFromJunction(startJunction, player, store, tokenIdx) {
	const personal = usePersonalStore()

	// Splotter Designer special rides (Pittsburgh):
	// - a designer on one of your junctions can ride to their matching convention-centre spot when that
	//   destination type is currently desired, as long as they have not yet attended the Splotter Con;
	//   they stay parked on their convention pub/office spot like a delivered passenger
	// - after attending the Splotter Con, a designer only travels back to the Airport during a later
	//   Vrroooomm! action, when the desired type matches theirs (Jeroen - pubs, Joris - offices) and a
	//   bus route to the Airport exists; they no longer make regular building deliveries
	// - passengers and designers who have not attended the Con only highlight when a regular
	//   (non convention-centre) desired building is in the network; when the convention centre is the
	//   only desired stop, only the matching designer who has not yet visited it is an option
	if (personal.selectedBoard === rf.BOARD_PITTS) {
		const jeroenHere = pitts.getDesignerStatusJunction(store.jeroenStatus) === startJunction && store.jeroenStatus !== rf.DESIGNER_REMOVED
		const jorisHere = pitts.getDesignerStatusJunction(store.jorisStatus) === startJunction && store.jorisStatus !== rf.DESIGNER_REMOVED
		const jeroenAllowed = tokenIdx === undefined || tokenIdx === rf.DESIGNER_JEROEN
		const jorisAllowed = tokenIdx === undefined || tokenIdx === rf.DESIGNER_JORIS
		const jeroenAttendedHere = jeroenHere && pitts.hasDesignerAttendedCon(store.jeroenStatus)
		const jorisAttendedHere = jorisHere && pitts.hasDesignerAttendedCon(store.jorisStatus)
		if (jeroenAllowed && jeroenHere && !jeroenAttendedHere && store.desiredBuilding === rf.DESIGNER_JEROEN_BUILDING_TYPE && reachableByBus(startJunction, rf.PITTS_CONVENTION_JUNCTION, player, store)) return true
		if (jorisAllowed && jorisHere && !jorisAttendedHere && store.desiredBuilding === rf.DESIGNER_JORIS_BUILDING_TYPE && reachableByBus(startJunction, rf.PITTS_CONVENTION_JUNCTION, player, store)) return true
		// Returning to the Netherlands: only after attending the Splotter Con, with the matching desired type,
		// can a designer be transported back to the Airport, following the normal passenger transport rules
		if (jeroenAllowed && jeroenAttendedHere && store.desiredBuilding === rf.DESIGNER_JEROEN_BUILDING_TYPE && reachableByBus(startJunction, rf.PITTS_AIRPORT_JUNCTION, player, store)) return true
		if (jorisAllowed && jorisAttendedHere && store.desiredBuilding === rf.DESIGNER_JORIS_BUILDING_TYPE && reachableByBus(startJunction, rf.PITTS_AIRPORT_JUNCTION, player, store)) return true
		// Regular buildings are for passengers and for designers still visiting Pittsburgh; a designer
		// who has attended the Con only has the Airport ride left
		const hasPax = store.junctions[startJunction][rf.paxIdx] > 0
		let regularAllowed
		if (tokenIdx === null) regularAllowed = hasPax
		else if (tokenIdx === rf.DESIGNER_JEROEN) regularAllowed = jeroenHere && !jeroenAttendedHere
		else if (tokenIdx === rf.DESIGNER_JORIS) regularAllowed = jorisHere && !jorisAttendedHere
		else regularAllowed = hasPax || (jeroenHere && !jeroenAttendedHere) || (jorisHere && !jorisAttendedHere)
		if (!regularAllowed) return false
		if (!playerHasRegularDesiredBuilding(player, store)) return false
	}

	return reachableByBus(startJunction, null, player, store)
}

// BFS reachability over the player's bus lines (and placed bridges joined to the network on the
// Pittsburgh map); success when `targetJunction` is reached (or, when none is given, when a junction
// with an empty spot of the desired building type is reached)
function reachableByBus(startJunction, targetJunction, player, store) {
	const visited = new Set()
	const junctionsToVisit = [startJunction]

	while (junctionsToVisit.length > 0) {
		const currentJunction = junctionsToVisit.shift()

		if (visited.has(currentJunction)) continue
		visited.add(currentJunction)

		if (currentJunction === targetJunction) return true

		// When no specific target, check if this junction has the desired building with space
		if (targetJunction === null) {
			for (let j = 0; j < store.junctions[currentJunction].length - 1; j++) {
				if (store.junctions[currentJunction][j] === store.desiredBuilding && store.junctions[currentJunction][j] < 10) {
					return true
				}
			}
		}

		// Get all lines around this junction that the player has built
		const linesAroundJunction = view.getLinesAroundJunction(currentJunction)

		for (const lineID of linesAroundJunction) {
			const junctionsAtEnd = view.getJunctionsAtEndOfLine(lineID)
			const otherJunction = junctionsAtEnd[0] === currentJunction ? junctionsAtEnd[1] : junctionsAtEnd[0]

			// Check if this player has built this line, or if it's a Pittsburgh bridge (which any player can use)
			const canUseLine = store.lines[lineID].includes(player.colour) || store.bridges.includes(lineID)

			// Check if movement is allowed (respect one-way streets)
			if (canUseLine && canTravelOnLine(currentJunction, otherJunction)) junctionsToVisit.push(otherJunction)
		}
	}

	return false
}

// Is targetJunction reachable from startJunction via the player's lines (one-way aware)?
export function isJunctionReachableFrom(startJunction, targetJunction, player, store) {
	return reachableByBus(startJunction, targetJunction, player, store)
}

// Does the player's network contain a regular (non convention-centre) building of the desired type?
// Convention-centre/airport spots stay empty (0) until occupied, so bare `desiredBuilding` values only match real buildings
function playerHasRegularDesiredBuilding(player, store) {
	const networkJunctions = model.getConnectedJunctions(player, player.playerJunctions)
	for (const junction of networkJunctions) {
		for (let j = 0; j < store.junctions[junction].length - 1; j++) {
			if (store.junctions[junction][j] === store.desiredBuilding) return true
		}
	}
	return false
}

function canTravelOnLine(fromJunction, toJunction) {
	const personal = usePersonalStore()

	// Only apply one-way restrictions on Pittsburgh map
	if (personal.selectedBoard !== rf.BOARD_PITTS) {
		return true
	}

	// Check if this line is a one-way street
	for (let i = 0; i < rf.PITTS_ONE_WAY_JUNCTION_IDS.length; i++) {
		const oneWay = rf.PITTS_ONE_WAY_JUNCTION_IDS[i]
		if (oneWay[0] === fromJunction && oneWay[1] === toJunction) {
			// This is the allowed direction
			return true
		}
		if (oneWay[0] === toJunction && oneWay[1] === fromJunction) {
			// This is the reverse direction - not allowed
			return false
		}
	}

	// Not a one-way street, movement is allowed
	return true
}

export function currentPlayerIndex() {
	const store = useModelStore()
	if (store.gameflow.turnOrder.length > 0) return store.gameflow.turnOrder[0]
	else {
		alert("CPI() Error")
		return 0
	}
}

export function currentPlayerObj() {
	const store = useModelStore()
	if (store.gameflow.turnOrder.length > 0) return store.players[store.gameflow.turnOrder[0]]
	else {
		if (!store.topMenuViews.generatingReplay && !store.topMenuViews.showReplay && store.gameflow.phase !== rf.PHASE_SETUP_BLDGS && store.gameflow.phase !== rf.PHASE_GAME_OVER && store.gameflow.gameEnded === 0) alert("CP() Error")
		return 0
	}
}

export function currentPlayerCanPass() {
	const store = useModelStore()
	//if (context.actionChosen) return false
	if (store.gameflow.phase !== rf.PHASE_CHOOSE_ACTIONS) return false
	let takenActions = 0
	for (let i = 0; i < store.actionAreaData.length; i++) {
		for (let j = 0; j < store.actionAreaData[i].length; j++) {
			if (store.actionAreaData[i][j] === currentPlayerObj().colour) takenActions++
			if (takenActions >= 2) return true
		}
	}
	if (currentPlayerObj().remainingActions === 0) return true
	return false
}

export function getPlayerByColour(colour) {
	const store = useModelStore()
	return store.players.find((players) => players.colour === colour)
}

export function getPlayerIndexFromColour(colour) {
	const store = useModelStore()
	return store.players.findIndex((player) => player.colour === colour)
}

// The players who chose this phase's action, in the order their turns resolve
function getPlayersForPhase() {
	const store = useModelStore()
	return store.actionAreaData[PHASE_ACTIONS[store.gameflow.phase]].filter((colour) => colour !== -1).map(getPlayerIndexFromColour)
}

export function canSkipPhase() {
	const store = useModelStore()
	return store.gameflow.phase in PHASE_ACTIONS && getPlayersForPhase().length === 0
}

export function setPhaseTurnOrder() {
	const store = useModelStore()
	store.gameflow.turnOrder = getPlayersForPhase()
	store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
}

// Lines are placed in turn order and then back in reverse. The last player places both of theirs in one turn, eg 1,2,3,4,3,2,1
export function setSetupLinesTurnOrder() {
	const store = useModelStore()
	const { fullTurnOrder } = store.gameflow
	store.gameflow.turnOrder = [...fullTurnOrder, ...[...fullTurnOrder].reverse().slice(1)]
}

export function startPlayerTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	//alert('start')
	if (!personal.canPlay()) return
	// SHOULD ONLY BE HERE IF YOU CAN ACTUALLY PLAY

	// Setup Bldgs
	if (store.gameflow.phase === rf.PHASE_SETUP_BLDGS) store.context.buildingsLeftToPlace = 2
	// Setup Lines
	else if (store.gameflow.phase === rf.PHASE_SETUP_LINES) {
		store.context.linesLeftToPlace = 1 //+ 90
		if (store.gameflow.turnOrder.length === store.players.length) store.context.linesLeftToPlace = 2
	}
	// Choose Actions
	// Line Expansion
	else if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) {
		store.context.linesLeftToPlace = getPlacementsLeft()
	}
	// Add Pax
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX) {
		store.context.passengersLeftToPlace = getPassengersLeft()
		if (!isAnyoneLeftToPlace(store.context.passengersLeftToPlace)) store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noMorePassengers")
	}
	// Add Bldgs
	else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
		store.context.buildingsLeftToPlace = getPlacementsLeft()
	}
	// VROM
	else if (store.gameflow.phase === rf.PHASE_VROM) {
		store.context.remainingVroms = currentPlayerObj().buses
		if (personal.selectedBoard === rf.BOARD_PITTS) setupPlayerVromPitts()
	}

	// Save Reset
	store.turnResetData = funcs.exportBUSmodel(false, true)
}

// Line markers or buildings the current player can place - players later in the turn order can place more
function getPlacementsLeft() {
	const store = useModelStore()
	const bonus = store.gameflow.phase === rf.PHASE_LINE_EXPANSION && store.players.length === 5 ? 1 : 0
	return model.maxBuses() - store.gameflow.turnOrder.length + 1 + bonus
}

// Passengers the current player can place - players earlier in the turn order can place more
function getPassengersLeft() {
	const store = useModelStore()
	return model.maxBuses() - (store.gameflow.fullActionTurnOrder.length - store.gameflow.turnOrder.length)
}

function skipPlayersUnableToPlace() {
	const store = useModelStore()
	while (store.gameflow.turnOrder.length > 0 && getPlacementsLeft() <= 0) {
		model.addHistory(PHASE_HISTORY_TYPES[store.gameflow.phase], currentPlayerIndex(), [])
		store.gameflow.turnOrder.shift()
	}
}

// Pittsburgh: Splotter Designers can still be placed once the passengers have run out
function isAnyoneLeftToPlace(passengersLeft) {
	const store = useModelStore()
	const personal = usePersonalStore()
	return store.remainingPassengers > 0 || (personal.selectedBoard === rf.BOARD_PITTS && pitts.canStillPlaceDesigner(passengersLeft))
}

function skipPlayersUnableToAddPax() {
	const store = useModelStore()
	while (store.gameflow.turnOrder.length > 0) {
		const passengersLeft = getPassengersLeft()
		if (passengersLeft <= 0) model.addHistory(rf.HIST_ADD_PAX, currentPlayerIndex(), [])
		// -1 shows that there are no passengers left to add
		else if (!isAnyoneLeftToPlace(passengersLeft)) model.addHistory(rf.HIST_ADD_PAX, currentPlayerIndex(), [-1])
		else return
		store.gameflow.turnOrder.shift()
	}
}

function skipPlayersUnableToVrom() {
	const store = useModelStore()
	// Everyone has at least one bus, so remainingVroms > 0
	while (store.gameflow.turnOrder.length > 0 && !canPlayerVrom(true)) {
		model.addHistory(rf.HIST_VROM, currentPlayerIndex(), [...store.context.historyObj])
		store.resetVarsOnTurnEnd()
		store.gameflow.turnOrder.shift()
	}
}

export function endPlayerChooseActionTurn() {
	const store = useModelStore()
	const player = currentPlayerIndex()
	// If action chosen, rotate the turn order
	if (store.context.actionChosen) {
		model.addHistory(rf.HIST_CHOOSE_ACTION, player, [...store.context.historyObj])
		store.gameflow.turnOrder.push(player)
	}
	// Else player has passed, so remove
	else model.addHistory(rf.HIST_CHOOSE_ACTION, player, [10])
	store.gameflow.turnOrder.shift()
	store.resetVarsOnTurnEnd()

	Bot.actionAnyBotMooves()

	// Skip any players who are passing the rest of the phase, or who have used up their actions
	while (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS && store.gameflow.turnOrder.length > 0) {
		const nextPlayer = currentPlayerObj()
		if (nextPlayer.passActionsFlag) model.addHistory(rf.HIST_CHOOSE_ACTION, currentPlayerIndex(), [11])
		else if (nextPlayer.remainingActions > 0) break
		nextPlayer.passActionsFlag = false
		store.gameflow.turnOrder.shift()
	}

	if (store.gameflow.turnOrder.length === 0) endCurrentPhase()
	IO.saveGame(true)
}

export function endPlayerTurn() {
	const store = useModelStore()
	// history: [.., [HIST_ACTION, PLAYER_ID, TIMESTAMP, [PARAMS]], ... ]
	model.addHistory(PHASE_HISTORY_TYPES[store.gameflow.phase], currentPlayerIndex(), [...store.context.historyObj])
	store.resetVarsOnTurnEnd()
	store.gameflow.turnOrder.shift()

	if (store.gameflow.phase === rf.PHASE_ADD_PAX) skipPlayersUnableToAddPax()
	else if (store.gameflow.phase === rf.PHASE_VROM) skipPlayersUnableToVrom()

	// Taking the last time stone ends the game immediately
	if (store.remainingTimeStones === 0) model.endGame(1)
	else if (store.gameflow.turnOrder.length === 0) endCurrentPhase()
	else Bot.actionAnyBotMooves()
	IO.saveGame(true)
} // End Player Turn

export function endCurrentPhase() {
	const store = useModelStore()
	// The game may have just ended while skipping players
	if (store.gameflow.gameEnded > 0) return

	// DO END PHASE STUFF
	if (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS) {
		for (let i = 0; i < store.players.length; i++) store.players[i].passActionsFlag = false
	}

	// Skip phases that no one has chosen
	do {
		store.gameflow.phase++
		if (store.gameflow.phase > rf.PHASE_CHANGE_START_PLAYER) store.gameflow.phase = rf.PHASE_CHOOSE_ACTIONS
	} while (canSkipPhase())

	// SETUP NEW PHASE
	if (store.gameflow.phase === rf.PHASE_SETUP_LINES) setSetupLinesTurnOrder()
	// Phase choose actions
	else if (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS) {
		store.gameflow.turn++
		model.addHistory(rf.HIST_NEW_TURN, -1, [store.gameflow.turn])
		resetActionSelection()
	}
	// Phase Line Expansion and Phase Add Bldgs
	else if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION || store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
		setPhaseTurnOrder()
		skipPlayersUnableToPlace()
	}
	// Phase Add Bus
	else if (store.gameflow.phase === rf.PHASE_ADD_BUS) {
		const [playerIndex] = getPlayersForPhase()
		const player = store.players[playerIndex]
		const addedBus = player.buses < 5
		if (addedBus) {
			player.buses++
			store.context.lastBusPlayer = playerIndex
			store.context.lastBusIndex = player.buses
		}
		model.addHistory(rf.HIST_ADD_BUS, playerIndex, [player.buses, addedBus ? 1 : 0])
		// No one has a turn in this phase
		endCurrentPhase()
		return
	}
	// Phase Add Pax
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX) {
		setPhaseTurnOrder()
		skipPlayersUnableToAddPax()
	}
	// Phase alter time
	else if (store.gameflow.phase === rf.PHASE_ALTER_TIME) {
		const stopTimeColour = store.actionAreaData[4][0]
		if (stopTimeColour === -1) advanceTimeAutomatically()
		else store.gameflow.turnOrder = [getPlayerIndexFromColour(stopTimeColour)]
	}
	// Phase VROM
	else if (store.gameflow.phase === rf.PHASE_VROM) {
		model.moveAllPassengersOntoCorrectBuilding(store.desiredBuilding)
		setPhaseTurnOrder()
		skipPlayersUnableToVrom()
	}
	// Phase Change Start Player
	else if (store.gameflow.phase === rf.PHASE_CHANGE_START_PLAYER) {
		model.moveAllPassengersOntoJunctions()
		// -1 if no one chose the action
		const newStartPlayer = getPlayerIndexFromColour(store.actionAreaData[6][0])
		changeStartPlayer(newStartPlayer)
		model.addHistory(rf.HIST_STARTING_PLAYER, newStartPlayer, [...store.gameflow.fullTurnOrder])

		// check game end
		store.gameflow.phase = rf.PHASE_GAME_END_CHECK
		const gameEndReason = model.getRoundEndReason()
		if (gameEndReason > 0) model.endGame(gameEndReason)
		else endCurrentPhase()
		return
	}

	// Also moves on to the next phase if there is no one left to play this one
	Bot.actionAnyBotMooves()
} // end current phase

// Clear the action area, and give everyone who can still choose actions a turn
export function resetActionSelection() {
	const store = useModelStore()
	store.gameflow.turnOrder = store.gameflow.fullTurnOrder.filter((index) => store.players[index].remainingActions > 0)
	store.actionAreaData.forEach((row) => row.fill(-1))
}

// Time moves on by itself if there is no one to stop it
export function advanceTimeAutomatically() {
	const store = useModelStore()
	model.advanceTime()
	model.addHistory(rf.HIST_ALTER_TIME, -1, [store.desiredBuilding])
}

// If no one chose to be the starting player (-1), it moves to the player on the left
export function changeStartPlayer(newStartPlayer) {
	const store = useModelStore()
	const { fullTurnOrder } = store.gameflow
	const startPosition = newStartPlayer === -1 ? 1 : fullTurnOrder.indexOf(newStartPlayer)
	store.gameflow.fullTurnOrder = [...fullTurnOrder.slice(startPosition), ...fullTurnOrder.slice(0, startPosition)]
}
