/**
 *
 * refSize is used to set the zoom.
 *
 * Anything on the SVG map needs to be processed throughh store.RATIO
 * in order for it to appear correctly with changing viewports / pixel width/heights
 * In reality, store.RATIO should be fixed for any given map, as the map size never changes "in" game
 *
 */

import * as rf from "../js/FCMreference"

import { defineStore } from "pinia"

import { ref, reactive, computed } from "vue"

export const useModelStore = defineStore("store", () => {
	/** Non Reactive Vars */
	var gameName = "Game Name"

	// rwIndexes
	const externalStartingOptions = reactive([])
	const startingOptionsHTML = ref("")

	// NB - MAY need to make this reactive
	const startingOptions = {
		useMilestones: true,
		shortGame: false,
		noCeoMilestone: false,
		noRadioMilestone: false,
		allowSurrender: true,
		hardChoices: false,
		fryChefs: false,
		kimchi: false,
		sushi: false,
		noodles: false,
		gourmet: false,
		movieStars: false,
		massMarketers: false,
		nightShift: false,
		ruralMarketers: false,

		newDistricts: false,
		newDistrictsPark: false,
		newDistrictsAll: false,
		newDistrictsApp: false,

		// New Map mod
		newMap: false,
		newMapAll: false,

		coffee: false,
		ketchupMilestone: false,
		newMilestones: false,
		milestoneNightBalance: false,
		lobbyists: false,

		strictPaydayFridge: false,
		trainingGame: false,
		sandboxMode: false,
		draftModules: false,
		reservePrice: false,

		// Chinese Expansion
		urbanPlanning: false,
		urbanPlanningPlus: false,
		jazzMusicians: false,
		dumplings: false,
		deliveryDrivers: false,
		hawkers: false,

		// Fried Chicken mod
		friedChicken: false,

		// Stadium mod
		stadium: false,

		// Labor Market mod
		laborMarket: false,
		// Second Bailout mod
		secondBailout: false,
		// Media Line mod
		mediaLine: false,
		// Senior Business Developer mod
		seniorBusinessDeveloper: false,
	}

	// This var affects the ZOOM level
	// So everything that will be affected by zooming should be referenced through this
	const refSize = ref(200) // default 200

	const deleteVotesData = ref({})
	const statsExcludeVotesData = ref({})
	const kickoutVotesData = ref({})
	const kickoutVoteThreshold = ref(1)

	// Settings flags

	/************ These top vars need to be stored and saved between players / moves */
	const players = reactive([])

	const mapData = reactive({
		tiles: [],
		displayTiles: [],
		coords: [],
		dimensions: [17, 16],
		startingMap: [],
	})

	const gameflow = reactive({
		turn: 1,
		phase: rf.PHASE_SETUP_RESTAURANT1,
		subphase: rf.SUBPHASE_HIRING,
		turnOrder: [],
		fullTurnOrder: [],
		newTurnOrder: [],
	})

	const chatData = reactive([])

	const history = reactive([])



	// Saved Vars
	/** STORED VARS - IE THESE MUST BE EXPORT / IMPORTED */
	// available stuff
	const availableEmployees = reactive([])
	const availableMilestones = reactive([])
	const availableMarketingCampaigns = reactive([])
	// set stuff
	const ceoLevel = ref(3)
	const bank = ref(0)
	const bankBroken = ref(0)
	const reserveCards = reactive([])
	const coffeeShopMSplayers = reactive([])
	const firstPizzas = reactive([])
	const campaigns = reactive([])
	const gardens = reactive([])
	const houses = reactive([])
	const needs = reactive([])
	const freeways = reactive([])
	const parks = reactive([])
	const newRoads = reactive([])
	const movedOutHouses = reactive([])
	// Stadium mod - runtime state, NEVER in startingOptions
	const stadium = reactive({
		gamesPlayed: 0, // matches already resolved
		announcement: null, // { gameNumber, food, units } for the upcoming game
	})
	const laborMarket = reactive({
		removedTemporaryWorkers: 0,
		removedTemporaryWorkersAtTurnStart: 0,
		unionHolders: [],
		pendingUnionHolders: [],
		workedCounts: [],
		temporaryCampaignOwners: {},
		dailyTemporaryEffects: [],
		pendingHeadhuntSalaries: [],
	})

	// Second Bailout mod - claim state during the bailout night
	const bailout = reactive({
		pending: false, // true between bailout announcement and all claims done
		pool: {}, // employeeId -> remaining count (snapshot at bailout time)
		claims: {}, // playerId -> employeeId claimed, or -1 for declined
		order: [], // playerIds in claim order (= turn order at bailout time)
	})

	// Media Line mod - published headlines. Each headline is written during a
	// working day and modifies every sale price at the NEXT turn's dinner only.
	// Milestone 2 (First TV Announcer Used): every holder doubles their own first
	// TV campaign. doubleCampaigns are the campaigns currently pushing doubles;
	// doubleUsedBy is the per-player one-shot latch.
	// Milestone 1 (First Telemarketer Used) needs the per-night accumulator in
	// the saved state: campaigns register their groups at payday, dinner settles
	// them a turn later - a page reload in between must not lose the bonus.
	const mediaLine = reactive({
		rulesVersion: 0, // Unmarked saves/replays retain the original rules.
		phoneGroups: {}, // group -> { owner, marketer, cards, good, duration }
		headlines: [], // { turn, playerIndex, value } with value +5 / -5
		doubleCampaigns: [],
		doubleUsedBy: [],
		night: { groups: {}, aLinePushers: [] }, // campaign num -> { owner, houses[] }; players whose own A-line campaigns ran
	})

	// Senior Business Developer mod - global pool of "moved out" tokens (8 total,
	// shared by all players). Eviction places a token on the house and the house
	// leaves the board at the next dinnertime (same pendingMoveOut -> movedOut
	// state machine the Fried Chicken mod uses). The used count is rebuilt from
	// history on load, so it does not need a save slot.
	const seniorBusinessDeveloper = reactive({
		outTokensUsed: 0, // tokens taken from the global pool (max 8)
	})

	/*************************************** UNSAVED - TEMP VARS -- these do not need to be stored or saved */

	const context = reactive({
		action: rf.ACT_NONE,
		selectedReserveCard: rf.RES_CARD_NOT_CHOSEN,
		selectedEmployeeIndexForRestructuring: -1,
		justHired: [],
		selectedEmployeeToTrainData: {
			employee: -1,
			origin: 0, // 0 = beach, 1 = hire, 2 = structure
		},
		justTrained: [],
		justMarketed: [],
		remainingProducers: [],
		justProduced: {
			team: [],
			added: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
		},
		justBuilt: [],
		justLobbied: [],
		justOpened: [],
		justFired: [],
		firedFrom: [], // where each fired card was, so un-firing can put it back
		justBinned: [],
		headhunterActionsUsed: 0,
		justHeadhunted: [],
		temporaryMarketer: false,

		isNewRestoMSmailbox: false,
		alreadyDoneMailboxMS: false,
		newRestaurantIndex: -1,
		secondCampaignManager: false,
		massMarketersOnly: -1,

		campaign: -1, // Pass to view, applies to any marketing
		double: false,
		campaigns: [], // Capaigns to choose from after selecting marketeer
		good: rf.BURGER,
		rotated: false,
		duration: 1,
		secondGood: -1,
		selectedBuildingManager: -1,
		newRestaurantAction: "", // "" = choose manager, "create" = placing, "move" = choosing one to move
		newLobbyistTile: -1,
		lobbyistMilestoneActive: false,
		lobbyistMilestoneReturnPhase: "lobbyists", // "sbd" for the Senior Business Developer mod milestone
		nextUrbanPlanningTile: -1,
		rotation: 0, // This is used for many objects rotation
		freewaySidesFalse: [], // Possible freeway positions with sides=false (top/bottom)
		freewaySidesTrue: [], // Possible freeway positions with sides=true (left/right)
		freewayHighlightSets: null, // Precomputed highlight sets for both freeway orientations
		removedRestoIndex: -1,
		chosenResCard: -1,

		// Coffee
		justCoffeeShopped: [],
		baristaCoffeeShops: 0,
		leadBaristaCoffeeShopsFromB: 0,
		leadBaristaCoffeeShopsFromTB: 0,
		coffeeShopAction: "", // "place" = placing a new shop, "remove" = selecting a placed shop to move it
		coffeeShopMSAction: "", // Same modes for the First Coffee Sold milestone phase

		// New stuff
		restaurantMilestone: false,
		noMoreRestaurants: false,
		nightShift: false,
		nightShiftCampaign: false,
		from: -1,
		range: 0,
		path: [],
		collectionNumber: 0, // Number of drinks collected per station
		indexes: [],
		edges: [],
		producer: -1,
		routeTargets: [],
		hawkerRouteActive: false,
		showingHawkerRoute: -1,
		selectedModuleIndex: 0,
		marketer: -1,
		marketerSelectionMilestones: [],
		refusePlaneDouble: false,
		firstCampaignDuration: 1,
		firstCampaignCampaign: 11,
		// Media Line mod
		tvHouses: [], // House numbers picked for the TV channel campaign
		mediaLineSecondCall: false, // Phone token: second placement within the same action
		phoneGroupAction: null,
		selectedBuilding: -1,
		house: 1,
		houseIndex: -1, // Board index of the house being given a garden
		variety: 1,
		flipped: false,
		buildingType: 0, // 0 = road, 1 = park (lobbyist subphase)
		parkModel: [],
		brandManagerMS: false,
		componentBeingAdded: -1,
		EODradioSelections: [0, 0],
		preMoveData: [[[-9], []], [-9]],
		savedEODpreset: null,
		endOfDaySummaryData: {
			hire: {
				total: 0,
				hired: [],
				salaryReductions: 0,
			},
			train: {
				total: 0,
				trained: [],
				unused: 0,
			},
			market: {
				total: 0,
				marketed: [],
				unused: [],
			},
			produce: {
				total: 0,
				produced: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
				unused: [],
			},
			houses: {
				total: 0,
				built: [],
			},
			lobby: {
				total: 0,
				built: [],
			},
			managers: {
				total: 0,
				built: [],
			},
		},

		// Replay
		highlightHistorySquares: [],
	})

	const highlights = reactive({
		indexesToHighlightYellow: [],
		indexesToHighlightPath: [],
		indexesToHighlightPreview: [],
		indexesToHighlightDrinks: [],
		indexesToHighlightHouses: [],
		tilesToHighlight: [],
		tilesToHighlightPreview: [],
		// Tutorial only: squares the tutorial wants to draw attention to. NB deliberately
		// not in clearAllHighlights() - the tutorial engine owns this list's lifecycle.
		indexesToHighlightTutorial: [],
	})

	const viewSettings = reactive({
		showingPlayerIndex: -1,
		showNotes: false,
		showChat: false,
		showBug: false,
		showHistory: false,
		showInfo: false,
		showGameLoader: false,
		showRewindPanel: false,
		performingRewind: false,
		alreadyRewinding: false,
		rewindPanelType: 0,
		rewindHostPossible: false,
		rewindHostHTML: "",

		generatingReplay: false,
		replayProgress: 0,
		showReplay: false,
		replayAtBottom: false,

		showIntroInfo: true,

		assistance: true,

		currentGhostIndex: -1,
		showCoffeeHistoryInfo: false, // Coffee "More Information" panel in the action area
		coffeeInfoShownBlock: -1, // Which coffee history block opened the panel

		// Tutorial only: hides the starting-restaurant panel (and with it AddItemBox's
		// rotate arrows + preview) until the tutorial asks for a placement. Stays false
		// in normal games, so it never affects them.
		suppressTutorialSetupPanel: false,

		// --- AI debugging (admin only, never exported/saved) ---
		// Pause the FcmAI between finishing its calculation and applying the move,
		// so the thinking panel and board heat map can be read first.
		pauseOnAi: false,
		showAiDebug: false,
	})

	// What the AI is doing right now, and why. Written by aiDebug.think() from
	// FCM_AI.js and read by AIDebugPanel.vue. Debug-only: not part of the saved
	// model, so it never reaches the server.
	const aiThinking = reactive({
		waiting: false, // true while the AI is parked at the gate
		turn: 0,
		phase: -1,
		subphase: -1,
		aiLevel: 0,
		summary: "", // one line: what it is about to do
		reasons: [], // bullet lines explaining the choice
		// Placement heat map, when the current decision has one. Each entry is
		// { index, x, y, rotation, score, chosen, breakdown }.
		heatMap: [],
		heatMapRotation: -1,
		chosen: null, // { index, rotation, score }
	})

	const gameMessages = reactive({
		actionError: "",
		successText: "",
		errorText: "",
		turnEndText: "", // Store text to display after an auto-action
		retrySave: null, // closure that retries the exact failed save

		endTurnMessage: "", // store text to display AFTER YOU ENDED YOUR TURN
	})

	function clearMessages(keepEndTurnMessage = false) {
		gameMessages.actionError = ""
		gameMessages.errorText = ""
		gameMessages.successText = ""
		gameMessages.turnEndText = ""
		gameMessages.retrySave = null

		if (!keepEndTurnMessage) gameMessages.endTurnMessage = ""
	}

	const historyHelpers = reactive({
		indexesToHighlightYellow: [],
		coffeeRouteSquaresToHighlight: [],
	})

	function clearHistoryHelpers() {
		historyHelpers.indexesToHighlightYellow.splice(0)
		historyHelpers.coffeeRouteSquaresToHighlight.splice(0)
	}

	// Hide the coffee "More Information" panel + its board highlight
	function clearCoffeeHistoryInfo() {
		if (viewSettings.showCoffeeHistoryInfo) historyHelpers.coffeeRouteSquaresToHighlight = []
		viewSettings.showCoffeeHistoryInfo = false
		viewSettings.coffeeInfoShownBlock = -1
	}

	const wholeTurnResetData = ref("")
	const subphaseResetData = ref("")
	const recruitingResetData = ref(null)
	const subphaseSnapshots = reactive({})
	const replayResetData = ref("")

	const replayData = reactive([])
	const replayStep = reactive({})

	/*******************END TEMP VARS */
	const computedHistory = computed(() => {
		let result = []
		let turnAtEntry = 0
		for (const entry of history) {
			if (entry[0] === rf.HIST_NEW_TURN) {
				turnAtEntry++
				// clearForNewTurn runs during cleanup when turn is still (turnAtEntry - 1)
				const prevTurn = turnAtEntry - 1
				const hcRemoved = rf.hardChoiceMilestonesLeaving(startingOptions, prevTurn)
				if (hcRemoved.length > 0) {
					result.push([rf.HIST_REMOVE_HC_MS, hcRemoved, -1, 0])
				}
			}
			result.push(entry)
		}
		return result
	})

	return {
		gameflow,
		viewSettings,

		refSize,
		context,
		players,

		history,
		historyHelpers,
		clearHistoryHelpers,
		clearCoffeeHistoryInfo,
		wholeTurnResetData,
		replayData,
		replayStep,
		chatData,

		subphaseResetData,
		recruitingResetData,
		subphaseSnapshots,

		replayResetData,
		mapData,
		gameName,
		gameMessages,
		clearMessages,
		computedHistory,
		deleteVotesData,
		statsExcludeVotesData,
		kickoutVotesData,
		kickoutVoteThreshold,
		startingOptions,
		coffeeShopMSplayers,
		firstPizzas,
		campaigns,
		gardens,
		houses,
		needs,
		freeways,
		parks,
		newRoads,
		movedOutHouses,
		stadium,
		laborMarket,
		bailout,
		mediaLine,
		seniorBusinessDeveloper,
		reserveCards,
		bank,
		bankBroken,
		availableEmployees,
		availableMarketingCampaigns,
		availableMilestones,
		externalStartingOptions,
		startingOptionsHTML,
		ceoLevel,
		highlights,
		aiThinking
	}
})
