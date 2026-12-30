import * as rf from "./BUSreference.js"
import * as IO from "../backend/BUS_IO.js"
import * as WS from "../backend/BUSwebsocket.js"
import * as funcs from "./BUSfuncs.js"
import * as pitts from "./BUSpitts.js"
import * as replay from "./BUSreplay.js"
import * as view from "./BUSview.js"
import * as controller from "./BUScontroller.js"

import { useModelStore } from "../stores/BUSstore.js"
import { usePersonalStore } from "../stores/BUSpersonal.js"

import i18n from "../i18n"

export function initGame() {
	// Set up all Data
	const store = useModelStore()
	const personal = usePersonalStore()

	personal.gameID = window.initData.gameID
	store.gameName = window.initData.gameName
	personal.gameCreationTimestamp = window.initData.gameCreationTimestamp / 1000
	store.refSize = window.initData.myZoomLevel
	personal.finishedGame = window.initData.finishedGame

	personal.trainingGame = false
	if (window.initData.startingOptions.includes(102)) personal.trainingGame = true

	const busOptions = window.initData.preferredBUSoptions || [-1, 0, 0]
	const preferredBusBoard = busOptions[1]
	personal.prefersHighContrast = Boolean(busOptions[2])

	// Initialize junctions based on board selection
	if (window.initData.startingOptions.includes(3)) {
		store.initializeJunctions(rf.BOARD_PITTS)
	} else {
		store.initializeJunctions(preferredBusBoard)
	}

	personal.liveWS = false
	personal.pov = -9 // Also denotes involved player
	personal.superuser = false

	store.deleteVotesData = window.initData.deleteVotesData
	store.statsExcludeVotesData = window.initData.statsExcludeVotesData
	store.kickoutVotesData = window.initData.kickoutVotesData || {}
	store.kickoutVoteThreshold = window.initData.kickoutVoteThreshold

	// Set up logged in player
	if (window.initData.name != undefined) {
		personal.name = window.initData.name
		store.chatData = funcs.decompressChatData(window.initData.chatData)
		if (window.initData.startingOptions.includes(3)) {
			personal.selectedBoard = rf.BOARD_PITTS
		} else {
			personal.selectedBoard = preferredBusBoard
		}
	}

	// Set up Involved Player data
	if (window.initData.pov != undefined) {
		personal.liveWS = true
		personal.pov = window.initData.pov
		personal.latestUpdate = window.initData.latestUpdate
		personal.secondsToNextKickout = window.initData.secondsToNextKickout
		personal.votedToDelete = store.deleteVotesData[personal.name]
		//store.refSize = 400
		if (personal.kickoutCountdownIntervalTimer != undefined) clearInterval(personal.kickoutCountdownIntervalTimer)
		if (!personal.finishedGame && personal.secondsToNextKickout <= 1200 && window.initData.kickoutRequired > 0) personal.kickoutCountdownIntervalTimer = setInterval(view.kickoutTimerTicker, 1000)

		if (window.initData.kickoutRequired > 0) {
			personal.kickoutRequired = window.initData.kickoutRequired
			if (personal.kickoutRequired === 1) {
				funcs.importBUSmodel(window.initData.gameData, false, false)
				let KickoutFlexiDataArray = window.initData.KickoutFlexiDataArray
				let secondsIn24Hours = 24 * 60 * 60
				let playerSeconds = 0

				// Iterate over the KickoutFlexiDataArray to find the player's entry
				for (let i = 0; i < KickoutFlexiDataArray.length; i++) {
					let entry = KickoutFlexiDataArray[i]

					// Check if the entry is a length-2 array and the first element matches the playerName
					if (Array.isArray(entry) && entry.length === 2 && entry[0] === controller.currentPlayerObj().name) {
						playerSeconds = entry[1]
						break
					}
				}
				let remainingFlexSecondsBeforeThisMove = secondsIn24Hours - playerSeconds
				personal.flexiSecondsToNextKickout = remainingFlexSecondsBeforeThisMove + personal.secondsToNextKickout

				if (!personal.finishedGame) personal.kickoutFlexiCountdownIntervalTimer = setInterval(view.kickoutFlexiTimerTicker, 1000)
			}
		}

		personal.notes = funcs.htmlUnescape(window.initData.notes)
		if (window.initData.chatNotification) store.topMenuViews.showChat = true
		personal.preferredColour = busOptions[0]
		personal.yourTurnAudioType = window.initData.yourTurnAudioType

		// Set up and save new game
		if (window.initData.gameData === "") {
			const COLOURS = funcs.shuffle([rf.BLUE, rf.GREEN, rf.PURPLE, rf.RED, rf.YELLOW])
			for (let i = 0; i < window.initData.playerNames.length; i++) {
				store.players.push({
					name: window.initData.playerNames[i],
					displayName: "",
					colour: COLOURS[i],
					score: 0.5, // Start at ZERO POINT FIVE
					maxScore: 0.5,
					remainingActions: 20, // Start with 20
					timeStones: 0,
					buses: 1, // Total of 5, start with 1
					endJunctions: [], // The 2 junctions at the end of your route
					endLines: [], // The 2 lines at the end of your route
					playerJunctions: [], // The junctions you have access to
					passActionsFlag: false,
				})
			}
			// Now insert display names
			for (let i = 0; i < store.players.length; i++) {
				if (store.players[i].name === "SHADOW" && window.initData.displayNames != undefined) store.players[i].displayName = window.initData.displayNames[0]
				else if (store.players[i].name === "SHADOW_2" && window.initData.displayNames != undefined) store.players[i].displayName = window.initData.displayNames[1]
				else if (store.players[i].name === "SHADOW_3" && window.initData.displayNames != undefined) store.players[i].displayName = window.initData.displayNames[2]
				else if (store.players[i].name === "SHADOW_4" && window.initData.displayNames != undefined) store.players[i].displayName = window.initData.displayNames[3]
				else store.players[i].displayName = store.players[i].name
			}
			for (let i = 0; i < store.players.length; i++) {
				store.gameflow.turnOrder.push(i)
				store.gameflow.fullTurnOrder.push(i)
			}
			// 3p remove one timestone
			if (store.players.length === 3) store.remainingTimeStones--

			// Set initial phase for new game
			store.gameflow.phase = rf.PHASE_SETUP_BLDGS
			store.gameflow.turn = 0
		} // End NEW GAME
		WS.StartWebSocket().catch(() => {
			console.log("WebSocket background task initialized.")
		})
	} // end involved player

	// If new, save, otherwise, import data
	if (window.initData.pov == undefined && window.initData.gameData === "") {
		store.rewindErrorText = i18n.global.t("io.gameNotStarted")
		// Create the <h1> element
		var heading = document.createElement("h1")

		// Set the text content of the <h1> element
		heading.textContent = i18n.global.t("io.gameNotStarted")

		// Get a reference to the body element
		var body = document.body

		// Append the <h1> element to the body
		body.appendChild(heading)
	} else if (window.initData.gameData === "") {
		// New game - save and then call startPlayerTurn to set up the turn
		IO.saveGame(true)
	} else {
		// FInally, impport data
		funcs.importBUSmodel(window.initData.gameData, personal.finishedGame, false)
		if (window.initData.pov != undefined) {
			personal.votedToDelete = store.deleteVotesData[personal.name]
			personal.votedToExclude = store.statsExcludeVotesData[personal.name]
		}
		if (window.initData.spoilerFree) {
			store.topMenuViews.showReplay = true
			replay.generateReplayData(true)
		}
	}

	// Call startPlayerTurn after initialization for all cases

	controller.startPlayerTurn()
} // end initGame

export function maxBuses() {
	const store = useModelStore()
	return Math.max(...store.players.map((player) => player.buses))
}

export function maxBusesWithNewBus() {
	const store = useModelStore()
	if (store.actionAreaData[1][0] === -1) return maxBuses()
	// Once the New Bus phase has resolved, its bus is already counted in maxBuses().
	// Only anticipate it while choosing actions or resolving Line Expansion.
	if (store.gameflow.phase >= rf.PHASE_ADD_BUS) return maxBuses()
	return Math.max(maxBuses(), Math.min(5, controller.getPlayerByColour(store.actionAreaData[1][0]).buses + 1))
}

// One ranking used by the winner, the game-over table, score discs and saved final order.
// Primary: net score (time stones are already deducted from score).
// Secondary: most time stones. Tertiary: first to reach that net score.
// Bots never win: they are pushed behind human players.
function comparePlayers(a, b) {
	const aIsBot = a.displayName === rf.BOT_NAME
	const bIsBot = b.displayName === rf.BOT_NAME
	if (aIsBot !== bIsBot) return aIsBot ? 1 : -1

	return (
		Math.floor(b.score) - Math.floor(a.score) ||
		b.timeStones - a.timeStones ||
		(b.maxScore || 0) - (a.maxScore || 0) ||
		(b.score || 0) - (a.score || 0)
	)
}

export function getFinalRankingIndices() {
	const store = useModelStore()
	return store.players
		.map((_, index) => index)
		.sort((a, b) => comparePlayers(store.players[a], store.players[b]) || a - b)
}

export function getFinalRanking() {
	const store = useModelStore()
	return getFinalRankingIndices().map((index) => store.players[index])
}

export function getWinnerPlayer() {
	const ranking = getFinalRanking()
	return ranking.length > 0 ? ranking[0] : null
}

export function getWinnerName(returnScores) {
	const ranking = getFinalRanking()
	if (returnScores) return ranking
	if (ranking.length === 0) return ["", 0]

	let reason = 0
	if (ranking.length > 1 && Math.floor(ranking[0].score) === Math.floor(ranking[1].score)) {
		if (ranking[0].timeStones === ranking[1].timeStones) reason = 2
		else reason = 1
	}

	return [ranking[0].displayName, reason]
}

export function increaseScore(player) {
	const store = useModelStore()
	let newScore = Math.floor(player.score) + 1 + 0.5
	for (let i = 0; i < store.players.length; i++) {
		if (Math.floor(store.players[i].score) === Math.floor(newScore)) newScore -= 0.1
		newScore = Math.round(newScore * 10) / 10
	}
	player.score = newScore
	// Encode turn info in maxScore: higher decimal = earlier turn (earlier wins ties)
	let newMax = Math.floor(player.score) + player.timeStones + (100 - store.gameflow.turn) / 100

	if (newMax > player.maxScore) {
		for (let i = 0; i < store.players.length; i++) if (newMax === store.players[i].maxScore) newMax -= 0.001
		player.maxScore = newMax
	}
}

export function decreaseScore(player) {
	const store = useModelStore()
	let newScore = Math.floor(player.score) - 1 + 0.5 + player.timeStones / 10
	for (let i = 0; i < store.players.length; i++) {
		if (Math.floor(store.players[i].score) === Math.floor(newScore)) newScore -= 0.1
		newScore = Math.round(newScore * 10) / 10
	}
	player.score = newScore
}

export function getScoreObj() {
	let resArr = getFinalRanking()

	// USE END GAME SCORING TO MAKE DISCS
	let scoreObj = []
	for (let i = 0; i < resArr.length; i++) {
		var index = scoreObj.findIndex(function (el) {
			return el[0] === Math.floor(resArr[i].score)
		})
		if (index > -1) scoreObj[index][1].push([resArr[i].colour, resArr[i].score])
		else scoreObj.push([Math.floor(resArr[i].score), [[resArr[i].colour, resArr[i].score]]])
	}

	let scoreReturn = []
	for (let i = 0; i < scoreObj.length; i++) {
		let newRow = []
		newRow.push(scoreObj[i][0])
		let scoreRow = []
		for (let j = 0; j < scoreObj[i][1].length; j++) {
			scoreRow.push(scoreObj[i][1][j][0])
		}
		newRow.push(scoreRow)
		scoreReturn.push(newRow)
	}

	// return [score [colour, colour, colour]]
	return scoreReturn
}

export function getEmptyBuildingSpots(forceReturn) {
	const store = useModelStore()
	if (!forceReturn && store.context.buildingsLeftToPlace === 0) return

	if (store.gameflow.phase === rf.PHASE_SETUP_BLDGS) return getEmptyBuildingSpotsByNumber(1)
	let options = []
	options = getEmptyBuildingSpotsByNumber(1)
	if (options.length === 0) options = getEmptyBuildingSpotsByNumber(2)
	if (options.length === 0) options = getEmptyBuildingSpotsByNumber(3)
	if (options.length === 0) options = getEmptyBuildingSpotsByNumber(4)
	if (options.length === 0) {
		store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noMoreBuildingSpots")
	}
	return options
}

export function getEmptyBuildingSpotsByNumber(number) {
	const store = useModelStore()
	let displayObj = []
	for (let i = 0; i < store.junctions.length; i++) {
		let lineObj = [i, []]
		for (let j = 0; j < store.junctions[i].length - 1; j++) {
			if (j === number && store.junctions[i][j] === 0) lineObj[1].push(j)
			if (number === 1 && j === 0 && store.junctions[i][j] === 0) lineObj[1].push(j)
		}
		if (lineObj[1].length > 0) displayObj.push(lineObj)
	}
	return displayObj
}

export function getEmptyBuildingSpotsByNumberTotal(number) {
	let displayObj = getEmptyBuildingSpotsByNumber(number)
	let count = 0
	for (let i = 0; i < displayObj.length; i++) count += displayObj[i][1].length
	return count
}

export function moveAllPassengersOntoJunctions() {
	const store = useModelStore()
	// A designer parked on their convention-centre spot returns to the convention junction (17) at round
	// end, like a delivered passenger, so they can be flown to the Airport in a later round
	if (store.jeroenStatus >= rf.DESIGNER_ON_BUILDING_FLAG && store.jeroenStatus % rf.DESIGNER_ON_BUILDING_FLAG === rf.DESIGNER_CON_FLAG + rf.PITTS_CONVENTION_JUNCTION) store.jeroenStatus %= rf.DESIGNER_ON_BUILDING_FLAG
	if (store.jorisStatus >= rf.DESIGNER_ON_BUILDING_FLAG && store.jorisStatus % rf.DESIGNER_ON_BUILDING_FLAG === rf.DESIGNER_CON_FLAG + rf.PITTS_CONVENTION_JUNCTION) store.jorisStatus %= rf.DESIGNER_ON_BUILDING_FLAG
	for (let i = 0; i < store.junctions.length; i++) {
		for (let j = 0; j < store.junctions[i].length - 1; j++) {
			if (store.junctions[i][j] >= 30) {
				// Joris parked on a building - move back to the junction standee
				store.junctions[i][j] -= 30
				store.jorisStatus %= rf.DESIGNER_ON_BUILDING_FLAG
			} else if (store.junctions[i][j] >= 20) {
				// Jeroen parked on a building - move back to the junction standee
				store.junctions[i][j] -= 20
				store.jeroenStatus %= rf.DESIGNER_ON_BUILDING_FLAG
			} else if (store.junctions[i][j] > 10) {
				// Remove pax from bldg
				store.junctions[i][j] -= 10
				store.junctions[i][rf.paxIdx]++
			}
		}
	}
}

export function moveAllPassengersOntoCorrectBuilding(bldgNum) {
	const store = useModelStore()
	for (let i = 0; i < store.junctions.length; i++) {
		// On each junction, check for pax, and try to move to correct bldg
		for (let j = 0; j < store.junctions[i].length - 1; j++) {
			if (store.junctions[i][j] === bldgNum && store.junctions[i][rf.paxIdx] > 0) {
				// add pax to bldg
				store.junctions[i][j] += 10
				store.junctions[i][rf.paxIdx]--
			}
		}
		// A designer standing on a junction with the desired building (never the convention-centre
		// spots) also automatically occupies that building, like a passenger
		if (i !== rf.PITTS_CONVENTION_JUNCTION) {
			if (pitts.getDesignerStatusJunction(store.jeroenStatus) === i && store.jeroenStatus !== rf.DESIGNER_REMOVED) {
				for (let j = 0; j < store.junctions[i].length - 1; j++) {
					if (store.junctions[i][j] === bldgNum) {
						// Park Jeroen on the building (21-23), keeping the attended flag
						store.junctions[i][j] += 20
						store.jeroenStatus = rf.DESIGNER_ON_BUILDING_FLAG + (pitts.hasDesignerAttendedCon(store.jeroenStatus) ? rf.DESIGNER_CON_FLAG : 0) + i
						break
					}
				}
			}
			if (pitts.getDesignerStatusJunction(store.jorisStatus) === i && store.jorisStatus !== rf.DESIGNER_REMOVED) {
				for (let j = 0; j < store.junctions[i].length - 1; j++) {
					if (store.junctions[i][j] === bldgNum) {
						// Park Joris on the building (31-33), keeping the attended flag
						store.junctions[i][j] += 30
						store.jorisStatus = rf.DESIGNER_ON_BUILDING_FLAG + (pitts.hasDesignerAttendedCon(store.jorisStatus) ? rf.DESIGNER_CON_FLAG : 0) + i
						break
					}
				}
			}
		}
	}
}

function isBridgeSpace(lineID) {
	const personal = usePersonalStore()
	return personal.selectedBoard === rf.BOARD_PITTS && rf.PITTS_BRIDGE_LINE_IDS.includes(lineID)
}

// Bridges can't be placed during setup, once the bridge markers have run out, or on top of another bridge
function canPlaceBridge(lineID) {
	const store = useModelStore()
	return store.gameflow.turn !== 0 && store.remainingBridgeMarkers > 0 && !store.bridges.includes(lineID)
}

// Pittsburgh: the junctions on the far side of any bridges placed at this junction
function getJunctionsAcrossBridges(junctionID) {
	const store = useModelStore()
	return view
		.getLinesAroundJunction(junctionID)
		.filter((lineID) => store.bridges.includes(lineID))
		.map((lineID) => view.getJunctionsAtEndOfLine(lineID).find((junction) => junction !== junctionID))
}

// Where the current player can continue their line from a single junction
function getJunctionLineOptions(junctionID) {
	const store = useModelStore()
	const player = controller.currentPlayerObj()

	const streets = view.getLinesAroundJunction(junctionID).filter((lineID) => {
		if (isBridgeSpace(lineID)) return canPlaceBridge(lineID)
		return !store.lines[lineID].includes(player.colour)
	})
	const emptyStreets = streets.filter((lineID) => store.lines[lineID].length === 0)

	// If every street is occupied, any of them can be used
	if (emptyStreets.length === 0) return streets

	// Pittsburgh: if the only empty streets are bridge spaces, a bridge has to be placed
	if (emptyStreets.every(isBridgeSpace)) return emptyStreets

	// An occupied street can only be used if every line on it has its end at this junction
	return streets.filter((lineID) =>
		store.lines[lineID].every((colour) => {
			const { endJunctions, endLines } = controller.getPlayerByColour(colour)
			return endJunctions.some((endJunction, i) => endJunction === junctionID && endLines[i] === lineID)
		})
	)
}

export function getLinePlacementOptions() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.context.linesLeftToPlace === 0) return
	if (store.context.endJunctionsOptions.length > 0) return

	const player = controller.currentPlayerObj()

	// The first line can go anywhere, except across a Pittsburgh bridge space
	if (player.endJunctions.length === 0) {
		const lineCount = personal.selectedBoard === rf.BOARD_PITTS ? 71 : 70
		return Array.from({ length: lineCount }, (_, lineID) => lineID).filter((lineID) => !isBridgeSpace(lineID))
	}

	// Otherwise, continue from either end of the line, or from the far side of a bridge at that end
	const startJunctions = player.endJunctions.flatMap((junction) => [junction, ...getJunctionsAcrossBridges(junction)])
	const possibilities = [...new Set(startJunctions.flatMap(getJunctionLineOptions))]
	if (possibilities.length === 0) store.context.turnEndingErrorMessage = i18n.global.t("actionArea.noLinePlacements")
	return possibilities
}

// Every junction connected to the starting junctions by the player's lines, or by a Pittsburgh bridge (which anyone can use)
export function getConnectedJunctions(player, startJunctions) {
	const store = useModelStore()
	const connected = new Set(startJunctions)

	// Junctions added to the set during the loop get visited too
	for (const junction of connected) {
		for (const lineID of view.getLinesAroundJunction(junction)) {
			const canUseLine = store.lines[lineID].includes(player.colour) || store.bridges.includes(lineID)
			if (canUseLine) view.getJunctionsAtEndOfLine(lineID).forEach((endJunction) => connected.add(endJunction))
		}
	}
	return [...connected]
}

export function getVromBuildings() {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (store.context.selectedPaxToVromJunction === -1) return
	let ret = []
	const selectedDesigner = store.context.selectedDesignerToVrom
	const selectedDesignerStatus = selectedDesigner === rf.DESIGNER_JEROEN ? store.jeroenStatus : selectedDesigner === rf.DESIGNER_JORIS ? store.jorisStatus : -1
	// A designer parked on a building/convention spot or already back from Splotter Con cannot be
	// delivered to a regular building, so no regular building destinations are offered to them
	const designerCannotVisitBuilding = selectedDesignerStatus >= rf.DESIGNER_CON_FLAG
	if (!designerCannotVisitBuilding) {
		// Pittsburgh: buildings on the far side of bridges added to the player's network are targets,
		// but only if reachable from the selected pax (respecting one-way streets)
		const player = controller.currentPlayerObj()
		const networkJunctions = getConnectedJunctions(player, player.playerJunctions)
		const paxJunction = store.context.selectedPaxToVromJunction
		for (let i = 0; i < networkJunctions.length; i++) {
			const junc = networkJunctions[i]
			if (store.junctions[junc].slice(0, -1).includes(store.desiredBuilding)) {
				// Pittsburgh: only highlight if reachable from the selected pax (one-way aware)
				if (personal.selectedBoard === rf.BOARD_PITTS && !controller.isJunctionReachableFrom(paxJunction, junc, controller.currentPlayerObj(), store)) continue
				let retLine = [junc, []]
				// need [junction.id, [bld idx, bldidx]]
				for (let j = 0; j < store.junctions[junc].length - 1; j++) if (store.junctions[junc][j] === store.desiredBuilding) retLine[1].push(j)
				ret.push(retLine)
			}
		}
	}
	// Splotter Designer destinations (Pittsburgh convention centre / Airport)
	// Only shown when the matching designer is the selected token and the demand is correct
	if (personal.selectedBoard === rf.BOARD_PITTS) {
		const origin = store.context.selectedPaxToVromJunction
		if (store.context.selectedDesignerToVrom === rf.DESIGNER_JEROEN && pitts.getDesignerStatusJunction(store.jeroenStatus) === origin && store.jeroenStatus !== rf.DESIGNER_REMOVED) {
			if (!pitts.hasDesignerAttendedCon(store.jeroenStatus) && store.desiredBuilding === rf.DESIGNER_JEROEN_BUILDING_TYPE)
				ret.push([rf.PITTS_CONVENTION_JUNCTION, [rf.VROM_DEST_JEROEN_CON]])
			if (pitts.hasDesignerAttendedCon(store.jeroenStatus) && store.desiredBuilding === rf.DESIGNER_JEROEN_BUILDING_TYPE)
				ret.push([rf.PITTS_AIRPORT_JUNCTION, [rf.VROM_DEST_AIRPORT]])
		}
		if (store.context.selectedDesignerToVrom === rf.DESIGNER_JORIS && pitts.getDesignerStatusJunction(store.jorisStatus) === origin && store.jorisStatus !== rf.DESIGNER_REMOVED) {
			if (!pitts.hasDesignerAttendedCon(store.jorisStatus) && store.desiredBuilding === rf.DESIGNER_JORIS_BUILDING_TYPE)
				ret.push([rf.PITTS_CONVENTION_JUNCTION, [rf.VROM_DEST_JORIS_CON]])
			if (pitts.hasDesignerAttendedCon(store.jorisStatus) && store.desiredBuilding === rf.DESIGNER_JORIS_BUILDING_TYPE)
				ret.push([rf.PITTS_AIRPORT_JUNCTION, [rf.VROM_DEST_AIRPORT]])
		}
	}
	return ret
}

export function addHistory(type, playerIndex, payload) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const secondsSinceCreation = Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp)
	store.history.push([type, playerIndex, secondsSinceCreation, payload])
}

// Reasons: 1 - no time stones left, 2 - no building spots left, 3 - only one player has actions left, 4 - only one player left
export function endGame(reason) {
	const store = useModelStore()
	store.gameflow.gameEnded = reason
	store.gameflow.phase = rf.PHASE_GAME_OVER
	store.gameflow.turnOrder = []
	addHistory(rf.HIST_GAME_END, -1, [])
}

// The reason for the game to end with this round, or 0 if it carries on
export function getRoundEndReason() {
	const store = useModelStore()
	const eligiblePlayers = store.players.filter((player) => player.remainingActions > 0)
	if (eligiblePlayers.length <= 1) return 3
	if (getEmptyBuildingSpots(true).length === 0) return 2
	return 0
}

export function isLastPlayerStanding() {
	const store = useModelStore()
	return store.players.filter((player) => player.displayName !== rf.BOT_NAME).length <= 1
}

// The reason doesn't get saved, so work out why a finished game ended
export function getGameEndReason() {
	const store = useModelStore()
	if (store.remainingTimeStones === 0) return 1
	if (isLastPlayerStanding()) return 4
	return getRoundEndReason() || 3
}

export function advanceTime() {
	const store = useModelStore()
	store.desiredBuilding++
	if (store.desiredBuilding > rf.BLDG_PUB) store.desiredBuilding = rf.BLDG_HOME
}

// Resigned and kicked out players stay in the game as a bot which never plays
export function replaceWithBot(player) {
	player.displayName = rf.BOT_NAME
	player.score = 0
	player.remainingActions = 0
}

export function getBuildingsToDisplay() {
	const store = useModelStore()
	let displayObj = []
	for (let i = 0; i < store.junctions.length; i++) {
		let lineObj = [i, []]
		for (let j = 0; j < store.junctions[i].length - 1; j++) {
			if (store.junctions[i][j] > 0) {
				lineObj[1].push([j, store.junctions[i][j]])
			}
		}
		if (lineObj[1].length > 0) displayObj.push(lineObj)
	}
	return displayObj
}

// Returns true if the line now forms a full loop, so the player needs to choose which junction it ends at
export function addLine_core(playerIndex, lineID) {
	const store = useModelStore()
	const player = store.players[playerIndex]
	const newJunctions = view.getJunctionsAtEndOfLine(lineID)

	// Add the junctions to the players junctions
	player.playerJunctions = [...new Set([...player.playerJunctions, ...newJunctions])]

	// A bridge doesn't belong to the player or extend their line, so endJunctions and endLines don't change
	if (isBridgeSpace(lineID)) {
		store.remainingBridgeMarkers--
		store.bridges.push(lineID)
		store.context.lastBridge = lineID
		return false
	}

	store.lines[lineID].push(player.colour)

	// IF First Line
	if (player.endJunctions.length === 0) {
		player.endJunctions = [...newJunctions]
		player.endLines = [lineID, lineID]
		return false
	}

	const [firstEnd, secondEnd] = player.endJunctions
	if (firstEnd !== secondEnd && newJunctions.includes(firstEnd) && newJunctions.includes(secondEnd)) return true

	// Move one end of the line along the new street
	function extendEnd(i, fromJunction) {
		player.endJunctions[i] = newJunctions.find((junction) => junction !== fromJunction)
		player.endLines[i] = lineID
	}

	const extendedEnd = player.endJunctions.findIndex((junction) => newJunctions.includes(junction))
	if (extendedEnd !== -1) {
		extendEnd(extendedEnd, player.endJunctions[extendedEnd])
		return false
	}

	// Pittsburgh: otherwise the new line starts from the far side of a bridge at one of the ends
	for (let i = 0; i < player.endJunctions.length; i++) {
		const farJunction = getJunctionsAcrossBridges(player.endJunctions[i]).find((junction) => newJunctions.includes(junction))
		if (farJunction !== undefined) {
			extendEnd(i, farJunction)
			break
		}
	}
	return false
}

// Once a line has closed a full loop, both of its ends are at the junction which the player chose
export function setLoopEnd(playerIndex, lineID, junction) {
	const store = useModelStore()
	const player = store.players[playerIndex]
	const linesAtJunction = view.getLinesAroundJunction(junction)
	player.endJunctions = [junction, junction]
	player.endLines = player.endLines.map((endLine) => (linesAtJunction.includes(endLine) ? endLine : lineID))
}
