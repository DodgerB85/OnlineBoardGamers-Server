import * as rf from "./FCMreference"
import * as phone from "./FCMphone"
import * as controller from "./FCMcontroller"
import * as history from "./FCMhistory"
import * as map from "./FCMmap"
import * as funcs from "./FCMfuncs"
import * as rules from "./FCMrules"
import * as context from "./FCMcontext"
import * as plyr from "./FCMplayer"
import * as view from "./FCMview"
import * as model from "./FCMmodel"
import * as bot from "./FCMbot"
import { isBalancedNightShiftEnabled } from "./milestoneNightBalance.js"
import { previewTrainingOrganization } from "./milestoneNightBalanceOrganization.js"

import { useModelStore } from "../stores/FCMstore.js"
import { usePersonalStore } from "../stores/FCMpersonal.js"

export function goToReplayStep(step) {
	const store = useModelStore()

	store.replayStep = step
	funcs.simpleImportWholeFCMmodel(store.replayData[store.replayStep], true)
	history.setupHistoryHighlight(store.computedHistory[store.replayStep][0], store.computedHistory[store.replayStep][3], store.replayStep)
	if (store.viewSettings.showingPlayerIndex !== -1) store.viewSettings.showingPlayerIndex = controller.currentPlayerIndex()
}

export function performStep(amount) {
	const store = useModelStore()
	const personal = usePersonalStore()

	store.clearHistoryHelpers()
	store.clearMessages()
	if (amount === -99) store.replayStep = 0
	if (amount === -9) store.replayStep -= 5
	if (amount === -1) store.replayStep--
	if (amount === 1) store.replayStep++
	if (amount === 9) store.replayStep += 5
	if (amount === 99) store.replayStep = store.replayData.length - 1

	if (store.replayStep < 0) store.replayStep = 0
	if (store.replayStep > store.replayData.length - 1) store.replayStep = store.replayData.length - 1

	// Performing back to my last move
	if (amount === -999) {
		let idx = store.replayStep
		idx--
		while (idx > 0) {
			let histEntry = store.computedHistory[idx]
			if (histEntry[1] === personal.pov) {
				store.replayStep = idx
				break
			}
			idx--
		}
	}

	goToReplayStep(store.replayStep)
}

export function replaySetupKetchupExpansion(playerNumber) {
	const store = useModelStore()
	let max = model.maxUnique(playerNumber)
	let additionalLuxuriesManagerAdded = false

	if (store.startingOptions.fryChefs) {
		store.availableEmployees[rf.FRY_CHEF] = 6
	}
	if (store.startingOptions.kimchi) {
		store.availableEmployees[rf.KIMCHI_MASTER] = max
		store.availableEmployees[rf.LUXURIES_MANAGER]++
		additionalLuxuriesManagerAdded = true
	}
	if (store.startingOptions.sushi) {
		store.availableEmployees[rf.SUSHI_COOK] = 6
		store.availableEmployees[rf.SUSHI_CHEF] = max
		if (!additionalLuxuriesManagerAdded) store.availableEmployees[rf.LUXURIES_MANAGER]++
		additionalLuxuriesManagerAdded = true
	}
	if (store.startingOptions.noodles) {
		store.availableEmployees[rf.NOODLE_COOK] = 6
		store.availableEmployees[rf.NOODLE_CHEF] = max
		if (!additionalLuxuriesManagerAdded) store.availableEmployees[rf.LUXURIES_MANAGER]++
		additionalLuxuriesManagerAdded = true
	}
	if (store.startingOptions.newMilestones) {
		store.availableMilestones.splice(0)
		store.availableMilestones.push(...rf.KETCHUP_NEW_MILESTONES)
	}
	if (store.startingOptions.lobbyists) {
		store.availableEmployees[rf.LOBBYIST] = 6
		if (store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_LOBBYIST_USED)
	}
	if (store.startingOptions.coffee) {
		store.availableEmployees[rf.BARISTA_TRAINEE] = 12
		store.availableEmployees[rf.BARISTA] = 6
		store.availableEmployees[rf.LEAD_BARISTA] = max
		if (!additionalLuxuriesManagerAdded) store.availableEmployees[rf.LUXURIES_MANAGER]++
		additionalLuxuriesManagerAdded = true
		if (store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_COFFEE_SOLD)
	}
	if (store.startingOptions.ketchupMilestone) {
		store.availableMilestones.push(rf.SOMEONE_SELLS_YOUR_DEMAND)
	}
	if (store.startingOptions.nightShift) {
		store.availableEmployees[rf.NIGHT_SHIFT_MANAGER] = max
	}
	if (store.startingOptions.massMarketers) {
		store.availableEmployees[rf.MASS_MARKETEER] = 6
	}

	if (store.startingOptions.ruralMarketers) {
		store.availableEmployees[rf.RURAL_MARKETEER] = 6
		store.availableMilestones.push(rf.FIRST_RURAL_MARKETEER_USED)
		store.availableMarketingCampaigns.push(21, 22, 23, 24)
	}
	if (store.startingOptions.gourmet) {
		store.availableEmployees[rf.GOURMET_FOOD_CRITIC] = 6
		store.availableMarketingCampaigns.push(17, 18, 19, 20)
	}
	if (store.startingOptions.movieStars) {
		store.availableEmployees[rf.B_MOVIE_STAR] = 1
		if (store.players.length >= 4) store.availableEmployees[rf.C_MOVIE_STAR] = 1
		if (store.players.length >= 5) store.availableEmployees[rf.D_MOVIE_STAR] = 1
	}
	if (store.startingOptions.jazzMusicians) store.availableEmployees[rf.JAZZ_MUSICIAN] = 6
	if (store.startingOptions.dumplings) {
		store.availableEmployees[rf.DUMPLING_COOK] = 6
		store.availableEmployees[rf.DUMPLING_CHEF] = max
		if (store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_DUMPLING_SOLD)
	}
	if (store.startingOptions.deliveryDrivers) store.availableEmployees[rf.DELIVERY_DRIVER] = 6
	if (store.startingOptions.hawkers) {
		store.availableMarketingCampaigns.push(25, 26, 27)
		store.availableEmployees[rf.HAWKER_MARKETEER] = 6
	}
	if (store.startingOptions.friedChicken) {
		store.availableEmployees[rf.FRIED_CHICKEN_COOK] = 6
		store.availableEmployees[rf.FRIED_CHICKEN_CHEF] = max
		if (store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_FRIED_CHICKEN_SOLD)
	}
	if (store.startingOptions.stadium && store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_STADIUM_SOLD)
	if (store.startingOptions.mediaLine) {
		store.availableEmployees[rf.TELEMARKETER] = 6
		store.availableEmployees[rf.TV_ANNOUNCER] = 6
		store.availableMarketingCampaigns.push(...rf.TV_CAMPAIGNS, ...rf.PHONE_CAMPAIGNS.slice(0, phone.modern() ? 12 : 6))
		if (store.startingOptions.useMilestones) {
			if (!phone.modern()) store.availableMilestones.push(rf.FIRST_TELEMARKETER_USED)
			store.availableMilestones.push(rf.FIRST_TV_ANNOUNCER_USED)
		}
	}
	if (store.startingOptions.seniorBusinessDeveloper) {
		store.availableEmployees[rf.SENIOR_BUSINESS_DEVELOPER] = max
		if (store.startingOptions.useMilestones) store.availableMilestones.push(rf.FIRST_SENIOR_BUSINESS_DEVELOPER_USED)
	}
	if (store.startingOptions.laborMarket) model.setupLaborMarketExpansion()
}

export function resetDataForReplay() {
	const store = useModelStore()
	store.mediaLine.phoneGroups = {}
	store.mediaLine.headlines = []
	store.mediaLine.doubleCampaigns = []
	store.mediaLine.doubleUsedBy = []
	store.mediaLine.night = { groups: {}, aLinePushers: [] }
	store.replayData.splice(0)

	for (let i = 0; i < store.players.length; i++) {
		store.players[i].restaurants.splice(0)
		store.players[i].money = 0
		store.players[i].bankrupt = false
		store.players[i].employees.splice(0)
		store.players[i].beach.splice(0)
		store.players[i].milestones.splice(0)
		store.players[i].marketers.splice(0)
		store.players[i].resources.splice(0)
		store.players[i].OOBpreference = 0
		store.players[i].additionalCampaignArrayIndex = -1
		store.players[i].additionalMarketedGood.splice(0)
		store.players[i].coffeeShops.splice(0)
		store.players[i].displayName = store.players[i].name
		store.players[i].ceoSlots = 3
	}

	// Reset campaigns
	store.availableMarketingCampaigns.splice(0)
	store.availableMarketingCampaigns.push(...model.baseMarketingCampaigns(store.players.length))

	// Reset employees
	store.availableEmployees.splice(0)
	store.availableEmployees.push(...rf.ORIGINAL_AVAILABLE_EMPLOYEES)
	if (store.players.length < 5) {
		let max = model.maxUnique(store.players.length)
		for (let i = 0; i < rf.BASE_UNIQUE_CARDS.length; i++) {
			store.availableEmployees[rf.BASE_UNIQUE_CARDS[i]] = max
		}
	}

	// Reset MS
	store.availableMilestones.splice(0)
	if (store.startingOptions.useMilestones !== false) {
		store.availableMilestones.push(...rf.BASE_GAME_MILESTONES)
		if (store.startingOptions.noCeoMilestone === true) {
			store.availableMilestones.splice(store.availableMilestones.indexOf(rf.FIRST_100_DOL), 1)
		}
		if (store.startingOptions.noRadioMilestone === true) {
			store.availableMilestones.splice(store.availableMilestones.indexOf(rf.FIRST_RADIO_CAMPAIGN), 1)
		}
	}

	// Reset bank
	if (store.startingOptions.shortGame === true) store.bank = store.players.length * 75
	else store.bank = store.players.length * 50

	// Reset the break state. importFCMmodel infers bankBroken from the loaded
	// (finished) history, so without this the whole replay runs pre-broken:
	// basePrice collapses to the reserve-card price and handleBankBreak takes
	// its end-of-game branch instead of paying the break out.
	store.bankBroken = 0

	// Reset gameflow
	let to = []
	for (let i = 0; i < store.players.length; to[i] = i++);

	store.gameflow.phase = rf.PHASE_SETUP_RESTAURANT1
	store.gameflow.turn = 0
	store.gameflow.turnOrder.splice(0)
	store.gameflow.turnOrder.push(...to)
	store.gameflow.fullTurnOrder.splice(0)
	store.gameflow.fullTurnOrder.push(...to)
	store.gameflow.newTurnOrder.splice(0)
	for (let i = 0; i < store.players.length; i++) store.gameflow.newTurnOrder.push(-1)

	// Reset CEO
	store.ceoLevel = 3

	// Reset expansion
	replaySetupKetchupExpansion(store.players.length)

	// Reset exported data
	store.campaigns.splice(0)
	store.gardens.splice(0)
	store.houses.splice(0)
	store.needs.splice(0)
	store.reserveCards.splice(0)
	for (let i = 0; i < store.players.length; i++) store.reserveCards.push(rf.RES_CARD_NOT_CHOSEN)
	store.freeways.splice(0)
	store.firstPizzas.splice(0)
	store.parks.splice(0)
	store.newRoads.splice(0)
	store.coffeeShopMSplayers.splice(0)
	store.seniorBusinessDeveloper.outTokensUsed = 0

	// Now set them up
	model.setInternalStartingOptions(store.externalStartingOptions)
	context.resetContext()

	// Reset map from seed
	store.mapData.tiles = map.expandMapToFullGrid(window.initData.startingMap, store.players.length)
	map.initCoords()
	view.setMapDisplayTiles()

	// Re-add house 25
	model.addHouse25IfTile20()
}

export function exitReplay() {
	const store = useModelStore()
	store.clearHistoryHelpers()
	store.viewSettings.showReplay = false
	store.viewSettings.generatingReplay = false
	store.viewSettings.replayProgress = 0
	funcs.simpleImportWholeFCMmodel(store.replayResetData)
}

export async function generateReplayData(spoilerFree = false) {
	const store = useModelStore()
	store.viewSettings.generatingReplay = true
	store.viewSettings.replayProgress = 0
	let lastYield = performance.now()

	try {
	resetDataForReplay()
	await funcs.sleep(0)

	for (let i = 0; i < store.computedHistory.length; i++) {
		store.context.highlightHistorySquares.splice(0)

		let playerIdx = store.computedHistory[i][1]
		let action = store.computedHistory[i][0]
		let param = store.computedHistory[i][3]

		setgameflowVars(playerIdx, action)

		if (action === rf.HIST_CHOOSE_RESTAURANT_STARTING_POSITION) replayAddStartingResto(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_RESERVE_CARD) replayChooseReserveCard(i, playerIdx, param)
		else if (action === rf.HIST_NEW_TURN) replayNewTurn(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_TURN_ORDER) replayTurnOrder(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_TURN_ORDER_FORCED) replayTurnOrder(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_TURN_ORDER_AUTO_EARLY) replayTurnOrder(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_TURN_ORDER_AUTO_LATE) replayTurnOrder(i, playerIdx, param)
		else if (action === rf.HIST_HIRE) replayHire(i, playerIdx, param)
		else if (action === rf.HIST_NEW_MILESTONE) replayGetMS(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_STRUCTURE) replayRestructure(i, playerIdx, param)
		else if (action === rf.HIST_START_MARKETING_CAMPAIGN) replayStartMarketingCampaign(i, playerIdx, param)
		else if (action === rf.HIST_START_NS_CAMPAIGN) replayStartNightShiftMarketingCampaign(i, playerIdx, param)
		else if (action === rf.HIST_MARKETING_CAMPAIGN_PHASE) replayMarketingCampaigns(i, playerIdx, param)
		else if (action === rf.HIST_DINNER_TIME) replayDinnerTime(i, playerIdx, param)
		else if (action === rf.HIST_TRAIN) replayTrain(i, store.players[playerIdx], param)
		else if (action === rf.HIST_PRODUCE_FOOD_DRINKS) replayProduce(i, playerIdx, param)
		else if (action === rf.HIST_BUILD_HOUSE) replayAddHouse(i, playerIdx, param)
		else if (action === rf.HIST_BUILD_GARDEN) replayAddGarden(i, playerIdx, param)
		else if (action === rf.HIST_OPEN_RESTAURANT) replayAddResto(i, playerIdx, param)
		else if (action === rf.HIST_MOVE_RESTAURANT) replayMoveResto(i, playerIdx, param)
		else if (action === rf.HIST_RESTO_MAILBOX_MS) replayRestoMailboxMS(i, playerIdx, param)
		else if (action === rf.HIST_LOBBYIST_PARK) replayLobbyist_park(i, playerIdx, param)
		else if (action === rf.HIST_LOBBYIST_ROAD) replayLobbyist_road(i, playerIdx, param)
		else if (action === rf.HIST_COFFE_SHOP_BUILD) replayAddCoffeeShop(i, playerIdx, param)
		else if (action === rf.HIST_COFFE_SHOP_REMOVE) replayRemoveCoffeeShop(i, playerIdx, param)
		else if (action === rf.HIST_PIZZA_BOMB) replayPizzaBomb(i, playerIdx, param)
		else if (action === rf.HIST_CHOOSE_MODULE) replayChooseModule(i, playerIdx, param)
		else if (action === rf.HIST_FIRE) replayFire(i, playerIdx, param)
		else if (action === rf.HIST_RESIGN) replayMissingPlayer(i, store.players[playerIdx], param)
		else if (action === rf.HIST_KICKOUT) replayKickout(i, playerIdx, param)
		else if (action === rf.HIST_DISCOUNT_MILESTONE) replayDiscountManagerMS(i, playerIdx, param)
		else if (action === rf.HIST_SALARY) replaySalary(i, playerIdx, param)
		else if (action === rf.HIST_SALARY_STRICT) replaySalary_strict(i, playerIdx, param)
		else if (action === rf.HIST_ADD_FREEWAY) replayAddFreeway(i, playerIdx, param)
		else if (action === rf.HIST_FRIDGE_RESOURCES) replayFridgeResources(i, playerIdx, param)
		else if (action === rf.HIST_NEW_TILE) replayNewTile(i, playerIdx, param)
		else if (action === rf.HIST_INCOME) replayIncome(i, playerIdx, param)
		else if (action === rf.HIST_BANK_BREAK) replayBankBreak(i, playerIdx, param)
		else if (action === rf.HIST_PRODUCE_KIMCHI) replayProduceKimchi(i, playerIdx, param)
		else if (action === rf.HIST_END_GAME) replayEndGame(i, playerIdx, param)
		else if (action === rf.HIST_FLIP_TO_FRIED_CHICKEN) replayFriedChickenHouse(i, playerIdx, param, false)
		else if (action === rf.HIST_HOUSE_MOVED_OUT) replayFriedChickenHouse(i, playerIdx, param, true)
		else if (action === rf.HIST_STADIUM_ANNOUNCE) replayStadiumAnnounce(i, playerIdx, param)
		else if (action === rf.HIST_TEMPORARY_WORKER) replayTemporaryWorker(i, playerIdx, param)
		else if (action === rf.HIST_HEADHUNT) replayHeadhunt(i, playerIdx, param)
		else if (action === rf.HIST_UNION_ORGANIZER) replayUnionOrganizer(i, playerIdx, param)
		else if (action === rf.HIST_BANK_BAILOUT) replayBankBailout(i, playerIdx, param)
		else if (action === rf.HIST_BAILOUT_CLAIM) replayBailoutClaim(i, playerIdx, param)
		else if (action === rf.HIST_PUBLISH_HEADLINE) replayPublishHeadline(i, playerIdx, param)
	else if (action === rf.HIST_SBD_BUILD_APARTMENT) replaySbdBuildApartment(i, playerIdx, param)
	else if (action === rf.HIST_SBD_MOVE_OUT) replaySbdMoveOut(i, playerIdx, param)

		store.replayData.push(funcs.simpleExportWholeFCMmodel(true))

		if (performance.now() - lastYield > 50) {
			store.viewSettings.replayProgress = Math.round(((i + 1) / store.computedHistory.length) * 100)
			if (typeof requestAnimationFrame !== "undefined") await new Promise((resolve) => requestAnimationFrame(resolve))
			else await funcs.sleep(0)
			lastYield = performance.now()
		}
	}

	store.replayStep = store.replayData.length - 1
	if (spoilerFree) {
		const requested = Math.floor(Number(window.initData.replayStep))
		if (Number.isFinite(requested)) store.replayStep = Math.max(0, Math.min(requested - 1, store.replayData.length - 1))
	}
	goToReplayStep(store.replayStep)
	} finally {
		store.viewSettings.generatingReplay = false
		store.viewSettings.replayProgress = 0
	}
}

export function replayProduceKimchi(historyIndex, playerIndex, param) {
	plyr.addResources(playerIndex, rf.KIMCHI, 1)
}

export function replayTemporaryWorker(historyIndex, playerIndex, param) {
	const store = useModelStore()
	if (param.length >= 4) {
		store.laborMarket.temporaryCampaignOwners[param[3]] = playerIndex
		const effect = store.laborMarket.dailyTemporaryEffects[playerIndex]
		if (effect) effect.usedByRole[rf.MARKETING_TRAINEE] = param[2]
		return
	}
	if (Array.isArray(param[0])) {
		store.laborMarket.dailyTemporaryEffects[playerIndex] = { roles: [...param[0]], limit: param[1], usedByRole: { ...param[2] } }
	} else {
		const roles = Array.from({ length: Math.max(0, param[1] || 0) }, () => param[0])
		const usedByRole = param[2] > 0 ? { [param[0]]: param[2] } : {}
		store.laborMarket.dailyTemporaryEffects[playerIndex] = { roles, limit: param[1], usedByRole }
	}
	const index = store.players[playerIndex].employees.indexOf(rf.TEMPORARY_WORKER)
	if (index > -1) store.players[playerIndex].employees.splice(index, 1)
	store.laborMarket.removedTemporaryWorkers++
}

export function replayHeadhunt(historyIndex, playerIndex, param) {
	const store = useModelStore()
	const [targetPlayerIndex, employee, cost, deferredSalary] = param
	const target = store.players[targetPlayerIndex]
	const actor = store.players[playerIndex]
	const index = target?.beach.indexOf(employee) ?? -1
	if (!actor || !target || index < 0) return
	target.beach.splice(index, 1)
	actor.beach.push(employee)
	if (deferredSalary === 1) {
		if (!Array.isArray(store.laborMarket.pendingHeadhuntSalaries[playerIndex])) store.laborMarket.pendingHeadhuntSalaries[playerIndex] = []
		store.laborMarket.pendingHeadhuntSalaries[playerIndex].push({ employee, cost })
	} else {
		// Histories created before Labor Market save version 3 used immediate payment.
		actor.money -= cost
		target.money += cost
	}
}

export function replayUnionOrganizer(historyIndex, playerIndex, param) {
	const store = useModelStore()
	for (const player of store.players) {
		player.beach = player.beach.filter((employee) => employee !== rf.UNION_ORGANIZER)
		player.employees = player.employees.filter((employee) => employee !== rf.UNION_ORGANIZER)
	}
	store.laborMarket.workedCounts = Array.isArray(param[2]) ? [...param[2]] : []
	const nextHolders = Array.isArray(param[1]) ? param[1] : (param[1] >= 0 ? [param[1]] : [])
	store.laborMarket.unionHolders = [...nextHolders]
	store.laborMarket.pendingUnionHolders = [...nextHolders]
	for (const holder of nextHolders) if (store.players[holder]) store.players[holder].beach.push(rf.UNION_ORGANIZER)
	store.availableEmployees[rf.UNION_ORGANIZER] = Math.max(0, store.players.length - nextHolders.length)
}

// Stadium mod: restore the announcement from history (no RNG on replay)
export function replayStadiumAnnounce(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.stadium.announcement = { gameNumber: param[0], food: param[1], units: param[2] }
}

// Second Bailout mod: apply the city's cash injection (bankBroken already set by handleBankBreak)
export function replayBankBailout(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.bank += param[0]
}

// Second Bailout mod: grant the claimed employee (or nothing on decline). Not a hire.
export function replayBailoutClaim(historyIndex, playerIndex, param) {
	const store = useModelStore()
	const employeeId = param[0]
	if (employeeId !== -1) {
		store.availableEmployees[employeeId]--
		store.players[playerIndex].beach.push(employeeId)
	}
}

// Fried Chicken mod: state is recomputed by replayDinnerTime -> doDinnerTime(true),
// so these handlers only reproduce the board highlights
export function replayFriedChickenHouse(historyIndex, playerIndex, param, movedOut) {
	const store = useModelStore()
	for (let h = 0; h < param.length; h++) {
		const houseNumber = movedOut ? param[h] : param[h][0]
		const houseIndex = map.findIndexForHouse(houseNumber)
		if (houseIndex === -1) continue
		const houseData = store.houses.find((hs) => hs.number === houseNumber)
		store.context.highlightHistorySquares.push(...history.footprintSquares(houseIndex, houseData ? houseData.rotated : 1))
	}
}

// Senior Business Developer mod: unlike Fried Chicken, the eviction happens during
// the working day (not dinnertime), so replay MUST call model.evictHouse() to
// restore pendingMoveOut / sbdEvictedTurn before the next HIST_DINNER_TIME replays.
export function replaySbdBuildApartment(historyIndex, playerIndex, param) {
	const store = useModelStore()
	const index = funcs.importIndex(param[0])
	const apartmentNumber = param[1]

	model.addApartment(apartmentNumber, index)
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) store.context.highlightHistorySquares.push(index + i + j * rf.ssW)
}

export function replaySbdMoveOut(historyIndex, playerIndex, param) {
	const store = useModelStore()
	// Compact payload is [houseNumber]; accept the earlier [index, houseNumber] too.
	const houseNumber = param.length > 1 ? param[1] : param[0]
	const index = param.length > 1 ? funcs.importIndex(param[0]) : map.findIndexForHouse(houseNumber)

	model.evictHouse(houseNumber)
	store.seniorBusinessDeveloper.outTokensUsed++
	if (index >= 0) {
		const size = rf.APARTMENTS.includes(houseNumber) ? 3 : 2
		store.context.highlightHistorySquares.push(...map.giveAllSpaceForAToken(index, size, size))
	}
}

export function replayNewTile(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let tileID = param[1]
	let tileRotation = param[2]
	let tileArrIndex = param[3] * 2

	map.addTileToMap(tileID, tileArrIndex, tileRotation)
	view.setMapDisplayTiles()

	if (tileID === 20) model.addHouse25IfTile20()

	let tileIndex = funcs.importIndex(param[0])
	store.context.highlightHistorySquares.push(tileIndex)
	for (let i = 0; i < store.mapData.coords.length; i++) if (i !== tileIndex && map.onTheSameTile(tileIndex, i)) store.context.highlightHistorySquares.push(i)
}

export function replaySalary(historyIndex, playerIndex, param) {
	const store = useModelStore()
	for (let i = 0; i < param.length; i++) {
		store.bank += takeSalaryFromPlayer(i, param[i][0])
		clearPendingHeadhuntSalary(i)
	}
}

export function replaySalary_strict(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.bank += takeSalaryFromPlayer(playerIndex, param[0])
	clearPendingHeadhuntSalary(playerIndex)
	// NB the paid in food exact items are never stored, just the amount
	// Nothing needs doing here; just the net money adjusting
}

// Returns the amount that reaches the bank: a trainer absorbs any overdraft
function takeSalaryFromPlayer(playerIndex, due) {
	const store = useModelStore()
	store.players[playerIndex].money -= due
	if (plyr.hasMilestone(playerIndex, rf.FIRST_TRAINER_USED) && store.players[playerIndex].money < 0) {
		// Add the negative to the due
		due += store.players[playerIndex].money
		store.players[playerIndex].money = 0
	}
	return due
}

function clearPendingHeadhuntSalary(playerIndex) {
	const store = useModelStore()
	if (Array.isArray(store.laborMarket.pendingHeadhuntSalaries)) store.laborMarket.pendingHeadhuntSalaries[playerIndex] = []
}

export function replayIncome(historyIndex, playerIndex, param) {
	// SUMMARY ONLY - ALL DONE IN DINNERTIME PHASE
}

export function replayFridgeResources(historyIndex, playerIndex, param) {
	const store = useModelStore()
	const playerObj = store.players[playerIndex]
	playerObj.resources.splice(0)
	for (let i = 0; i < param.length; i++) {
		plyr.addResources(playerIndex, param[i], 1)
	}
}

// Media Line mod: headlines are published during a working day and only modify
// the NEXT turn's dinner (giveHeadlineTotal matches turn - 1), so recording the
// current replay turn here replays the timing exactly like live play.
export function replayPublishHeadline(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.mediaLine.headlines.push({ turn: store.gameflow.turn, playerIndex: playerIndex, value: param[0] })
}

export function replayDinnerTime(historyIndex, playerIndex, param) {
	const store = useModelStore()
	// Live play logs sales milestones immediately BEFORE the dinner entry but awards them
	// AFTER the dinner's bonus calc (FCMrules doDinnerTime), so the sale that earns a
	// milestone never gets its own perk. On replay the milestone would already be active
	// here (replayGetMS ran on the preceding history entry), so the first fried chicken
	// sale wrongly picks up the FIRST_FRIED_CHICKEN_SOLD +$5 bonus. Temporarily hide any
	// fried chicken milestone logged for this dinner so the recomputed bonus matches live.
	const suppressedFC = []
	for (let idx = historyIndex - 1; idx >= 0; idx--) {
		const entry = store.computedHistory[idx]
		if (entry[0] !== rf.HIST_NEW_MILESTONE) break
		if (!entry[3] || entry[3][0] !== rf.FIRST_FRIED_CHICKEN_SOLD) continue
		const playerObj = store.players[entry[1]]
		if (!playerObj) continue
		const pos = playerObj.milestones.indexOf(rf.FIRST_FRIED_CHICKEN_SOLD)
		if (pos > -1) {
			playerObj.milestones.splice(pos, 1)
			suppressedFC.push(playerObj)
		}
	}
	rules.doDinnerTime(true)
	suppressedFC.forEach((playerObj) => playerObj.milestones.push(rf.FIRST_FRIED_CHICKEN_SOLD))
}

export function replayTrain(historyIndex, playerObj, param) {
	const store = useModelStore()
	for (let i = 0; i < param.length; i += 2) {
		let fromNum = param[i]
		let toNum = param[i + 1]
		let fromStructure = false
		let fromHiring = false
		if (fromNum === -1) fromHiring = true

		if (fromNum >= 50) {
			fromNum -= 50
			fromStructure = true
		}

		// If it's from hiring
		if (fromHiring) {
			// Don't readd any employees
			// Add the new train to the beach, and remove from available
			store.availableEmployees[toNum]--
			playerObj.beach.push(toNum)
		}
		// else if it's from structure, remove from structure, and add to available
		else if (fromStructure) {
			const balancedManager = isBalancedNightShiftEnabled(store.startingOptions) && toNum === rf.NIGHT_SHIFT_MANAGER && [rf.MANAGEMENT_TRAINEE, rf.JUNIOR_VICE_PRESIDENT].includes(fromNum)
			const organization = balancedManager ? previewTrainingOrganization(playerObj, [], {employee:fromNum}, toNum) : null
			if (organization && !organization.legal) throw new Error('Invalid night manager training history organization')
			if (organization) playerObj.employees.splice(0, playerObj.employees.length, ...organization.employees)
			else playerObj.employees.splice(playerObj.employees.indexOf(fromNum), 1)
			store.availableEmployees[fromNum]++
			store.availableEmployees[toNum]--
			if (!organization) playerObj.employees.push(toNum)
		} else {
			if (playerObj.beach.indexOf(fromNum) > -1) playerObj.beach.splice(playerObj.beach.indexOf(fromNum), 1)
			store.availableEmployees[fromNum]++
			store.availableEmployees[toNum]--
			playerObj.beach.push(toNum)
		}
	}
}

export function replayProduce(historyIndex, playerIndex, param) {
	for (let i = 0; i < param[1].length; i++) {
		for (let j = 0; j < param[1][i]; j++) plyr.addResources(playerIndex, i, 1)
	}
}

export function replayAddHouse(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let houseIndex = funcs.importIndex(param[0])
	let houseNumber = param[1]
	// Old entries omitted rotation for the common case; missing means 1 (landscape)
	let rotation = param.length > 2 ? param[2] : 1
	if (rotation === true) rotation = 1
	if (rotation === false) rotation = 0
	model.addHouse(houseNumber, houseIndex, rotation)
	store.context.highlightHistorySquares.push(...history.footprintSquares(houseIndex, rotation))
}

export function replayAddGarden(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let gardenIndex = funcs.importIndex(param[0])
	let houseNumber = param[1]
	let rotated = true
	if (param.length > 2 && param[2] === 0) rotated = false

	model.addGarden(gardenIndex, rotated, houseNumber)
	store.context.highlightHistorySquares.push(gardenIndex)
	if (!rotated) store.context.highlightHistorySquares.push(gardenIndex + 1)
	else store.context.highlightHistorySquares.push(gardenIndex + rf.ssW)
}

export function replayAddResto(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let restoIndex = funcs.importIndex(param[0])
	let localManager = param[1] === 1
	let rotation = 3
	if (param.length > 2) rotation = param[2]

	model.addRestaurant_core(playerIndex, restoIndex, rotation, !localManager)
	store.context.highlightHistorySquares = [restoIndex, restoIndex + 1, restoIndex + rf.ssW, restoIndex + rf.ssW + 1]
}

export function replayMoveResto(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let newRestoIndex = funcs.importIndex(param[0])
	let oldRestoIndex = funcs.importIndex(param[1])
	let rotation = 3
	if (param.length > 2) rotation = param[2]

	model.removeRestaurant(playerIndex, oldRestoIndex)
	model.addRestaurant_core(playerIndex, newRestoIndex, rotation, true)
	store.context.highlightHistorySquares = [newRestoIndex, newRestoIndex + 1, newRestoIndex + rf.ssW, newRestoIndex + rf.ssW + 1, oldRestoIndex, oldRestoIndex + 1, oldRestoIndex + rf.ssW, oldRestoIndex + rf.ssW + 1]
}

export function replayLobbyist_park(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let parkIndex = funcs.importIndex(param[0])
	let parkVariety = param[1]
	let rotation = 0
	let flipped = false
	if (param.length >= 3) rotation = param[2]
	if (param.length >= 4) flipped = param[3] === 1

	// variety, rotation, flipped
	let parkModel = rf.getParkModel(parkVariety, rotation, flipped)
	model.addPark(parkIndex, parkVariety, rotation, flipped, parkModel)

	// Shift index back to top left of object
	if (parkModel[0][0] === 0 && parkModel[0][1] === 0) parkIndex -= 2
	else if (parkModel[0][0] === 0) parkIndex -= 1

	// Now the index is in the correct place, go thru the object and edit coords
	for (let y = 0; y < parkModel.length; y++) {
		for (let x = 0; x < parkModel[y].length; x++) {
			if (parkModel[y][x] === 1) store.context.highlightHistorySquares.push(parkIndex + x + store.mapData.dimensions[0] * 5 * y)
		}
	}
}

export function replayLobbyist_road(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let roadIndex = funcs.importIndex(param[0])
	let roadVariety = param[1]
	let rotation = 0
	if (param.length >= 3) rotation = param[2]
	model.addNewRoad(roadIndex, roadVariety, rotation, store.gameflow.turn)
	if (roadVariety !== 2) {
		let roadLength = 2
		if (roadVariety === 1) roadLength = 4
		if (rotation === 0) for (let i = 0; i < roadLength; i++) store.context.highlightHistorySquares.push(roadIndex + i)
		else if (rotation === 1) for (let i = 0; i < roadLength; i++) store.context.highlightHistorySquares.push(roadIndex + rf.ssW * i)
	} else if (roadVariety === 2) {
		if (rotation !== 2) store.context.highlightHistorySquares.push(roadIndex)
		if (rotation !== 3) store.context.highlightHistorySquares.push(roadIndex + 1)
		if (rotation !== 0) store.context.highlightHistorySquares.push(roadIndex + rf.ssW + 1)
		if (rotation !== 1) store.context.highlightHistorySquares.push(roadIndex + rf.ssW)
	}
}

export function replayBankBreak(historyIndex, playerIndex, param) {
	const store = useModelStore()
	// TODO change ceo slots?
	store.bank += param[0]
}

export function replayEndGame(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_GAME_OVER
	// Match the finished-game page: sort by money (tie: previous order), winner first
	store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder].sort((a, b) => {
		const moneyDiff = store.players[b].money - store.players[a].money
		if (moneyDiff !== 0) return moneyDiff
		return store.gameflow.fullTurnOrder.indexOf(a) - store.gameflow.fullTurnOrder.indexOf(b)
	})
	store.gameflow.fullTurnOrder = [...store.gameflow.turnOrder]
	const winnerIdx = param[0]
	if (typeof winnerIdx === "number" && winnerIdx > -1 && store.gameflow.fullTurnOrder[0] !== winnerIdx) {
		const idxInOrder = store.gameflow.fullTurnOrder.indexOf(winnerIdx)
		store.gameflow.fullTurnOrder.splice(idxInOrder, 1)
		store.gameflow.fullTurnOrder.unshift(winnerIdx)
		store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
	}
}

export function replayAddCoffeeShop(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let coffeShopIndex = funcs.importIndex(param[0])
	model.addCoffeeShop(playerIndex, coffeShopIndex)
	store.context.highlightHistorySquares.push(coffeShopIndex)
}

export function replayRemoveCoffeeShop(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let coffeShopIndex = funcs.importIndex(param[0])
	model.removeCoffeeShop(playerIndex, coffeShopIndex)
	store.context.highlightHistorySquares.push(coffeShopIndex)
}

export function replayPizzaBomb(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let radioIndex = funcs.importIndex(param[0])
	let radioNum = 1
	if (param.length > 1) radioNum = param[1]

	model.addMarketingCampaign(radioNum, radioIndex, false, rf.PIZZA, 2)
	store.context.highlightHistorySquares.push(radioIndex)
}

export function replayChooseModule(historyIndex, playerIndex, param) {}

export function replayFire(historyIndex, playerIndex, param) {
	const store = useModelStore()
	for (let i = 0; i < param.length; i++) {
		plyr.fireEmployee(playerIndex, param[i])
		store.availableEmployees[rf.decodeFiredEmployee(param[i])]++
	}
}

export function replayMissingPlayer(historyIndex, playerObj, param) {
	if ((playerObj.money ?? 0) > 0) playerObj.money *= -1
}

export function replayKickout(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let kickedPlayerIndex = param[0]
	bot.makeBot(store.players[kickedPlayerIndex])
}

// The entry is only logged when live play actually took the $100, so apply it
// unconditionally.
export function replayDiscountManagerMS(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.bank -= 100
}

export function replayAddFreeway(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let index = funcs.importIndex(param[0])
	let rotated = param[1] === 1
	let sides = param[2] === 1

	let highlightIndex = index
	// if on sides
	if (sides) {
		if (map.isIndexOnLeftEdgeOfMap(index, 1)) {
			highlightIndex--
			if (!rotated) store.context.highlightHistorySquares.push(highlightIndex, highlightIndex - 1, highlightIndex - 2)
			else store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + rf.ssW, highlightIndex + rf.ssW * 2)
		} else {
			highlightIndex++
			if (!rotated) store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + 1, highlightIndex + 2)
			else store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + rf.ssW, highlightIndex + rf.ssW * 2)
		}
	}
	// if on top/bot
	else {
		if (map.isIndexOnBottomEdgeOfMap(index, 1)) {
			highlightIndex += rf.ssW
			if (!rotated) store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + 1, highlightIndex + 2)
			else store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + rf.ssW, highlightIndex + rf.ssW * 2)
		} else {
			highlightIndex -= rf.ssW
			if (!rotated) store.context.highlightHistorySquares.push(highlightIndex, highlightIndex + 1, highlightIndex + 2)
			else store.context.highlightHistorySquares.push(highlightIndex, highlightIndex - rf.ssW, highlightIndex - rf.ssW * 2)
		}
	}
	model.addFreeway(index, rotated, sides)
}

export function replayMarketingCampaigns(historyIndex, playerIndex, param) {
	// Live play repeats the whole phase once per Mass Marketeer and only ticks
	// campaign durations down on the final repeat; it tags every earlier repeat's
	// history payload with a bare loop index. Every campaign entry in the payload
	// is an array, so a trailing number means "not the final pass".
	const isFinalPass = !param || param.length === 0 || !Array.isArray(param[param.length - 1])
	rules.doMarketingCampaigns(true, isFinalPass, param)
}

export function replayStartMarketingCampaign(historyIndex, playerIndex, param) {
	const store = useModelStore()
	/*
		0 = campaign Number
		1 = index
		2 = good - EITHER num OR [secondGood, good] if MS
		3? = employee - IF IT CANNOT BE INFERRED, if campaign number >=4 <=16
		4? = rotation
		5 = duration IF NOT INFINITE
		*/
	let campaignNumber = param[0]
	// Media Line mod: TV channels log the chosen house NUMBERS in place of a
	// board index. New-rule phones use the whole-group replay path.
	if (phone.modern() && phone.isPhone(campaignNumber)) return phone.replayPlacement(playerIndex, param)
	// board index (they have no token); phone tokens log a normal board index
	const isTV = rf.TV_CAMPAIGNS.includes(campaignNumber)
	const isPhone = campaignNumber >= 30 && campaignNumber <= 35
	// Media Line mod: a non-default marketer is logged last as [employee] (index 3+ is never otherwise an array)
	const loggedMarketer = param.length > 3 && Array.isArray(param[param.length - 1]) ? param[param.length - 1][0] : -1
	if (loggedMarketer !== -1) param = param.slice(0, -1)
	let tvHouses = []
	let campaignIndex = -1
	if (isTV) tvHouses = [...param[1]]
	else campaignIndex = funcs.importIndex(param[1])
	let good = -1
	let secondGood = -1
	if (typeof param[2] === "object") {
		// Live play logs [secondGood, good] (see FCMcontroller placeMarketingCampaign)
		good = param[2][1]
		secondGood = param[2][0]
	} else good = param[2]
	let paramIdx = 3
	let campaignEmployee = -1
	if (campaignNumber <= 3 || campaignNumber >= 17) {
		if (campaignNumber <= 3) campaignEmployee = rf.BRAND_DIRECTOR
		else if (campaignNumber >= 17 && campaignNumber <= 20) campaignEmployee = rf.GOURMET_FOOD_CRITIC
		else if (campaignNumber >= 21 && campaignNumber <= 24) campaignEmployee = rf.RURAL_MARKETEER
		// Media Line mod
		else if (isTV) campaignEmployee = rf.TV_ANNOUNCER
		else if (isPhone) campaignEmployee = rf.TELEMARKETER
		if (loggedMarketer !== -1) campaignEmployee = loggedMarketer
	}
	// Otherwise need to read in the employee
	else {
		campaignEmployee = param[paramIdx]
		paramIdx++
	}
	let campaignRotated = 0
	if (rf.ROTATABLE_CAMPAIGNS.includes(campaignNumber)) {
		campaignRotated = param[paramIdx]
		paramIdx++
	}

	let durationNum = 9
	if (param.length > paramIdx) durationNum = param[paramIdx]

	// Check for the Mailbox MS
	let restoMS = false
	if (store.computedHistory[historyIndex - 1][0] === rf.HIST_NEW_MILESTONE && store.computedHistory[historyIndex - 1][3][0] === rf.FIRST_CAMPAIGN_MANAGER_USED) {
		restoMS = true
	}
	// A Temporary Worker campaign has no physical marketer to move. Its
	// ownership history is emitted immediately before the ordinary campaign
	// entry, so the replay can distinguish it without changing the legacy
	// campaign-history payload.
	const temporaryCampaign = store.laborMarket.temporaryCampaignOwners[campaignNumber] === playerIndex
	// Media Line mod: the second phone token of a telemarketer (or a TV
	// announcer / brand director in phone-compat mode) hangs off the
	// same employee (live play used addCampaignToMarketer, no employee moved).
	// New saves flag it explicitly after the duration; older saves fall back to
	// "the telemarketer already left the bench" (only reliable with one copy).
	const chainedPhone = isPhone && param.length > paramIdx + 1 && param[paramIdx + 1] === 1
	const secondPhoneToken = isPhone && (chainedPhone || store.players[playerIndex].employees.indexOf(campaignEmployee) === -1)
	if (!temporaryCampaign) {
		if (restoMS || secondPhoneToken) plyr.addCampaignToMarketer(playerIndex, campaignEmployee, campaignNumber)
		else plyr.sendPlayerMarketerToMarket(playerIndex, campaignEmployee, campaignNumber, false, false)
	}

	let height = rf.MARKETING_CAMPAIGNS[campaignNumber].height
	let width = rf.MARKETING_CAMPAIGNS[campaignNumber].width

	if (campaignNumber === 4) [width, height] = [height, width]
	if (campaignRotated === 1) [width, height] = [height, width]

	let highlightIndex = campaignIndex

	if (rf.MARKETING_CAMPAIGNS[campaignNumber].type === rf.AIRPLANE) {
		// If rotated, and thus on sides
		if (campaignRotated === 1) {
			let widthOnLeft = width
			if (widthOnLeft === 2) widthOnLeft = 1
			if (map.isIndexOnLeftEdgeOfMap(campaignIndex, widthOnLeft)) highlightIndex -= 1 * width
			else highlightIndex += 1
		}
		// If on top/bottom
		else {
			let widthOnBottom = width
			if (param[1] === 4) widthOnBottom = 1
			if (map.isIndexOnBottomEdgeOfMap(campaignIndex, widthOnBottom)) highlightIndex += rf.ssW
			else highlightIndex -= rf.ssW * height
		}
	}

	if (campaignNumber <= 16) {
		for (let i = 0; i < height; i++) {
			for (let j = 0; j < width; j++) {
				store.context.highlightHistorySquares.push(highlightIndex + j + rf.ssW * i)
			}
		}
	} else if (campaignNumber >= 25 && campaignNumber <= 27) {
		store.context.highlightHistorySquares.push(...funcs.importIndexes(param[1]))
	}
	model.addMarketingCampaign(campaignNumber, campaignIndex, campaignRotated === 1, good, durationNum, isTV ? tvHouses : undefined)
	if (secondGood >= 0) {
		store.players[playerIndex].additionalMarketedGood = [campaignNumber, secondGood]
	}

	// Media Line mod: milestone 2 (First TV Announcer Used) latches the holder's
	// first TV campaign. Live play awards the milestone right AFTER this history
	// entry (giveMarketingMilestones trails placeMarketingCampaign), so look
	// ahead for it when the holder does not have it replayed yet.
	if (isTV && !store.mediaLine.doubleUsedBy.includes(playerIndex)) {
		const nextEntry = store.computedHistory[historyIndex + 1]
		const milestoneEarnedHere = nextEntry && nextEntry[0] === rf.HIST_NEW_MILESTONE && nextEntry[1] === playerIndex && Array.isArray(nextEntry[3]) && nextEntry[3][0] === rf.FIRST_TV_ANNOUNCER_USED
		if (plyr.hasMilestone(playerIndex, rf.FIRST_TV_ANNOUNCER_USED) || milestoneEarnedHere) {
			store.mediaLine.doubleCampaigns.push(campaignNumber)
			store.mediaLine.doubleUsedBy.push(playerIndex)
		}
	}
}

export function replayRestoMailboxMS(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let campaignNumber = param[0]
	let campaignIndex = funcs.importIndex(param[1])
	let campaignGood = param[2]

	model.addMarketingCampaign(campaignNumber, campaignIndex, false, campaignGood, 9)
	store.context.highlightHistorySquares = [campaignIndex]
	if (campaignNumber === 7 || campaignNumber === 8) store.context.highlightHistorySquares.push(campaignIndex + 1, campaignIndex + rf.ssW, campaignIndex + rf.ssW + 1)
}

export function replayStartNightShiftMarketingCampaign(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let campaignNumber = param[0]
	let campaignIndex = funcs.importIndex(param[1])
	let campaignGood = param[2]
	let campaignDuration = param[3]
	let campaignEmployee = rf.MARKETING_TRAINEE

	let campaignRotated = 0
	if (param.length >= 5) campaignRotated = param[4]

	// Live play can swap the attachment when the second campaign lasts longer.
	// Only cross this confirmation's contiguous milestone records (legacy puts
	// 18/19 after marketing; choice histories put them before it). Never borrow
	// a campaign from another player or across an unrelated intervening action.
	let previousIndex = historyIndex - 1
	while (previousIndex >= 0) {
		const entry = store.computedHistory[previousIndex]
		if (entry[0] !== rf.HIST_NEW_MILESTONE || entry[1] !== playerIndex || ![rf.FIRST_MARKETEER_USED, rf.FIRST_MARKETING_TRAINEE_USED].includes(entry[3]?.[0])) break
		previousIndex--
	}
	const previous = store.computedHistory[previousIndex]
	const firstCampaign = previous?.[0] === rf.HIST_START_MARKETING_CAMPAIGN && previous[1] === playerIndex
		? store.campaigns.find((campaign) => campaign.number === previous[3][0]) : undefined
	const firstMarketer = firstCampaign && store.players[playerIndex].marketers.find((marketer) => marketer.campaign === firstCampaign.number && marketer.marketer === campaignEmployee)
	const swappingNSmarketer = Boolean(firstMarketer && firstCampaign.duration === 1 && campaignDuration === 2)
	if (swappingNSmarketer) firstMarketer.nightShift = true
	plyr.sendPlayerMarketerToMarket(playerIndex, campaignEmployee, campaignNumber, !swappingNSmarketer, swappingNSmarketer)

	let height = rf.MARKETING_CAMPAIGNS[campaignNumber].height
	let width = rf.MARKETING_CAMPAIGNS[campaignNumber].width
	if (campaignRotated === 1) [width, height] = [height, width]

	for (let i = 0; i < height; i++) {
		for (let j = 0; j < width; j++) {
			store.context.highlightHistorySquares.push(campaignIndex + j + rf.ssW * i)
		}
	}
	model.addMarketingCampaign(campaignNumber, campaignIndex, campaignRotated === 1, campaignGood, campaignDuration)

	store.context.highlightHistorySquares = [campaignIndex]
	// TODO add the other highlight sqs
}

export function replayRestructure(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.players[playerIndex].beach = [...param[1]]
	store.players[playerIndex].employees = [...param[0]]
}

export function replayGetMS(historyIndex, playerIndex, param) {
	const store = useModelStore()
	const playerObj = store.players[playerIndex]
	if (param[0] === rf.FIRST_MARKETING_TRAINEE_USED) {
		// The recorded payload, not today's room flags, defines the reward.
		if (store.availableMilestones.includes(param[0]) && !plyr.hasMilestone(playerIndex, param[0])) {
			plyr.addMilestone(playerIndex, param[0])
			if (param.length === 1) {
				model.giveEmployeeIfAvailable(playerIndex, rf.KITCHEN_TRAINEE)
				model.giveEmployeeIfAvailable(playerIndex, rf.ERRAND_BOY)
			} else if (param[1] === rf.KITCHEN_TRAINEE || param[1] === rf.ERRAND_BOY) model.giveEmployeeIfAvailable(playerIndex, param[1])
		}
	} else plyr.awardMilestone(playerIndex, param[0], true)
	if (param[0] === rf.FIRST_THROW_AWAY) {
		playerObj.resources.splice(0)
	}
	if (param[0] === rf.FIRST_100_DOL && plyr.hasEmployee(playerIndex, rf.CFO)) plyr.fireEmployee(playerIndex, rf.CFO)
}

export function replayHire(historyIndex, playerIndex, param) {
	const store = useModelStore()
	for (let i = 0; i < param.length; i++) {
		store.players[playerIndex].beach.push(param[i])
		store.availableEmployees[param[i]]--
	}
}

export function replayTurnOrder(historyIndex, playerIndex, param) {
	const store = useModelStore()
	// Short games (and some older histories) start turn 1 without logging a
	// HIST_NEW_TURN; the first turn order choice means turn 1 has begun.
	// Mirrors the same inference in importFCMmodel.
	if (store.gameflow.turn === 0) store.gameflow.turn = 1
	const turnOrderActions = [rf.HIST_CHOOSE_TURN_ORDER, rf.HIST_CHOOSE_TURN_ORDER_FORCED, rf.HIST_CHOOSE_TURN_ORDER_AUTO_EARLY, rf.HIST_CHOOSE_TURN_ORDER_AUTO_LATE]
	if (turnOrderActions.includes(store.computedHistory[historyIndex][0])) store.gameflow.newTurnOrder[param[0]] = playerIndex

	if (!store.gameflow.newTurnOrder.includes(-1)) {
		store.gameflow.fullTurnOrder = [...store.gameflow.newTurnOrder]
		store.gameflow.turnOrder = [...store.gameflow.newTurnOrder]
		store.gameflow.newTurnOrder.splice(0)
		for (let i = 0; i < store.players.length; i++) store.gameflow.newTurnOrder.push(-1)
	}
}

export function replayNewTurn(historyIndex, playerIndex, param) {
	const store = useModelStore()
	// Live play records the turn it is starting in param[0]; use it rather than
	// counting entries, since some histories have no HIST_NEW_TURN for turn 1
	const newTurn = Array.isArray(param) && typeof param[0] === "number" ? param[0] : store.gameflow.turn + 1
	if (newTurn === 1) {
		store.gameflow.phase = rf.PHASE_TURN_ORDER
		store.gameflow.turnOrder.reverse()
	} else store.gameflow.phase = rf.PHASE_RESTRUCTURING

	store.gameflow.newTurnOrder.splice(0)
	for (let i = 0; i < store.players.length; i++) store.gameflow.newTurnOrder.push(-1)

	for (let i = 0; i < store.players.length; i++) {
		// No fridge: live play throws the fridge away at the payday -> cleanup
		// transition (before HIST_PRODUCE_KIMCHI), so all that survives here is
		// the kimchi that entry already added. Fridge owners keep everything, so
		// wiping (and re-adding kimchi) for them would duplicate items.
		if (plyr.hasFridge(i)) continue
		funcs.removeItemAll(store.players[i].resources, rf.COFFEE)
		const hadKimchi = plyr.playerHasResources(i, rf.KIMCHI)
		store.players[i].resources.splice(0)
		if (hadKimchi) plyr.addResources(i, rf.KIMCHI)
	}

	model.clearForNewTurn()
	model.startLaborMarketTurn()
	store.gameflow.turn = newTurn
}

export function replayChooseReserveCard(historyIndex, playerIndex, param) {
	const store = useModelStore()
	store.gameflow.phase = rf.PHASE_SETUP_RESERVE
	store.reserveCards[playerIndex] = param[0]
}

export function replayAddStartingResto(historyIndex, playerIndex, param) {
	const store = useModelStore()
	let restoIndex = funcs.importIndex(param[0])

	// Assume rotation = 3
	let rotation = 3
	if (param.length > 1) rotation = param[1]

	model.addRestaurant_core(playerIndex, restoIndex, rotation, true)
	store.context.highlightHistorySquares = [restoIndex, restoIndex + 1, restoIndex + rf.ssW, restoIndex + rf.ssW + 1]
}

export function setgameflowVars(playerIndex, action) {
	const store = useModelStore()
	if (action === rf.HIST_SETUP_GAME) playerIndex = -1

	if (action === rf.HIST_CHOOSE_RESTAURANT_STARTING_POSITION) store.gameflow.phase = rf.PHASE_SETUP_RESTAURANT1
	else if (action === rf.HIST_CHOOSE_RESERVE_CARD) store.gameflow.phase = rf.PHASE_SETUP_RESERVE
	else if (action === rf.HIST_CHOOSE_STRUCTURE) store.gameflow.phase = rf.PHASE_RESTRUCTURING
	else if (action === rf.HIST_CHOOSE_TURN_ORDER) store.gameflow.phase = rf.PHASE_TURN_ORDER
	else if (action === rf.HIST_CHOOSE_TURN_ORDER_FORCED) store.gameflow.phase = rf.PHASE_TURN_ORDER
	else if (action === rf.HIST_CHOOSE_TURN_ORDER_AUTO_EARLY) store.gameflow.phase = rf.PHASE_TURN_ORDER
	else if (action === rf.HIST_CHOOSE_TURN_ORDER_AUTO_LATE) store.gameflow.phase = rf.PHASE_TURN_ORDER
	else if (action === rf.HIST_HIRE) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_TRAIN) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_COFFE_SHOP_BUILD) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_COFFE_SHOP_REMOVE) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_START_MARKETING_CAMPAIGN) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_PRODUCE_FOOD_DRINKS) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_LOBBYIST_PARK) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_LOBBYIST_ROAD) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_BUILD_HOUSE) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_BUILD_GARDEN) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_OPEN_RESTAURANT) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_MOVE_RESTAURANT) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_DINNER_TIME) store.gameflow.phase = rf.PHASE_DINNERTIME
	else if (action === rf.HIST_COFFEE_SALE) store.gameflow.phase = rf.PHASE_DINNERTIME
	else if (action === rf.HIST_FIRE) store.gameflow.phase = rf.PHASE_PAYDAY
	else if (action === rf.HIST_SALARY) store.gameflow.phase = rf.PHASE_PAYDAY
	else if (action === rf.HIST_MARKETING_CAMPAIGN_PHASE) store.gameflow.phase = rf.PHASE_MARKETING_CAMPAIGNS
	else if (action === rf.HIST_MARKETING_EARNING) store.gameflow.phase = rf.PHASE_MARKETING_CAMPAIGNS
	else if (action === rf.HIST_FRIDGE_RESOURCES) store.gameflow.phase = rf.PHASE_CLEAN_UP
	else if (action === rf.HIST_NEW_TURN) store.gameflow.phase = rf.PHASE_RESTRUCTURING
	else if (action === rf.HIST_PIZZA_BOMB) store.gameflow.phase = rf.PHASE_PIZZA_BOMB
	else if (action === rf.HIST_CHOOSE_MODULE) store.gameflow.phase = rf.PHASE_SETUP_MODULES
	else if (action === rf.HIST_TEMPORARY_WORKER || action === rf.HIST_HEADHUNT) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_PUBLISH_HEADLINE) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_SBD_BUILD_APARTMENT || action === rf.HIST_SBD_MOVE_OUT) store.gameflow.phase = rf.PHASE_WORKING_DAY
	else if (action === rf.HIST_UNION_ORGANIZER) store.gameflow.phase = rf.PHASE_CLEAN_UP
}
