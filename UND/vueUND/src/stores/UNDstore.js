import { defineStore } from "pinia"
import { reactive, ref } from "vue"

export const useModelStore = defineStore("store", () => {
	const version = ref(0)
	const game = ref(null)
	const viewSettings = reactive({
		showNotes: false,
		showChat: false,
		showBug: false,
		showInfo: false,
		showReserve: false,
		reservePile: "supply",
		showHistory: false,
		showResignConfirm: false,
		showEndedDialog: true,
		showReplay: false,
		showRewindPanel: false,
		performingRewind: false,
	})
	const inspectedCard = ref(null)
	const selectedCard = ref(null)
	const selectedAction = ref(null)
	const draftPath = ref([])
	const draftTarget = ref(null)
	const draftCards = ref([])
	const draftCount = ref(null)
	const gameMessages = reactive({ errorText: "", successText: "", successPos: null, rewindErrorText: "" })
	const history = reactive([])
	const chatData = reactive([])
	const turn = ref(1)
	const saving = ref(false)
	const missingPlayers = ref([])
	const displayNames = ref({})
	const kickoutVotesData = ref({})
	const kickoutVoteThreshold = ref(0)
	const deleteVotesData = ref({})
	const statsExcludeVotesData = ref({})
	const undoSnapshot = ref(null)
	const wholeTurnResetData = ref(null)
	const liveBeforeReplay = ref(null)
	const replayInitial = ref(null)
	const replayOpening = ref(null)
	const replayFrames = ref([])
	const replayIndex = ref(-1)
	const hiddenHistory = reactive({})

	function touch() {
		version.value++
	}
	function setGame(next) {
		game.value = next
		touch()
	}
	function getGame() {
		if (!game.value) throw new Error("Game not initialized")
		return game.value
	}
	function clearSelection() {
		if (selectedAction.value === "BOLSTER") viewSettings.showReserve = false
		selectedCard.value = null
		selectedAction.value = null
		draftPath.value = []
		draftTarget.value = null
		draftCards.value = []
		draftCount.value = null
	}
	function clearMessages() {
		gameMessages.errorText = ""
		gameMessages.successText = ""
		gameMessages.successPos = null
		gameMessages.rewindErrorText = ""
	}
	return {
		version,
		game,
		viewSettings,
		inspectedCard,
		selectedCard,
		selectedAction,
		draftPath,
		draftTarget,
		draftCards,
		draftCount,
		gameMessages,
		history,
		chatData,
		turn,
		saving,
		missingPlayers,
		displayNames,
		kickoutVotesData,
		kickoutVoteThreshold,
		deleteVotesData,
		statsExcludeVotesData,
		undoSnapshot,
		wholeTurnResetData,
		liveBeforeReplay,
		replayInitial,
		replayOpening,
		replayFrames,
		replayIndex,
		hiddenHistory,
		touch,
		setGame,
		getGame,
		clearSelection,
		clearMessages,
	}
})
