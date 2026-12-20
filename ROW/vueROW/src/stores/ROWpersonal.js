/**
 * Per-viewer (private) state for ROW. Mirrors FCMpersonal / RNBpersonal.
 */
import { defineStore } from "pinia"
import { ref } from "vue"
import { COLOURS, SUPER_USERS } from "../js/ROWreference"
import { useModelStore } from "./ROWstore.js"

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
	const haltPlay = ref(false)
	const preferredColour = ref(-1)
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

	/** Swap the viewer's own seat colour with their preferred colour. */
	function getCorrectedColour(colour) {
		if (!colour || preferredColour.value < 0 || pov.value < 0) return colour
		const store = useModelStore()
		const ownColour = store.state?.players?.[pov.value]?.color
		const preferred = COLOURS[preferredColour.value]
		if (!ownColour || !preferred) return colour
		const raw = String(colour).toUpperCase()
		const own = String(ownColour).toUpperCase()
		const pref = String(preferred).toUpperCase()
		if (raw === own) return pref.toLowerCase()
		if (raw === pref) return own.toLowerCase()
		return String(colour).toLowerCase()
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
		haltPlay,
		kickoutRequired,
		kickoutFlexiData,
		transactionID,
		chatNotification,
		zoom,
		automaGame,
		votedToDelete,
		votedToExclude,
		preferredColour,
		canPlay,
		getCorrectedColour,
	}
})
