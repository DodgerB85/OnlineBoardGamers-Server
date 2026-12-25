/**
 * Personal / private state for the current viewer.
 */

import { defineStore } from "pinia"
import * as rf from "../js/DDLreference.js"
import { useModelStore } from "./DDLstore.js"

export const usePersonalStore = defineStore("personal", () => {
	const store = useModelStore()

	var WSstatus = "WSconnecting"
	var haltPlay = false
	var gameID = -1
	var gameCreationTimestamp = 0
	var finishedGame = false
	var trainingGame = false
	var trainingOwner = false
	var liveWS = true
	var name = "NAME"
	var latestUpdate = 0
	var pov = -99
	var secondsToNextKickout = 99999
	var kickoutRequired = 0
	var kickoutFlexiData = []
	var notes = ""
	var yourTurnAudioType = 0
	var chatNotification = false
	var transactionID = ""
	var votedToExclude = false
	var votedToDelete = false
	var removeCurrentFlexTime = false
	var removeCurrentFlexTimeName = ""
	var auctionSubmitted = false
	var auctionBid = 0
	var myTradeOffers = []
	// Local only: action steps taken back inside the current action turn. The
	// game state itself is restored from the history snapshots.
	var redoStack = []
	// Local only: when the player last touched their collect-energy pre-order,
	// which holds the auto-collect back for a moment after each edit.
	var collectQueueTouched = 0
	// Local only: an action interrupted by a discard modal, resumed when the
	// player has discarded down to the legal limits and confirms Done.
	var pendingAction = null

	function hasTurnControl() {
		if (store.viewSettings.showReplay) return false
		if (store.gameflow.phase === rf.PHASE_GAME_OVER) return false
		if (this.pov < 0) return false
		if (this.trainingGame) return true
		const current = store.gameflow.turnOrder[0]
		return this.pov === current
	}

	function canPlay() {
		return !this.haltPlay && this.hasTurnControl()
	}

	function canBid() {
		if (this.pov < 0 || this.finishedGame) return false
		if (store.gameflow.phase !== rf.PHASE_SETUP) return false
		if (!store.gameflow.setup.auction) return false
		return store.gameflow.setup.stage === rf.TURN_SETUP_AUCTION || (store.gameflow.setup.stage === rf.TURN_SETUP_TIEBREAK && store.gameflow.setup.tiebreakPlayers.includes(this.pov))
	}

	function canResign() {
		if (store.gameflow.phase === rf.PHASE_GAME_OVER) return false
		if (this.pov < 0) return false
		if (this.trainingGame) return false
		return this.canPlay()
	}

	function getCorrectedColourHex(colour) {
		return rf.COLOUR_HEX[colour] || "#333333"
	}

	return {
		WSstatus,
		haltPlay,
		gameID,
		gameCreationTimestamp,
		finishedGame,
		trainingGame,
		trainingOwner,
		liveWS,
		name,
		latestUpdate,
		pov,
		secondsToNextKickout,
		kickoutRequired,
		kickoutFlexiData,
		notes,
		yourTurnAudioType,
		chatNotification,
		transactionID,
		votedToExclude,
		votedToDelete,
		removeCurrentFlexTime,
		removeCurrentFlexTimeName,
		auctionSubmitted,
		auctionBid,
		myTradeOffers,
		redoStack,
		collectQueueTouched,
		pendingAction,
		hasTurnControl,
		canPlay,
		canBid,
		canResign,
		getCorrectedColourHex,
	}
})
