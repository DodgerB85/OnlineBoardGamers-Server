import { defineStore } from "pinia"
import { ref } from "vue"
import { SUPER_USERS } from "../js/UNDreference.js"

export const usePersonalStore = defineStore("personal", () => {
	const WSstatus = ref("WSconnecting")
	const gameID = ref(-1)
	const gameCreationTimestamp = ref(0)
	const finishedGame = ref(false)
	const trainingGame = ref(false)
	const name = ref("")
	const latestUpdate = ref(0)
	const pov = ref(-99)
	const secondsToNextKickout = ref(99999)
	const notes = ref("")
	const haltPlay = ref(false)
	const kickoutRequired = ref(0)
	const kickoutFlexiData = ref([])
	const chatNotification = ref(false)
	const zoom = ref(16)
	const votedToDelete = ref(false)
	const votedToExclude = ref(false)

	function seatNames() {
		return Array.isArray(window.initData?.playerNames) ? window.initData.playerNames : []
	}

	function controlsSeat(seat) {
		if (seat === null || seat === undefined || seat < 0) return false
		if (haltPlay.value) return false
		if (trainingGame.value || SUPER_USERS.includes(name.value)) return true
		if (pov.value < 0 || !name.value) return false
		return name.value === seatNames()[seat]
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
		chatNotification,
		zoom,
		votedToDelete,
		votedToExclude,
		seatNames,
		controlsSeat,
	}
})
