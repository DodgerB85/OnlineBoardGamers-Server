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

export function canPlayerVrom(forceCheck) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (!forceCheck) {
		if (store.context.remainingVroms === 0) return false
		if (store.gameflow.phase !== rf.PHASE_VROM) return false
	}

	let player = currentPlayerObj()

	// Pittsburgh map: use network traversal to check if passengers can reach buildings
	if (personal.selectedBoard === rf.BOARD_PITTS) {
		// forceCheck callers (the skip loops in endPlayerTurn/endCurrentPhase, and the post-move
		// checks) run before startPlayerTurn has set up the eligible list for the current player,
		// so refresh it here or every player gets wrongly skipped
		if (forceCheck) setupPlayerVromPitts()
		return canPlayerVromPittsCheck(player, store)
	}

	// Other boards: use simple anyPax/anyBldg logic
	let anyPax = false
	// If no pax on owned junctions, cannot vrom
	for (let i = 0; i < player.playerJunctions.length; i++) {
		if (store.junctions[player.playerJunctions[i]][rf.paxIdx] > 0) {
			anyPax = true
			break
		}
	}
	if (!anyPax) {
		store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noPassengersNetwork")
		if (store.context.historyObj.length === 0 || store.context.historyObj[store.context.historyObj.length - 1].length !== 1) store.context.historyObj.push([1])
		return false
	}
	let anyBldg = false
	for (let i = 0; i < player.playerJunctions.length; i++) {
		for (let j = 0; j < store.junctions[player.playerJunctions[i]].length - 1; j++) {
			if (store.junctions[player.playerJunctions[i]][j] === store.desiredBuilding) {
				anyBldg = true
				break
			}
		}
	}
	if (!anyBldg) {
		store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noDesiredBuildingsNetwork")
		// if the end isn't a single item, push a single item
		if (store.context.historyObj.length === 0 || store.context.historyObj[store.context.historyObj.length - 1].length !== 1) store.context.historyObj.push([2])
		return false
	}
	return true
}

// Pure check for Pittsburgh VROM - no side effects
function canPlayerVromPittsCheck(player, store) {
	const personal = usePersonalStore()
	// Network includes placed bridges joined to the player's line, so passengers
	// on the far side of a bridge are also candidates
	let networkJunctions = [...player.playerJunctions]
	if (personal.selectedBoard === rf.BOARD_PITTS) networkJunctions = model.getPlayerNetworkJunctionsPitts(player)

	// Find all junctions with passengers (or Splotter Designers)
	let paxJunctions = []
	for (let i = 0; i < networkJunctions.length; i++) {
		if (store.junctions[networkJunctions[i]][rf.paxIdx] > 0 || pitts.getDesignerTransportJunction(store.jeroenStatus) === networkJunctions[i] || pitts.getDesignerTransportJunction(store.jorisStatus) === networkJunctions[i]) {
			paxJunctions.push(networkJunctions[i])
		}
	}

	if (paxJunctions.length === 0) {
		store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noPassengersOrDesignersNetwork")
		if (store.context.historyObj.length === 0 || store.context.historyObj[store.context.historyObj.length - 1].length !== 1) store.context.historyObj.push([1])
		return false
	}

	// Check if any passenger can reach a building with the desired type
	// Use pre-computed eligibleJunctionsToVromPitts (set up in startPlayerTurn)
	if (store.context.eligibleJunctionsToVromPitts.length === 0) {
		store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noPassengerReach")
		if (store.context.historyObj.length === 0 || store.context.historyObj[store.context.historyObj.length - 1].length !== 1) store.context.historyObj.push([2])
		return false
	}

	return true
}

// Pittsburgh VROM with side effect - sets up eligibleJunctionsToVromPitts
// Call this once at start of VROM turn (from startPlayerTurn)
export function setupPlayerVromPitts() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const player = currentPlayerObj()

	let networkJunctions = [...player.playerJunctions]
	if (personal.selectedBoard === rf.BOARD_PITTS) networkJunctions = model.getPlayerNetworkJunctionsPitts(player)

	// Find all junctions with passengers (or Splotter Designers)
	let paxJunctions = []
	for (let i = 0; i < networkJunctions.length; i++) {
		if (store.junctions[networkJunctions[i]][rf.paxIdx] > 0 || pitts.getDesignerTransportJunction(store.jeroenStatus) === networkJunctions[i] || pitts.getDesignerTransportJunction(store.jorisStatus) === networkJunctions[i]) {
			paxJunctions.push(networkJunctions[i])
		}
	}

	// Set up eligible junctions for Pittsburgh VROM
	setUpPlayerVromPitts(paxJunctions, player, store)
}

function setUpPlayerVromPitts(paxJunctions, player, store) {
	// Clear previous eligible junctions
	store.context.eligibleJunctionsToVromPitts = []

	// For each passenger, check if they can reach a building with the desired type
	for (const paxJunction of paxJunctions) {
		if (canReachBuildingFromJunction(paxJunction, player, store)) {
			store.context.eligibleJunctionsToVromPitts.push(paxJunction)
		}
	}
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
		const jeroenHere = pitts.getDesignerTransportJunction(store.jeroenStatus) === startJunction && store.jeroenStatus !== rf.DESIGNER_REMOVED
		const jorisHere = pitts.getDesignerTransportJunction(store.jorisStatus) === startJunction && store.jorisStatus !== rf.DESIGNER_REMOVED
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
	const personal = usePersonalStore()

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

			// Check if this player has built this line
			let canUseLine = store.lines[lineID].includes(player.colour)
			
			// Pittsburgh bridge usage: any player can use a bridge if it's connected to their network
			if (personal.selectedBoard === rf.BOARD_PITTS && !canUseLine) {
				if (rf.PITTS_BRIDGE_LINE_IDS.includes(lineID) && store.bridges.includes(lineID)) {
					// Bridge is joined to the network if either end junction is reachable
					if (visited.has(junctionsAtEnd[0]) || visited.has(junctionsAtEnd[1])) {
						canUseLine = true
					}
				}
			}

			if (canUseLine) {
				// Check if movement is allowed (respect one-way streets)
				if (canTravelOnLine(currentJunction, otherJunction)) {
					if (!visited.has(otherJunction)) {
						junctionsToVisit.push(otherJunction)
					}
				}
			}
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
	const networkJunctions = model.getPlayerNetworkJunctionsPitts(player)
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

/*
function getEmptyBuildingSpots(checkAll) {
	const store = useModelStore()
	let ret = []
	for (let i = 0; i < store.junctions.length; i++) {
		for (let j = 0; j < store.junctions[i].length - 1; j++) {
			if (store.junctions[i][j] === 0) ret.push([i, j])
		}
	}
	if (checkAll) return ret
	else return [...store.gameflow.fullTurnOrder]
}
*/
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
	let index = store.players.findIndex((object) => {
		return object.colour === colour
	})
	return index
}

export function canSkipPhase() {
	const store = useModelStore()
	if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION && funcs.removeItemAll(store.actionAreaData[0], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_ADD_PAX && funcs.removeItemAll(store.actionAreaData[2], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_ADD_BLDGS && funcs.removeItemAll(store.actionAreaData[3], -1).length === 0) return true
	if (store.gameflow.phase === rf.PHASE_VROM && funcs.removeItemAll(store.actionAreaData[5], -1).length === 0) return true
	return false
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
		store.context.linesLeftToPlace = model.maxBuses() - store.gameflow.turnOrder.length + 1 // + 60
		if (store.players.length === 5) store.context.linesLeftToPlace++
		//if (store.context.linesLeftToPlace <= 0) endPlayerTurn()
	}
	// Add Pax
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX) {
		store.context.passengersLeftToPlace = model.maxBuses() - (store.gameflow.fullActionTurnOrder.length - store.gameflow.turnOrder.length)
		if (store.remainingPassengers <= 0 && (personal.selectedBoard !== rf.BOARD_PITTS || !pitts.canStillPlaceDesigner())) store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noMorePassengers")
	}
	// Add Bldgs
	else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
		store.context.buildingsLeftToPlace = model.maxBuses() - store.gameflow.turnOrder.length + 1 // + 60
	}
	// VROM
	else if (store.gameflow.phase === rf.PHASE_VROM) {
		store.context.remainingVroms = currentPlayerObj().buses
		setupPlayerVromPitts()
	}

	// Save Reset
	store.turnResetData = funcs.exportBUSmodel(false, true)
}

export function endPlayerChooseActionTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	// If action chose, rotate the turn order
	if (store.context.actionChosen) {
		if (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS) store.history.push([rf.HIST_CHOOSE_ACTION, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
		store.gameflow.turnOrder.push(store.gameflow.turnOrder.shift())
		Bot.actionAnyBotMooves() // At end of player choosing an action
		store.resetVarsOnTurnEnd()
	}
	// Else player has passed, so remove and check for next phase
	else {
		store.history.push([rf.HIST_CHOOSE_ACTION, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [10]])
		store.resetVarsOnTurnEnd()
		store.gameflow.turnOrder.shift()
		Bot.actionAnyBotMooves() // At end of player passing actions
		if (store.gameflow.turnOrder.length === 0) endCurrentPhase()
	}

	// Skip any players who have just used up their actions
	while (store.gameflow.turnOrder.length > 0 && store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS && (store.players[store.gameflow.turnOrder[0]].remainingActions === 0 || store.players[store.gameflow.turnOrder[0]].passActionsFlag === true)) {
		if (store.players[store.gameflow.turnOrder[0]].passActionsFlag === true) {
			store.history.push([rf.HIST_CHOOSE_ACTION, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [11]])
			store.players[store.gameflow.turnOrder[0]].passActionsFlag = false
		}
		store.gameflow.turnOrder.shift()
	}

	// Skip any players again -- THIS NEEDS TO BE HERE FOR SOME REASON
	// SOMETHING TO DO WITH SOME PLAYERS SKIPPING AND OTHERS NOT, WHILST SOME HAVE 0 ACTIONS
	// Skip any players who have just used up their actions

	if (store.gameflow.turnOrder.length === 0) endCurrentPhase()
	IO.saveGame(true)
	//startPlayerTurn() // MOO
}

export function endPlayerTurn() {
	const store = useModelStore()
	const personal = usePersonalStore()
	// history: [.., [HIST_ACTION, PLAYER_ID, TIMESTAMP, [PARAMS]], ... ]

	if (store.gameflow.phase === rf.PHASE_SETUP_BLDGS) store.history.push([rf.HIST_ADD_BLDG, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_SETUP_LINES) store.history.push([rf.HIST_ADD_LINE, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) store.history.push([rf.HIST_ADD_LINE, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) store.history.push([rf.HIST_ADD_BLDG, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX) store.history.push([rf.HIST_ADD_PAX, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_ALTER_TIME) store.history.push([rf.HIST_ALTER_TIME, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
	else if (store.gameflow.phase === rf.PHASE_VROM) store.history.push([rf.HIST_VROM, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])

	store.resetVarsOnTurnEnd()
	store.gameflow.turnOrder.shift()
	//Bot.updateTurnOrder()
	// Skip players at start of player turn with low max buses
	if (store.gameflow.phase === rf.PHASE_ADD_PAX && store.gameflow.turnOrder.length > 0) {
		let actionsRemaining = 0
		do {
			actionsRemaining = model.maxBuses() - (store.gameflow.fullActionTurnOrder.length - store.gameflow.turnOrder.length)
			if (actionsRemaining <= 0) {
				store.history.push([rf.HIST_ADD_PAX, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), []])
				store.gameflow.turnOrder.shift()
				//Bot.updateTurnOrder()
			}
		} while (actionsRemaining <= 0 && store.gameflow.turnOrder.length > 0)
	} else if (store.gameflow.phase === rf.PHASE_VROM) {
		// Everyone has at least one bus, so remainingVroms > 0
		while (store.gameflow.turnOrder.length > 0 && !canPlayerVrom(true)) {
			store.history.push([rf.HIST_VROM, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
			store.resetVarsOnTurnEnd()
			store.gameflow.turnOrder.shift()
			// Bot.updateTurnOrder()
			if (store.gameflow.turnOrder.length === 0) {
				endCurrentPhase()
				break
				//return
			}
			//startPlayerTurn()
		}
	}
	// Now skip players if there are no pax left to add (but not if they can still place a Designer at the Airport)
	if (store.gameflow.phase === rf.PHASE_ADD_PAX && store.remainingPassengers <= 0 && store.gameflow.turnOrder.length > 0) {
		do {
			const paxCount = model.maxBuses() - (store.gameflow.fullActionTurnOrder.length - store.gameflow.turnOrder.length)
			const canPlaceDesigner = personal.selectedBoard === rf.BOARD_PITTS && paxCount >= 2 && !pitts.designerArrivedThisRound() && (store.jeroenStatus === rf.DESIGNER_NOT_ARRIVED || store.jorisStatus === rf.DESIGNER_NOT_ARRIVED)
			if (canPlaceDesigner) break
			store.history.push([rf.HIST_ADD_PAX, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [-1]])
			store.gameflow.turnOrder.shift()
		} while (store.gameflow.turnOrder.length > 0)
	}

	// Called at end of ALTER_TIME phase, so can check game end here
	// EVALUATED EVERY TIME, BUT RUNS ONLY AT FIRST TIME - IE AFTER ALTER TIME
	if (store.gameflow.turnOrder.length === 0) {
		if (store.remainingTimeStones === 0) {
			store.gameflow.gameEnded = 1
			store.gameflow.phase = rf.PHASE_GAME_OVER
			model.endGame()
		} else {
			endCurrentPhase()
		}
	} else {
		// do nothing
	}
	if (store.gameflow.gameEnded === 0) Bot.actionAnyBotMooves()
	IO.saveGame(true)
} // End Player Turn

export function endCurrentPhase() {
	const store = useModelStore()
	const personal = usePersonalStore()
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
	if (store.gameflow.phase === rf.PHASE_SETUP_LINES) {
		store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder].concat([...store.gameflow.fullTurnOrder].reverse())
		store.gameflow.turnOrder.splice(store.players.length, 1)
	}
	// Phase choose actions
	else if (store.gameflow.phase === rf.PHASE_CHOOSE_ACTIONS) {
		store.gameflow.turn++
		store.history.push([rf.HIST_NEW_TURN, -1, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [store.gameflow.turn]])
		store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
		// remove all non players
		for (let i = store.gameflow.turnOrder.length - 1; i >= 0; i--) {
			if (store.players[store.gameflow.turnOrder[i]].displayName === rf.BOT_NAME || store.players[store.gameflow.turnOrder[i]].remainingActions === 0) {
				store.gameflow.turnOrder.splice(i, 1)
			}
		}
		if (store.gameflow.gameEnded === 0) {
			for (let i = 0; i < store.actionAreaData.length; i++) {
				for (let j = 0; j < store.actionAreaData[i].length; j++) {
					store.actionAreaData[i][j] = -1
				}
			}
		}
	}
	// Phase Line Expansion
	else if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) {
		store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[0]], -1)
		// Swap colour number for array index number
		for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = getPlayerIndexFromColour(store.gameflow.turnOrder[i])
		store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
		//Bot.updateTurnOrder()
	}
	// Phase Add Bus
	else if (store.gameflow.phase === rf.PHASE_ADD_BUS) {
		if (store.actionAreaData[1][0] !== -1) {
			const busPlayer = getPlayerByColour(store.actionAreaData[1][0])
			const addedBus = busPlayer.buses < 5
			if (addedBus) {
				busPlayer.buses++
				store.context.lastBusPlayer = getPlayerIndexFromColour(store.actionAreaData[1][0])
				store.context.lastBusIndex = busPlayer.buses
			}
			store.history.push([rf.HIST_ADD_BUS, getPlayerIndexFromColour(store.actionAreaData[1][0]), Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [busPlayer.buses, addedBus ? 1 : 0]])
		}
		endCurrentPhase()
		// Re running this loop, so start turn after
		return
	}
	// Phase Add Pax
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX) {
		store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[2]], -1)
		// Swap colour number for array index number
		for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = getPlayerIndexFromColour(store.gameflow.turnOrder[i])
		store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
		//Bot.updateTurnOrder()
	}
	// Phase Add Bldgs
	else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
		store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[3]], -1)
		// Swap colour number for array index number
		for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = getPlayerIndexFromColour(store.gameflow.turnOrder[i])
		store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
		//Bot.updateTurnOrder()
	}
	// Phase alter time
	else if (store.gameflow.phase === rf.PHASE_ALTER_TIME) {
		let botAlterTime = false
		if (store.actionAreaData[4][0] !== -1) {
			store.gameflow.turnOrder = [store.actionAreaData[4][0]]
			store.gameflow.turnOrder[0] = getPlayerIndexFromColour(store.gameflow.turnOrder[0])
			if (store.players[store.gameflow.turnOrder[0]].displayName === rf.BOT_NAME) botAlterTime = true
			//Bot.updateTurnOrder()
		}
		if (botAlterTime || store.actionAreaData[4][0] === -1 || store.gameflow.turnOrder.length === 0) {
			store.desiredBuilding++
			if (store.desiredBuilding > rf.BLDG_PUB) store.desiredBuilding = rf.BLDG_HOME
			store.history.push([rf.HIST_ALTER_TIME, -1, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [store.desiredBuilding]])
			endCurrentPhase()
			return
		}
	}
	// Phase VROM
	else if (store.gameflow.phase === rf.PHASE_VROM) {
		model.moveAllPassengersOntoCorrectBuilding(store.desiredBuilding)
		store.gameflow.turnOrder = funcs.removeItemAll([...store.actionAreaData[5]], -1)
		// Swap colour number for array index number
		for (let i = 0; i < store.gameflow.turnOrder.length; i++) store.gameflow.turnOrder[i] = getPlayerIndexFromColour(store.gameflow.turnOrder[i])
		store.gameflow.fullActionTurnOrder = [...store.gameflow.turnOrder]
		//Bot.updateTurnOrder()
	}
	// Phase Change Start Player
	else if (store.gameflow.phase === rf.PHASE_CHANGE_START_PLAYER) {
		model.moveAllPassengersOntoJunctions()
		// change start plasyer
		if (store.actionAreaData[6][0] !== -1) {
			let newStartPlayer = getPlayerIndexFromColour(store.actionAreaData[6][0])
			var i = 0
			do {
				store.gameflow.fullTurnOrder.push(store.gameflow.fullTurnOrder.shift())
				i++
				if (i === 10) break
			} while (store.gameflow.fullTurnOrder[0] !== newStartPlayer)
			store.history.push([rf.HIST_STARTING_PLAYER, getPlayerIndexFromColour(store.actionAreaData[6][0]), Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.gameflow.fullTurnOrder]])
		}
		// Otherwise player to the left is now starting
		else {
			store.gameflow.fullTurnOrder.push(store.gameflow.fullTurnOrder.shift())
			store.history.push([rf.HIST_STARTING_PLAYER, -1, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.gameflow.fullTurnOrder]])
		}

		store.gameflow.phase = rf.PHASE_GAME_END_CHECK
		// check game end
		// No more building spots?
		if (model.getEmptyBuildingSpots(true).length === 0) store.gameflow.gameEnded = 2
		var eligiblePlayers = 0
		for (let i = 0; i < store.players.length; i++) {
			if (store.players[i].remainingActions > 0) eligiblePlayers++
		}
		if (eligiblePlayers <= 1) store.gameflow.gameEnded = 3
		if (store.gameflow.gameEnded > 0) {
			store.gameflow.phase = rf.PHASE_GAME_OVER
			model.endGame()
			return
		} else endCurrentPhase()
	}

	// Skip players at START of new phase; someone at the end will always be able to play
	if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION || store.gameflow.phase === rf.PHASE_ADD_BLDGS) {
		let actionsRemaining = 0
		do {
			if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) {
				actionsRemaining = model.maxBuses() - store.gameflow.turnOrder.length + 1
				if (store.players.length === 5) actionsRemaining++
			} else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) actionsRemaining = model.maxBuses() - store.gameflow.turnOrder.length + 1
			if (actionsRemaining <= 0) {
				if (store.gameflow.phase === rf.PHASE_LINE_EXPANSION) store.history.push([rf.HIST_ADD_LINE, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), []])
				else if (store.gameflow.phase === rf.PHASE_ADD_BLDGS) store.history.push([rf.HIST_ADD_BLDG, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), []])
				store.gameflow.turnOrder.shift()
				// Bot.updateTurnOrder()
			}
		} while (actionsRemaining <= 0)
	} else if (store.gameflow.phase === rf.PHASE_VROM) {
		// Everyone has at least one bus, so remainingVroms > 0
		while (store.gameflow.turnOrder.length > 0 && !canPlayerVrom(true)) {
			store.history.push([rf.HIST_VROM, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [...store.context.historyObj]])
			store.resetVarsOnTurnEnd()
			store.gameflow.turnOrder.shift()
			// Bot.updateTurnOrder()
			if (store.gameflow.turnOrder.length === 0) {
				endCurrentPhase()
				return
			}
		}
	}
	// Now skip players if there are no pax left to add (but not if they can still place a Designer at the Airport)
	else if (store.gameflow.phase === rf.PHASE_ADD_PAX && store.remainingPassengers <= 0 && store.gameflow.turnOrder.length > 0) {
		do {
			const paxCount = model.maxBuses() - (store.gameflow.fullActionTurnOrder.length - store.gameflow.turnOrder.length)
			const canPlaceDesigner = personal.selectedBoard === rf.BOARD_PITTS && paxCount >= 2 && !pitts.designerArrivedThisRound() && (store.jeroenStatus === rf.DESIGNER_NOT_ARRIVED || store.jorisStatus === rf.DESIGNER_NOT_ARRIVED)
			if (canPlaceDesigner) break
			store.history.push([rf.HIST_ADD_PAX, store.gameflow.turnOrder[0], Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), [-1]])
			store.gameflow.turnOrder.shift()
			// Bot.updateTurnOrder()
		} while (store.gameflow.turnOrder.length > 0)
		if (store.gameflow.turnOrder.length === 0) {
			endCurrentPhase()
			return
		}
	}
	Bot.actionAnyBotMooves()
} // end current phase
