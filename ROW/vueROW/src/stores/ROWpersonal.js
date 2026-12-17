/**
 * Per-viewer (private) state for ROW. Mirrors FCMpersonal / RNBpersonal.
 */
import { defineStore } from "pinia"
import { ref } from "vue"
import { SUPER_USERS } from "../js/ROWreference"

export const usePersonalStore = defineStore("personal", () => {
	const WSstatus = ref("WSconnecting")
	const gameID = ref(-1)
	const gameCreationTimestamp = ref(0)
	const finishedGame = ref(false)
	const trainingGame = ref(false)
	const name = ref("")
	const latestUpdate = ref(0)
	const pov = ref(-99) // -99 not logged in, -9 not involved, -1 admin, 0+ seat
	const secondsToNextKickout = ref(99999)
	const notes = ref("")
	const yourTurnAudioType = ref(0)
	const haltPlay = ref(false)
	const kickoutRequired = ref(0)
	/** Per-player flexi seconds used: [[username, seconds], ...] from the server. */
	const kickoutFlexiData = ref([])
	const transactionID = ref("")
	const chatNotification = ref(false)
	const zoom = ref(16)
	/** True when a RowAI (Garth) seat is in the game; the client drives that seat. */
	const automaGame = ref(false)
	/** This viewer has voted to delete / exclude the game. */
	const votedToDelete = ref(false)
	const votedToExclude = ref(false)

	function canPlay(currentPlayer) {
		if (haltPlay.value) return false
		// Practice/training games let the logged-in user drive every seat.
		if (trainingGame.value || SUPER_USERS.includes(name.value)) return true
		if (pov.value < 0) return false
		if (!name.value) return false
		return name.value === currentPlayer
	}

	return {
		WSstatus,
		gameID,
		gameCreationTimestamp,
		finishedGame,
		trainingGame,
		name,
		latestUpdate,
		pov,
		secondsToNextKickout,
		notes,
		yourTurnAudioType,
		haltPlay,
		kickoutRequired,
		kickoutFlexiData,
		transactionID,
		chatNotification,
		zoom,
		automaGame,
		votedToDelete,
		votedToExclude,
		canPlay,
	}
})
