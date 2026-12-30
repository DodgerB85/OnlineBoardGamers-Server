/**
 * The single shared game store for ROW.
 *
 * Holds the engine Game instance plus reactive UI/view state. Functions that
 * operate on the state live in the ROWmodel / ROWcontroller / ROWreplay /
 * ROWplayer modules (mirroring the other games); this file is state + computed
 * accessors + tiny helpers only.
 */
import { defineStore } from "pinia"
import { computed, reactive, ref } from "vue"
import { usePersonalStore } from "./ROWpersonal"
import { ActionType } from "../js/ROWreference"

export const useModelStore = defineStore("store", () => {
	// Bumped after every engine mutation so `computed`s re-evaluate.
	const version = ref(0)

	/**
	 * Deep ref (not shallowRef): the engine is a class instance, and its methods
	 * mutate nested state in place. A deep ref makes those mutations tracked by
	 * Vue so components reading `store.game` re-render after each action.
	 */
	const game = ref(null)

	const viewSettings = reactive({
		showTrailArrows: false,
		showNotes: false,
		showChat: false,
		showBug: false,
		showHistory: false,
		showInfo: false,
		showResignConfirm: false,
		showEndedDialog: true,
		showReplay: false,
		generatingReplay: false,
		replayProgress: 0,
		replayAtBottom: false,
		showRewindPanel: false,
		performingRewind: false,
	})

	const selectedAction = ref(null)
	/** Hidden-info action waiting for the "this is permanent" confirmation dialog. */
	const pendingPermanentAction = ref(null)
	/** The player already confirmed the permanent warning for this draw-up-to flow. */
	const permanentDrawFlowConfirmed = ref(false)
	/** Building action region the player clicked; kept while a repeatable action remains. */
	const focusedBuildingAction = ref(null)
	/**
	 * Trail spots the player has clicked for the mandatory MOVE, so the move can
	 * be walked one step at a time. Null until they click the first one.
	 */
	const movePlan = ref(null)
	const gameMessages = reactive({ errorText: "", successText: "", successPos: null, rewindErrorText: "" })
	const history = reactive([])
	/** Per-player history params that are not in the public history rows. */
	const hiddenHistory = reactive({})
	const chatData = reactive([])

	/** OBG turn number (round-ish), persisted with each save. */
	const turn = ref(1)
	/** True while a save is in flight; blocks duplicate end-turn submissions. */
	const saving = ref(false)
	/** Players the server reports as missing (kicked out / resigned). */
	const missingPlayers = ref([])
	/** Practice-game aliases: {SHADOW: "chosen name"}, saved in gameData. */
	const displayNames = ref({})
	/** Active kickout votes: {voter: [targetUsername, voteTimeMs]}. */
	const kickoutVotesData = ref({})
	/** Votes required to kick out the timed-out player. */
	const kickoutVoteThreshold = ref(0)
	/** Delete-game votes: {username: bool}. */
	const deleteVotesData = ref({})
	/** Exclude-from-stats votes: {username: bool}. */
	const statsExcludeVotesData = ref({})

	/** Serialized snapshot taken at the start of the current player's turn. */
	const wholeTurnResetData = ref(null)
	/** Snapshot taken before the last action, for single-action undo. */
	const undoSnapshot = ref(null)
	/** The live position saved when entering replay, restored on exit. */
	const liveBeforeReplay = ref(null)

	/** Starting position + RNG for rebuilding the replay from the recorded actions. */
	const replayInitial = ref(null)
	/** Compact opening kept unexpanded for a finished game until replay is opened. */
	const replayOpening = ref(null)
	/** Original input player order for replayInitial; null for copied/custom openings. */
	const setupPlayers = ref(null)
	/** Seed + options that generated replayInitial; null for copied/custom openings. */
	const setupSeed = ref(null)
	/** Client-side replay frames (one per rebuilt action, or turn starts for old/automa games). */
	const replayFrames = ref([])
	const replayFrameHistory = ref([])
	const replayHistoryOnly = ref(false)
	const historyHighlights = reactive({
		locations: [],
		cities: [],
		towns: [],
		stations: [],
		spaces: [],
		tos: [],
		playerName: null,
	})
	function clearHistoryHighlights() {
		historyHighlights.locations.splice(0)
		historyHighlights.cities.splice(0)
		historyHighlights.towns.splice(0)
		historyHighlights.stations.splice(0)
		historyHighlights.spaces.splice(0)
		historyHighlights.tos.splice(0)
		historyHighlights.playerName = null
	}
	const replayIndex = ref(-1)

	const state = computed(() => {
		version.value
		return game.value?.state ?? null
	})
	const currentPlayer = computed(() => {
		version.value
		return game.value?.currentPlayer ?? null
	})
	const actions = computed(() => {
		version.value
		return game.value ? Array.from(game.value.possibleActions()) : []
	})
	const canSkip = computed(() => {
		version.value
		return game.value?.canSkip() ?? false
	})
	const canUndo = computed(() => {
		version.value
		return !!undoSnapshot.value && (game.value?.canUndo() ?? false)
	})

	function touch() {
		version.value++
	}

	/** Steps clicked so far; empty whenever MOVE is not pending or the plan went stale. */
	const plannedSteps = computed(() => {
		version.value
		const g = game.value
		const plan = movePlan.value
		if (!g || !plan || !actions.value.includes(ActionType.MOVE)) return []
		return g.getTrail().currentLocation(g.currentPlayer) === plan.from ? plan.steps : []
	})

	/** How many of this turn's steps the player may still click. */
	const moveStepsLeft = computed(() => {
		version.value
		const g = game.value
		if (!g || !actions.value.includes(ActionType.MOVE)) return 0
		return Math.max(0, g.getStepLimit() - plannedSteps.value.length)
	})

	function planMove(steps) {
		const g = game.value
		movePlan.value = { from: g ? g.getTrail().currentLocation(g.currentPlayer) : null, steps: [...steps] }
	}

	function clearMovePlan() {
		movePlan.value = null
	}

	function setGame(g) {
		game.value = g
		focusedBuildingAction.value = null
		clearMovePlan()
		touch()
	}

	function getGame() {
		if (!game.value) throw new Error("Game not initialized")
		return game.value
	}

	function selectAction(a) {
		selectedAction.value = selectedAction.value === a ? null : a
	}

	function clearAction() {
		selectedAction.value = null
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
		selectedAction,
		pendingPermanentAction,
		permanentDrawFlowConfirmed,
		focusedBuildingAction,
		plannedSteps,
		moveStepsLeft,
		gameMessages,
		history,
		hiddenHistory,
		chatData,
		turn,
		saving,
		missingPlayers,
		displayNames,
		kickoutVotesData,
		kickoutVoteThreshold,
		deleteVotesData,
		statsExcludeVotesData,
		wholeTurnResetData,
		undoSnapshot,
		liveBeforeReplay,
		replayInitial,
		replayOpening,
		setupPlayers,
		setupSeed,
		replayFrames,
		replayFrameHistory,
		replayHistoryOnly,
		replayIndex,
		historyHighlights,
		clearHistoryHighlights,
		state,
		currentPlayer,
		actions,
		canSkip,
		canUndo,
		touch,
		setGame,
		getGame,
		selectAction,
		clearAction,
		planMove,
		clearMovePlan,
		clearMessages,
		personal: usePersonalStore,
	}
})
