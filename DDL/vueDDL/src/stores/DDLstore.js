/**
 * Shared game state. Everything in `players`, `board`, `gameflow`, `history`
 * is saved to Game.gameData; `context`, viewSettings and messages are local.
 */

import { defineStore } from "pinia"
import { reactive, ref } from "vue"
import * as rf from "../js/DDLreference.js"

function emptyBoard() {
	return {
		planets: [],
		consumerSlots: [[], []],
		factoryStock: [],
		trades: [],
		turnCubes: [],
		highways: {},
		energyStock: [40, 40, 40],
	}
}

function emptyGameflow() {
	return {
		turn: 1,
		phase: rf.PHASE_SETUP,
		turnOrder: [],
		fullTurnOrder: [],
		setup: {
			auction: false,
			stage: rf.TURN_SETUP_GEAR,
			gearDone: [],
			planetDone: [],
			auctionBids: {},
			auctionOrder: [],
			tiebreakPlayers: [],
			auctionResolved: true,
		},
		actionTurn: 1,
		turnType: rf.TURN_CHOOSE,
		actionStage: rf.ACT_NONE,
		freeActionTurn: false,
		freeHighwaysLeft: 0,
		movement: { remaining: 0, active: false },
		pendingExplore: null,
		finalPositions: [],
		winnerNames: [],
		endReason: null,
	}
}

export const useModelStore = defineStore("store", () => {
	var gameName = "Game Name"

	const players = reactive([])
	const board = reactive(emptyBoard())
	const gameflow = reactive(emptyGameflow())
	const chatData = reactive([])
	const history = reactive([])
	const opening = ref(null)

	const context = reactive({
		action: rf.ACT_NONE,
		selectedPlanet: -1,
		selectedTradePlayer: -1,
		selectedGive: [],
		selectedReceive: [],
		highlightNodes: [],
		selectedBuildKind: "",
		selectedFactoryId: -1,
		selectedGearSlot: -1,
		selectedRandomGood: -1,
		selectedPathwayIn: -1,
		selectedPathwayOut: -1,
		exploreColumn: -1,
		highwayCostsEnergy: false,
		reuseHighwayNode: null,
		freeHighwaysFinished: false,
		panel: null,
		errorText: "",
	})

	function resetContext() {
		context.action = rf.ACT_NONE
		context.selectedPlanet = -1
		context.selectedTradePlayer = -1
		context.selectedGive.splice(0)
		context.selectedReceive.splice(0)
		context.highlightNodes.splice(0)
		context.selectedBuildKind = ""
		context.selectedFactoryId = -1
		context.selectedGearSlot = -1
		context.selectedRandomGood = -1
		context.selectedPathwayIn = -1
		context.selectedPathwayOut = -1
		context.exploreColumn = -1
		context.highwayCostsEnergy = false
		context.reuseHighwayNode = null
		context.freeHighwaysFinished = false
		context.panel = null
	}

	const viewSettings = reactive({
		showNotes: false,
		showChat: false,
		showBug: false,
		showHistory: false,
		showInfo: false,
		showLoader: false,
		showRewindPanel: false,
		performingRewind: false,
		showReplay: false,
		replayAtBottom: false,
		showAuction: false,
		showTrade: false,
		showDiscardCargo: false,
		showDiscardEnergy: false,
		showGearPicker: false,
		zoomPct: 100,
		zoomFitToken: 0,
	})

	const gameMessages = reactive({
		actionError: "",
		successText: "",
		errorText: "",
		turnText: "",
	})

	function clearMessages() {
		gameMessages.actionError = ""
		gameMessages.errorText = ""
		gameMessages.successText = ""
		gameMessages.turnText = ""
		context.errorText = ""
	}

	const deleteVotesData = ref({})
	const statsExcludeVotesData = ref({})
	const kickoutVotesData = ref({})
	const kickoutVoteThreshold = ref(1)

	const replayData = reactive([])
	const replayStep = ref(0)

	const historyHelpers = reactive({
		planets: [],
		ships: [],
		highways: [],
		turns: [],
		pathways: [],
		cards: [],
		player: -1,
	})

	function clearHistoryHelpers() {
		historyHelpers.planets.splice(0)
		historyHelpers.ships.splice(0)
		historyHelpers.highways.splice(0)
		historyHelpers.turns.splice(0)
		historyHelpers.pathways.splice(0)
		historyHelpers.cards.splice(0)
		historyHelpers.player = -1
	}

	function replaceBoard(newBoard) {
		const defaults = emptyBoard()
		for (const key of Object.keys(defaults)) {
			board[key] = newBoard && newBoard[key] !== undefined ? newBoard[key] : defaults[key]
		}
	}

	function replaceGameflow(newFlow) {
		const defaults = emptyGameflow()
		for (const key of Object.keys(defaults)) {
			gameflow[key] = newFlow && newFlow[key] !== undefined ? newFlow[key] : defaults[key]
		}
	}

	return {
		gameName,
		players,
		board,
		gameflow,
		chatData,
		history,
		opening,
		context,
		viewSettings,
		gameMessages,
		deleteVotesData,
		statsExcludeVotesData,
		kickoutVotesData,
		kickoutVoteThreshold,
		replayData,
		replayStep,
		historyHelpers,
		resetContext,
		clearMessages,
		clearHistoryHelpers,
		replaceBoard,
		replaceGameflow,
	}
})
