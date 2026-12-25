<script setup>
import * as rf from "../../js/RNBreference"
import * as funcs from "../../js/RNBfuncs"
import * as view from "../../js/RNBview"
import * as history from "./RNBhistory"
import * as replay from "./RNBreplay"
import * as model from "../../js/RNBmodel.js"
import * as loc from "../../js/RNBlocation"
import * as stack from "../../js/RNBstack"
import * as atelier from "../../js/RNBatelier"
import * as jumpstart from "../../js/RNBjumpstart"
import * as teams from "../../js/RNBteams"
import i18n from "../../i18n"
//import * as map from "../../js/RNBmap"

import { useModelStore } from "../../stores/RNBstore.js"
const store = useModelStore()

import { usePersonalStore } from "../../stores/RNBpersonal.js"
const personal = usePersonalStore()

import { computed } from "vue"
import MiniHex from "../Utils/MiniHex.vue"

const props = defineProps({
	entry: {
		type: Array,
		required: true,
	},
	entry_ID: {
		type: Number,
		default: -1,
	},
	singleStackEntryID: {
		type: Number,
		required: false,
		default: -1,
	},
})

const teamFinalEntries = computed(() => {
	if (!teams.isTeamGame() || !props.entry || props.entry[0] !== rf.HIST_GAME_END) return []
	const seen = new Set()
	const result = []
	for (const finalEntry of props.entry[3] || []) {
		const seat = finalEntry[0]
		const teamNumber = teams.teamOf(seat)
		if (teamNumber < 0 || seen.has(teamNumber)) continue
		seen.add(teamNumber)
		const members = (props.entry[3] || []).filter((e) => teams.teamOf(e[0]) === teamNumber)
		result.push({
			teamNumber,
			label: teams.teamLabel(teamNumber),
			names: teams.teamMemberNames(teamNumber).join(" & "),
			score: members.reduce((sum, e) => sum + e[1], 0),
		})
	}
	return result
})

function getRewindName(num) {
	if (num >= 0) return store.players[num].name
	return "admin"
}

function clickedHistoryEntry(action, entry3, computedEntry3, entry_id) {
	// If not replay, or if clicking on the replay entry, just do highlights
	if (!store.viewSettings.showReplay || entry_id === -1) history.setupHistoryHighlight(action, entry3, computedEntry3, entry_id)
	// Otherwise, you are clicking in history during replay
	else {
		replay.goToHistoryStep(entry_id)
		history.setupHistoryHighlight(action, entry3, computedEntry3, entry_id)
	}
}

function clickedStackEntry(action, hexPiecesToHighlight = [], riversToHighlight = [], shoresToHighlight = [], halfShoresToHighlight = [], bridgeHighlight = [], wallsToHighlight = [], buildingsToHighlight = []) {
	if (!store.viewSettings.showReplay) history.setupStackHistoryHighlight(action, hexPiecesToHighlight, riversToHighlight, shoresToHighlight, halfShoresToHighlight, bridgeHighlight, wallsToHighlight, buildingsToHighlight)
}

function getHighlightData(locations) {
	let data = {
		hexID: -1,
		bucketId: -1,
		riverID: -1,
		hexPiecesToHighlight: [],
		hexPiecesToOutline: [],
		riversToOutline: [],
		riversToHighlight: [],
		shoresToOutline: [],
		shoresToHighlight: [],
		halfShoresToOutline: [],
		halfShoresToHighlight: [],
	}
	for (const singleLoc of locations) {
		if (loc.isBucketLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const bucketID = singleLoc[2]
			data.hexID = hexID
			data.bucketId = bucketID
			data.hexPiecesToHighlight.push([hexID, [bucketID]])
			data.hexPiecesToOutline.push([hexID, [bucketID]])
		}
		if (loc.isLandVertexLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const vertex = singleLoc[2]
			const bucketId = loc.getBucketIDfromAnyHexIDandVertex(hexID, vertex)

			data.hexID = hexID
			data.bucketId = bucketId
			data.hexPiecesToHighlight.push([hexID, [bucketId]])
			data.hexPiecesToOutline.push([hexID, [bucketId]])
		} else if (loc.isSeaVertexLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const vertex = singleLoc[2]
			const bucketId = loc.getBucketIDfromAnyHexIDandVertex(hexID, vertex)

			data.hexID = hexID
			data.bucketId = bucketId
			data.hexPiecesToHighlight.push([hexID, [bucketId]])
			data.hexPiecesToOutline.push([hexID, [bucketId]])
		} else if (loc.isRiverBucketLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const riverID = singleLoc[2]

			data.hexID = hexID
			data.riverID = riverID
			data.riversToOutline.push([hexID, riverID])
			data.riversToHighlight.push([hexID, riverID])
		} else if (loc.isRiverVertexLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const riverVertex = singleLoc[2]
			const riverID = loc.getRiverIDfromAnyHexIDandRiverVertex(hexID, riverVertex)

			data.hexID = hexID
			data.riverID = riverID
			data.riversToOutline.push([hexID, riverID])
			data.riversToHighlight.push([hexID, riverID])
		} else if (loc.isDockedLocation(singleLoc)) {
			const hexID = singleLoc[1]
			const side = singleLoc[2]
			const bank = singleLoc[3]
			// NEED [hexID, side]
			data.hexID = hexID
			if (bank === rf.BANK_NONE) {
				data.shoresToOutline.push([hexID, side])
				data.shoresToHighlight.push([hexID, side])
			} else {
				// NEED [hexID, [vertex. side]]
				const vertex = bank === rf.BANK_LEFT ? side : (side + 1) % 6
				data.halfShoresToOutline.push([hexID, [vertex, side]])
				data.halfShoresToHighlight.push([hexID, [vertex, side]])
			}
		}
	}

	return data
}

const computedEntry3 = computed(() => {
	let ret = {}
	let entry = props.entry

	if (entry[0] === rf.HIST_CHOOSE_HOME_TILE) {
		const compressedLocation = entry[3]
		const bucketLocation = stack.decompressLocation(compressedLocation)
		const hexID = bucketLocation[1]
		Object.assign(ret, getHighlightData([bucketLocation]))
		ret.hexID = hexID
		ret.transporterGfxs = []
		ret.resGfxs = []
		ret.homeTileGfx = "home_" + personal.getCorrectedColour(store.players[entry[1]].colour)
		// Add the items
		// 3 donkey
		for (let i = 0; i < 3; i++) ret.transporterGfxs.push("transporter_" + String(rf.DONKEY) + "_" + personal.getCorrectedColour(store.players[entry[1]].colour))
		// 5 boards
		for (let i = 0; i < 5; i++) ret.resGfxs.push("res_" + rf.RES_BOARDS)
		// 1 stone
		ret.resGfxs.push("res_" + rf.RES_STONE)
		// 2 geese
		for (let i = 0; i < 2; i++) ret.resGfxs.push("res_" + rf.RES_GOOSE)
		// &c Jumpstart pile
		for (const resType of jumpstart.pileForPlayer(entry[1])) ret.resGfxs.push("res_" + resType)
	} else if (entry[0] === rf.HIST_PRE_PRODUCTION_MINES) {
		// NOTE: IN A DEPARTURE FROM THE NORM, THIS DOESN'T NEED TO RECREATE ANY REPLAY STUFF
		// IN THE REPLAY, JUST RUN THE PRODUCTION FUNCTIONS AGAIN, AND YOU SHOULD GET THE SAME RESULT
		// The param has 3 sub arrays; [pri], [geese], [sec]
		// prim is just [bldg, loc]
		ret.primaryProductions = []
		// Primary Productions
		for (let i = 0; i < entry[3].length; i++) {
			const priHistEntry = entry[3][i]
			let priEntry = {}
			const buildingID = priHistEntry[0]
			const compressedLocation = priHistEntry[1]
			const fullLocation = stack.decompressLocation(compressedLocation)
			const buildingHexID = fullLocation[1]
			priEntry.buildingHexID = buildingHexID
			const bldg = history.getBuildingByID_HIST(buildingID)
			const buildingType = bldg.type
			priEntry.bldgGfx = "bldg_" + String(buildingType)
			//ret.hexIDSandVertexesToHighlight.push(buildingLoc)
			priEntry.outputResourcesGfx = []
			// ELECTRICITY: a trailing -3 marker means this pull is electricity-doubled
			priEntry.powered = priHistEntry.length > 0 && priHistEntry[priHistEntry.length - 1] === -3
			let outputRes = rf.RES_GOLD
			// Find the output resource: it is at index 2 unless the -3 marker is there
			if (priHistEntry.length > 2 && priHistEntry[2] !== -3) outputRes = priHistEntry[2]
			if (outputRes !== 0) priEntry.outputResourcesGfx.push("res_" + String(outputRes))

			Object.assign(priEntry, getHighlightData([fullLocation]))
			priEntry.isMine = true
			ret.primaryProductions.push(priEntry)
		}
	} else if (entry[0] === rf.HIST_PRE_PRODUCTION) {
		// NOTE: IN A DEPARTURE FROM THE NORM, THIS DOESN'T NEED TO RECREATE ANY REPLAY STUFF
		// IN THE REPLAY, JUST RUN THE PRODUCTION FUNCTIONS AGAIN, AND YOU SHOULD GET THE SAME RESULT
		// The param has 3 sub arrays; [pri], [geese], [sec]
		// prim is just [bldg, loc]
		// geese is just an array of locations where they produced
		// sec is [bldg, loc], but also includes [inputRes] if it's a papermill or coal burner and input wasn't TRUNKS/TRUNKS
		ret.primaryProductions = []
		ret.totalGeeseReproduction = 0
		ret.geeseReproductionData = []
		ret.secondaryProductions = []
		// Primary Productions
		for (let i = 0; i < entry[3][0].length; i++) {
			const priHistEntry = entry[3][0][i]
			let priEntry = {}
			const buildingID = priHistEntry[0]
			const compressedLocation = priHistEntry[1]
			const fullLocation = stack.decompressLocation(compressedLocation)
			const buildingHexID = fullLocation[1]
			priEntry.buildingHexID = buildingHexID
			const bldg = history.getBuildingByID_HIST(buildingID)
			const buildingType = bldg.type
			let bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)
			priEntry.bldgGfx = "bldg_" + String(buildingType)
			//ret.hexIDSandVertexesToHighlight.push(buildingLoc)
			priEntry.outputResourcesGfx = []
			// ELECTRICITY: a -3 marker at index 2 means this primary was powered/doubled
			priEntry.powered = priHistEntry.length > 2 && priHistEntry[2] === -3
			// Art & The Atelier: a -4 marker means the quarry's first good was marble;
			// -5 means its powered second good was marble. They follow the -3 powered
			// marker when the quarry was powered and take its slot when it was not.
			priEntry.producedMarble = priHistEntry.includes(-4)
			priEntry.producedMarbleExtra = priHistEntry.includes(-5)
			if (buildingType === rf.BLDG_POWER_PLANT) {
				// ELECTRICITY: powered power plant. Entry: [bldgID, loc, fuelType, -3]
				priEntry.isPowerPlant = true
				priEntry.powered = true
				priEntry.inputResGfx = ["res_" + String(priHistEntry[2])]
			} else if (bldg.type === rf.BLDG_MINE) {
				let outputRes = rf.RES_GOLD
				if (priHistEntry.length > 2 && priHistEntry[2] !== -3) outputRes = priHistEntry[2]
				if (outputRes !== 0) priEntry.outputResourcesGfx.push("res_" + String(outputRes))
			} else {
				for (let j = 0; j < bldgStats.outputRes.length; j++) {
					const outRes = priEntry.producedMarble ? rf.RES_MARBLE : bldgStats.outputRes[j]
					priEntry.outputResourcesGfx.push("res_" + String(outRes))
				}
			}
			// ELECTRICITY: the second good of a powered primary. A powered marble quarry's
			// second good is marble when the first stone brought the tile to 3 stone, and
			// otherwise a normal stone.
			priEntry.poweredExtraResourcesGfx = priEntry.powered ? bldgStats.outputRes.map((r) => "res_" + String(priEntry.producedMarbleExtra ? rf.RES_MARBLE : r)) : []
			Object.assign(priEntry, getHighlightData([fullLocation]))
			priEntry.isMine = buildingType === rf.BLDG_MINE
			ret.primaryProductions.push(priEntry)
		}
		ret.totalGeeseReproduction = entry[3][1].length
		for (let i = 0; i < entry[3][1].length; i++) {
			const compressedLocatoin = entry[3][1][i]
			const fullLocation = stack.decompressLocation(compressedLocatoin)
			ret.geeseReproductionData.push({
				location: fullLocation,
				hexID: fullLocation[1],
				highlightData: {},
			})
			Object.assign(ret.geeseReproductionData[i], getHighlightData([fullLocation]))
			//ret.hexIDSandVertexesToHighlight.push(entry[3][1][i])
		}
		// Secondary Productions
		for (let i = 0; i < entry[3][2].length; i++) {
			const secHistEntry = entry[3][2][i]
			const buildingID = secHistEntry[0]
			const compressedLoc = secHistEntry[1]
			const fullLocation = stack.decompressLocation(compressedLoc)
			const buildingHexID = fullLocation[1]
			const bldg = history.getBuildingByID_HIST(buildingID)
			const buildingType = bldg.type
			let secEntry = {}
			secEntry.buildingHexID = buildingHexID
			let bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)
			secEntry.bldgGfx = "bldg_" + String(buildingType)
			//ret.hexIDSandVertexesToHighlight.push(buildingLoc)
			secEntry.inputResourcesGfx = []
			secEntry.outputResourcesGfx = []
			// Art & The Atelier: recipe-based production (recipe index in secHistEntry[2])
			if (buildingType === rf.BLDG_ATELIER) {
				const recipeIdx = secHistEntry.length > 2 ? secHistEntry[2] : 0
				const atelierInputRes = bldgStats.inputRes[recipeIdx]
				for (let j = 0; j < atelierInputRes.length; j++) {
					if (atelierInputRes[j] < rf.RES_UPPER_LIMIT) secEntry.inputResourcesGfx.push("res_" + String(atelierInputRes[j]))
					else secEntry.inputResourcesGfx.push(`transporter_${atelierInputRes[j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
				}
				const atelierOutput = atelier.getRecipeOutput(recipeIdx)
				if (atelierOutput < rf.RES_UPPER_LIMIT) secEntry.outputResourcesGfx.push("res_" + String(atelierOutput))
				else secEntry.outputResourcesGfx.push(`transporter_${atelierOutput}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
			}
			// If len = 2, no input res was recorded. So must be default
			else if (secHistEntry.length === 2) {
				for (let j = 0; j < bldgStats.inputRes[0].length; j++) {
					secEntry.inputResourcesGfx.push("res_" + String(bldgStats.inputRes[0][j]))
				}
			} else {
				for (let j = 0; j < secHistEntry[2].length; j++) {
					secEntry.inputResourcesGfx.push("res_" + String(secHistEntry[2][j]))
				}
			}

			// Art & The Atelier: the recipe output is already set above - skip the generic output
			if (buildingType !== rf.BLDG_ATELIER) {
				for (let j = 0; j < bldgStats.outputRes.length; j++) {
					// If it's a res, it's produced
					if (bldgStats.outputRes[j] < rf.RES_UPPER_LIMIT) secEntry.outputResourcesGfx.push("res_" + String(bldgStats.outputRes[j]))
					// Otherwise, the transporter is lost
					else secEntry.outputResourcesGfx.push("res_blank")
				}
			}
			//secEntry.hexPiecesToOutline = [[buildingHexID, [bucketId]]]
			ret.secondaryProductions.push(secEntry)
		}
	} else if (entry[0] === rf.HIST_POST_PRODUCTION) {
		// NOTE: IN A DEPARTURE FROM THE NORM, THIS DOESN'T NEED TO RECREATE ANY REPLAY STUFF
		// IN THE REPLAY, JUST RUN THE PRODUCTION FUNCTIONS AGAIN, AND YOU SHOULD GET THE SAME RESULT
		// The param has just subarr's of sec
		// sec is [bldg, loc], but also includes [inputRes] if it's a papermill or coal burner and input wasn't TRUNKS/TRUNKS
		ret.secondaryProductions = []
		ret.metaResearchEntries = []
		//ret.hexIDSandVertexesToHighlight = []
		// Secondary Productions
		let allLocs = []
		for (let i = 0; i < entry[3][0].length; i++) {
			const secHistEntry = entry[3][0][i]
			const buildingID = secHistEntry[0]
			const compressedBuildingLoc = secHistEntry[1]
			const buildingLoc = stack.decompressLocation(compressedBuildingLoc)
			allLocs.push(buildingLoc)
			const buildingHexID = buildingLoc[1]
			const buildingBucketID = buildingLoc[2]

			const bldg = history.getBuildingByID_HIST(buildingID)
			const buildingType = bldg.type
			let secEntry = {}
			let bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)
			secEntry.bldgGfx = "bldg_" + String(buildingType)
			//ret.hexIDSandVertexesToHighlight.push(buildingLoc)
			secEntry.inputResourcesGfx = []
			secEntry.outputResourcesGfx = []
			secEntry.buildingHexID = buildingHexID
			// Art & The Atelier: recipe-based production (recipe index in secHistEntry[2])
			if (buildingType === rf.BLDG_ATELIER) {
				const recipeIdx = secHistEntry.length > 2 ? secHistEntry[2] : 0
				const atelierInputRes = bldgStats.inputRes[recipeIdx]
				for (let j = 0; j < atelierInputRes.length; j++) {
					if (atelierInputRes[j] < rf.RES_UPPER_LIMIT) secEntry.inputResourcesGfx.push("res_" + String(atelierInputRes[j]))
					else secEntry.inputResourcesGfx.push(`transporter_${atelierInputRes[j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
				}
				const atelierOutput = atelier.getRecipeOutput(recipeIdx)
				if (atelierOutput < rf.RES_UPPER_LIMIT) secEntry.outputResourcesGfx.push("res_" + String(atelierOutput))
				else secEntry.outputResourcesGfx.push(`transporter_${atelierOutput}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
			}
			// If len = 2, no input res was recorded. So must be default
			else if (secHistEntry.length === 2) {
				for (let j = 0; j < bldgStats.inputRes[0].length; j++) {
					secEntry.inputResourcesGfx.push("res_" + String(bldgStats.inputRes[0][j]))
				}
			} else {
				const resIdx = secHistEntry[2]
				const inputRes = bldgStats.inputRes[resIdx]
				for (let j = 0; j < inputRes.length; j++) {
					secEntry.inputResourcesGfx.push("res_" + String(inputRes[j]))
				}
			}

			// Art & The Atelier: the recipe output is already set above - skip the generic output
			if (buildingType !== rf.BLDG_ATELIER) {
				for (let j = 0; j < bldgStats.outputRes.length; j++) {
					// If it's a res, it's produced
					if (bldgStats.outputRes[j] < rf.RES_UPPER_LIMIT) secEntry.outputResourcesGfx.push("res_" + String(bldgStats.outputRes[j]))
					// Otherwise, the transporter is lost
					else secEntry.outputResourcesGfx.push("res_blank")
				}
			}
			Object.assign(secEntry, getHighlightData([buildingLoc]))
			secEntry.buildingsToHighlight = [[buildingType, buildingHexID, buildingBucketID]]
			ret.secondaryProductions.push(secEntry)
		}
		// Metaphysical research
		if (entry[3].length > 1) {
			for (let i = 0; i < entry[3][1].length; i++) {
				const metaResearchEntry = entry[3][1][i]
				const compressedLoc = metaResearchEntry[0]
				const fullLoc = stack.decompressLocation(compressedLoc)
				const hexID = fullLoc[1]
				//const bucketID = fullLoc[2]

				let metaResearchEntryRet = {}
				metaResearchEntryRet.hexID = hexID
				Object.assign(metaResearchEntryRet, getHighlightData([fullLoc]))
				ret.metaResearchEntries.push(metaResearchEntryRet)
			}
		}
		//Object.assign(ret, getHighlightData(allLocs))
	} else if (entry[0] === rf.HIST_CONFLICT_PRAYING) {
		const playerOrderData = [...entry[3]].map((num) => num % 10)
		ret.playerOrderDataArrs = playerOrderData.map((num) => [num])
		// Add a flag for cashing in or not
		for (let i = 0; i < entry[3].length; i++) {
			if ((entry[3][i] >= 0 && entry[3][i]) <= 19) {
				ret.playerOrderDataArrs[i].push(0)
			} else ret.playerOrderDataArrs[i].push(1)
		}
		// Add in a flag for preset
		for (let i = 0; i < entry[3].length; i++) {
			if ((entry[3][i] >= 10 && entry[3][i] <= 19) || (entry[3][i] >= 30 && entry[3][i] <= 39)) {
				ret.playerOrderDataArrs[i].push(1)
			} else ret.playerOrderDataArrs[i].push(0)
		}
		// Find out which playerIndex is missing from the list
		ret.missingPlayerIndex = -1
		ret.newPrayingOrder = []
		if (playerOrderData.length === store.players.length - 1) {
			const n = store.players.length - 1
			const expectedSum = (n * (n + 1)) / 2

			// Sum up the indices you actually have
			const actualSum = playerOrderData.reduce((a, b) => (a % 10) + Number(b % 10), 0)
			ret.missingPlayerIndex = expectedSum - actualSum
			// Calculate the new praying order
			let newPrayingOrder = Array(store.players.length).fill(-1)
			for (let i = 0; i < playerOrderData.length; i++) {
				let cashIn = entry[3][i] >= 20
				let playerIndex = entry[3][i] % 10
				if (cashIn) {
					const firstEmptyIndex = newPrayingOrder.indexOf(-1)
					newPrayingOrder[firstEmptyIndex] = playerIndex
				} else {
					const lastEmptyIndex = newPrayingOrder.lastIndexOf(-1)
					newPrayingOrder[lastEmptyIndex] = playerIndex
				}
			}
			const finalPosIdx = newPrayingOrder.lastIndexOf(-1)
			newPrayingOrder[finalPosIdx] = ret.missingPlayerIndex
			ret.newPrayingOrder = [...newPrayingOrder]
		} // end conflict praying completed
	} else if (entry[0] === rf.HIST_CONFLICT_TURN_ORDER) {
		ret.playerOrderData = [...entry[3]]
		// Find out which playerIndex is missing from the list
		ret.missingPlayerData = [-1, -1]
		ret.newTurnOrder = []
		if (ret.playerOrderData.length === store.players.length - 1) {
			const n = store.players.length - 1
			const expectedSum = (n * (n + 1)) / 2

			// Calculate sums for both positions [0] and [1]
			const actualSum0 = entry[3].reduce((sum, sub) => sum + Number(sub[0]), 0)
			const actualSum1 = entry[3].reduce((sum, sub) => sum + Number(sub[1]), 0)

			// Identify the missing values
			ret.missingPlayerData[0] = expectedSum - actualSum0
			ret.missingPlayerData[1] = expectedSum - actualSum1

			ret.newTurnOrder = Array(store.players.length).fill(-1)
			for (let i = 0; i < entry[3].length; i++) {
				ret.newTurnOrder[entry[3][i][1]] = entry[3][i][0]
			}
			ret.newTurnOrder[ret.missingPlayerData[1]] = ret.missingPlayerData[0]
		}
	} else if (entry[0] === rf.HIST_PLAYER_TRADE) {
		ret.offeredResGfxs = []
		ret.requestedResGfxs = []
		for (const resID of entry[3][1]) {
			const resObj = history.getResByID_HIST(resID)
			if (resObj) ret.offeredResGfxs.push("res_" + String(resObj.type))
		}
		for (const resID of entry[3][2]) {
			const resObj = history.getResByID_HIST(resID)
			if (resObj) ret.requestedResGfxs.push("res_" + String(resObj.type))
		}
	} else if (entry[0] === rf.HIST_STACK_ACTIONS) {
		ret.title = ""
		ret.stackSteps = []
		if (rf.PHASE_MOVEMENTS.includes(entry[3][0])) ret.title = i18n.global.t("history.movementPhase")
		else if (rf.PHASE_PRODUCTIONS.includes(entry[3][0])) ret.title = i18n.global.t("history.productionPhase")
		else if (entry[3][0] === rf.PHASE_PRODUCTION_SETUP_TO) ret.title = i18n.global.t("phases.productionSetup")
		else if (rf.PHASE_BUILDINGS.includes(entry[3][0])) ret.title = i18n.global.t("history.buildingPhase")
		else if (rf.PHASE_WONDERS.includes(entry[3][0])) ret.title = i18n.global.t("history.wonderPhase")
		// If there is only 1 entry, then the phase was skipped
		if (entry[3].length === 1) {
			if (rf.PHASE_MOVEMENTS.includes(entry[3][0])) ret.title = i18n.global.t("history.skipsMovement")
			else if (rf.PHASE_PRODUCTIONS.includes(entry[3][0])) ret.title = i18n.global.t("history.skipsProduction")
			else if (rf.PHASE_BUILDINGS.includes(entry[3][0])) ret.title = i18n.global.t("history.skipsBuilding")
			else if (rf.PHASE_WONDERS.includes(entry[3][0])) ret.title = i18n.global.t("history.skipsWonder")
		}
		for (let i = 1; i < entry[3].length; i++) {
			let thisStepHist = {}
			const stackAction = entry[3][i]
			if (!stackAction) {
				rf.doAdminAlrt(`no stack action at index ${i} entry3i ${entry[3][i]} ebtry3 ${entry[3]}`)
				continue
			}
			/********************************************************* MOVEMENT / GENERAL STACK ********************************************************* */
			if (stackAction[0] === rf.STACK_MOVE_LAND) {
				// Split out the parameters
				const movingTransporterID = stackAction[1]
				const fromLocation = stack.decompressLocation(stackAction[2])
				const toLocation = stack.decompressLocation(stackAction[3])
				const contentIDs = stackAction[4]
				let numGeeseFollowing = 0
				let droppedGeese = false
				if (stackAction.length >= 6) {
					numGeeseFollowing = stackAction[5][0]
					if (stackAction[5].length > 1) droppedGeese = stackAction[5][1] === 1
				}

				thisStepHist.action = rf.STACK_MOVE_LAND
				thisStepHist.movingTransporterID = movingTransporterID
				thisStepHist.fromHexID = fromLocation[1]
				thisStepHist.toHexID = toLocation[1]
				thisStepHist.droppedGeese = droppedGeese

				const fromBucketId = fromLocation[2]
				const toBucketId = toLocation[2]
				thisStepHist.fromBucketId = fromBucketId
				thisStepHist.toBucketId = toBucketId
				Object.assign(thisStepHist, getHighlightData([fromLocation, toLocation]))

				thisStepHist.numGeeseFollowing = numGeeseFollowing
				let transporterObj = history.getTransporterByID_HIST(movingTransporterID)
				const transporterOwnerIndex = transporterObj.ownerIndex
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterOwnerIndex].colour)}`
				thisStepHist.contentsGfx = []
				for (let j = 0; j < contentIDs.length; j++) {
					if (contentIDs[0] === -1) {
						const transporterBeingCarried = history.getTransporterByID_HIST(contentIDs[1])
						thisStepHist.contentsGfx.push(`transporter_${transporterBeingCarried.type}_${personal.getCorrectedColour(store.players[transporterOwnerIndex].colour)}`)
						break
					}
					let resObj = history.getResByID_HIST(contentIDs[j])
					thisStepHist.contentsGfx.push(`res_${resObj.type}`)
				}
			} else if (stackAction[0] === rf.STACK_TAKE_TRAIN) {
				// Same shape as a land move, plus the goods paid as the fare
				const movingTransporterID = stackAction[1]
				const fromLocation = stack.decompressLocation(stackAction[2])
				const toLocation = stack.decompressLocation(stackAction[3])
				const contentIDs = stackAction[4]
				const fareResID = stackAction[5]
				let numGeeseFollowing = 0
				let droppedGeese = false
				if (stackAction.length >= 7) {
					numGeeseFollowing = stackAction[6][0]
					if (stackAction[6].length > 1) droppedGeese = stackAction[6][1] === 1
				}

				thisStepHist.action = rf.STACK_TAKE_TRAIN
				thisStepHist.movingTransporterID = movingTransporterID
				thisStepHist.fromHexID = fromLocation[1]
				thisStepHist.toHexID = toLocation[1]
				thisStepHist.droppedGeese = droppedGeese

				const fromBucketId = fromLocation[2]
				const toBucketId = toLocation[2]
				thisStepHist.fromBucketId = fromBucketId
				thisStepHist.toBucketId = toBucketId
				Object.assign(thisStepHist, getHighlightData([fromLocation, toLocation]))

				thisStepHist.numGeeseFollowing = numGeeseFollowing
				let transporterObj = history.getTransporterByID_HIST(movingTransporterID)
				const transporterOwnerIndex = transporterObj.ownerIndex
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterOwnerIndex].colour)}`
				thisStepHist.contentsGfx = []
				for (let j = 0; j < contentIDs.length; j++) {
					if (contentIDs[0] === -1) {
						const transporterBeingCarried = history.getTransporterByID_HIST(contentIDs[1])
						thisStepHist.contentsGfx.push(`transporter_${transporterBeingCarried.type}_${personal.getCorrectedColour(store.players[transporterOwnerIndex].colour)}`)
						break
					}
					let resObj = history.getResByID_HIST(contentIDs[j])
					thisStepHist.contentsGfx.push(`res_${resObj.type}`)
				}
				const fareResObj = history.getResByID_HIST(fareResID)
				thisStepHist.fareGfx = `res_${fareResObj.type}`
			} else if (stackAction[0] === rf.STACK_MOVE_WATER) {
				const transporterID = stackAction[1]
				const fromLocation = stack.decompressWaterLocation(stackAction[2])
				const toLocation = stack.decompressWaterLocation(stackAction[3])
				const contentIDs = stackAction[4]
				let geeseDropLocation = []

				let numGeeseFollowing = 0
				if (stackAction.length >= 6) {
					numGeeseFollowing = stackAction[5][0]
					if (stackAction[5].length >= 2) {
						if (stackAction[5][1] !== 1) geeseDropLocation = [...stackAction[5][1]]
						else geeseDropLocation = [...toLocation]
					}
				}

				thisStepHist.contentsGfx = []

				const fromHexID = fromLocation[1]
				const toHexID = toLocation[1]
				for (let j = 0; j < contentIDs.length; j++) {
					if (contentIDs[0] === -1) {
						const transporterBeingCarried = history.getTransporterByID_HIST(contentIDs[1])
						thisStepHist.contentsGfx.push(`transporter_${transporterBeingCarried.type}_${personal.getCorrectedColour(store.players[transporterBeingCarried.ownerIndex].colour)}`)
						break
					}
					let resObj = history.getResByID_HIST(contentIDs[j])
					thisStepHist.contentsGfx.push(`res_${resObj.type}`)
				}
				thisStepHist.numGeeseFollowing = numGeeseFollowing
				// Sort the transporter gfx
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				const transporterOwnerIndex = transporterObj.ownerIndex
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterOwnerIndex].colour)}`
				thisStepHist.fromData = {}
				thisStepHist.toData = {}
				thisStepHist.geeseDropLocation = {}
				Object.assign(thisStepHist.fromData, getHighlightData([fromLocation]))
				Object.assign(thisStepHist.toData, getHighlightData([toLocation]))
				Object.assign(thisStepHist.geeseDropLocation, getHighlightData([geeseDropLocation]))
				thisStepHist.action = rf.STACK_MOVE_WATER
				thisStepHist.fromHexID = fromHexID
				thisStepHist.toHexID = toHexID
			} else if (stackAction[0] === rf.STACK_STRICT_PICKUP_RES) {
				const transporterID = stackAction[1]
				const resIDs = stackAction[2]
				const oldResCompressedLocation = stackAction[3]
				const oldResLocationFull = stack.decompressLocation(oldResCompressedLocation)
				Object.assign(thisStepHist, getHighlightData([oldResLocationFull]))
				thisStepHist.action = rf.STACK_STRICT_PICKUP_RES
				thisStepHist.transporterID = transporterID
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				//thisStepHist.resID = resID
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			} else if (stackAction[0] === rf.STACK_PICKUP_TRANSPORTER) {
				const pickingUpTransporterID = stackAction[1]
				const beingCarriedTransporterID = stackAction[2]
				const compressedPickingUpTransporterLocation = stackAction[3]
				const pickingUpTransporterLocation = stack.decompressLocation(compressedPickingUpTransporterLocation)
				Object.assign(thisStepHist, getHighlightData([pickingUpTransporterLocation]))
				thisStepHist.action = rf.STACK_PICKUP_TRANSPORTER
				thisStepHist.pickingUpTransporterID = pickingUpTransporterID
				thisStepHist.beingCarriedTransporterID = beingCarriedTransporterID
				const pickingUpTransporterObj = history.getTransporterByID_HIST(pickingUpTransporterID)
				thisStepHist.pickingUpTransporterGfx = `transporter_${pickingUpTransporterObj.type}_${personal.getCorrectedColour(store.players[pickingUpTransporterObj.ownerIndex].colour)}`
				const beingCarriedTransporterObj = history.getTransporterByID_HIST(beingCarriedTransporterID)
				thisStepHist.beingCarriedTransporterGfx = `transporter_${beingCarriedTransporterObj.type}_${personal.getCorrectedColour(store.players[beingCarriedTransporterObj.ownerIndex].colour)}`
			} else if (stackAction[0] === rf.STACK_STRICT_DROP_RES) {
				const transporterID = stackAction[1]
				const resIDs = stackAction[2]
				const compressedDropLocation = stackAction[3]
				const dropLocation = stack.decompressLocation(compressedDropLocation)
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.action = rf.STACK_STRICT_DROP_RES
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				Object.assign(thisStepHist, getHighlightData([dropLocation]))
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			} else if (stackAction[0] === rf.STACK_STRICT_FERRY_RES) {
				const transporterID = stackAction[1]
				const resIDs = stackAction[2]
				const compressedDropLocation = stackAction[3]
				const dropLocation = stack.decompressLocation(compressedDropLocation)
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.action = rf.STACK_STRICT_FERRY_RES
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				Object.assign(thisStepHist, getHighlightData([dropLocation]))
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			} else if (stackAction[0] === rf.STACK_DROP_TRANSPORTER) {
				const carryingTransporterID = stackAction[1]
				const beingDroppedTransporterID = stackAction[2]
				const compressedDropLocation = stackAction[3]
				const dropLocation = stack.decompressLocation(compressedDropLocation)
				Object.assign(thisStepHist, getHighlightData([dropLocation]))
				thisStepHist.action = rf.STACK_DROP_TRANSPORTER
				const carryingTransporterObj = history.getTransporterByID_HIST(carryingTransporterID)
				thisStepHist.carryingTransporterGfx = `transporter_${carryingTransporterObj.type}_${personal.getCorrectedColour(store.players[carryingTransporterObj.ownerIndex].colour)}`
				const beingDroppedTransporterObj = history.getTransporterByID_HIST(beingDroppedTransporterID)
				thisStepHist.beingDroppedTransporterGfx = `transporter_${beingDroppedTransporterObj.type}_${personal.getCorrectedColour(store.players[beingDroppedTransporterObj.ownerIndex].colour)}`
			} else if (stackAction[0] === rf.STACK_STEAL_RES) {
				const transporterID = stackAction[1]
				const otherTransporterID = stackAction[2]
				const resIDs = stackAction[3]
				const compressedTransporterLocation = stackAction[4]
				const transporterLocation = stack.decompressLocation(compressedTransporterLocation)
				Object.assign(thisStepHist, getHighlightData([transporterLocation]))
				thisStepHist.action = rf.STACK_STEAL_RES
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				const otherTransporterObj = history.getTransporterByID_HIST(otherTransporterID)
				thisStepHist.otherTransporterGfx = `transporter_${otherTransporterObj.type}_${personal.getCorrectedColour(store.players[otherTransporterObj.ownerIndex].colour)}`
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			} else if (stackAction[0] === rf.STACK_PICKUP_RES_TO_FOLLOW) {
				const transporterID = stackAction[1]
				const resIDs = stackAction[2]
				const compressedTransporterLocation = stackAction[3]
				const transporterLocation = stack.decompressLocation(compressedTransporterLocation)
				Object.assign(thisStepHist, getHighlightData([transporterLocation]))
				thisStepHist.action = rf.STACK_PICKUP_RES_TO_FOLLOW
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			} else if (stackAction[0] === rf.STACK_DROP_RES_FOLLOWING) {
				const transporterID = stackAction[1]
				const resIDs = stackAction[2]
				const compressedDropLocation = stackAction[3]
				const dropLocation = stack.decompressLocation(compressedDropLocation)
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.action = rf.STACK_DROP_RES_FOLLOWING
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				Object.assign(thisStepHist, getHighlightData([dropLocation]))
				thisStepHist.resGfxs = []
				for (const resID of resIDs) thisStepHist.resGfxs.push(`res_${history.getResByID_HIST(resID).type}`)
			}
			//
			/********************************************************* BUILDING ********************************************************* */
			else if (stackAction[0] === rf.STACK_BUILD_ROAD) {
				const transporterID = stackAction[1]
				const compressedFromLocation = stackAction[2]
				const compressedToLocation = stackAction[3]
				const fromLocation = stack.decompressLocation(compressedFromLocation)
				const toLocation = stack.decompressLocation(compressedToLocation)

				const fromHexID = fromLocation[1]
				const toHexID = toLocation[1]

				thisStepHist.action = rf.STACK_BUILD_ROAD
				thisStepHist.fromHexID = fromHexID
				thisStepHist.toHexID = toHexID
				thisStepHist.fromData = {}
				thisStepHist.toData = {}
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				Object.assign(thisStepHist.fromData, getHighlightData([fromLocation]))
				Object.assign(thisStepHist.toData, getHighlightData([toLocation]))
			} else if (stackAction[0] === rf.STACK_BUILD_POWER_LINE) {
				const transporterID = stackAction[1]
				const compressedFromLocation = stackAction[2]
				const compressedToLocation = stackAction[3]
				const fromLocation = stack.decompressLocation(compressedFromLocation)
				const toLocation = stack.decompressLocation(compressedToLocation)

				const fromHexID = fromLocation[1]
				const toHexID = toLocation[1]

				thisStepHist.action = rf.STACK_BUILD_POWER_LINE
				thisStepHist.fromHexID = fromHexID
				thisStepHist.toHexID = toHexID
				thisStepHist.fromData = {}
				thisStepHist.toData = {}
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				Object.assign(thisStepHist.fromData, getHighlightData([fromLocation]))
				Object.assign(thisStepHist.toData, getHighlightData([toLocation]))
			} else if (stackAction[0] === rf.STACK_BUILD_BRIDGE) {
				//	let stackAction = [rf.STACK_BUILD_BRIDGE, store.context.selectedTransporterIDforTM, hexID, bridgeArr]
				const transporterID = stackAction[1]
				const hexID = stackAction[2]
				const hex = model.getHexByID(hexID)
				let bridgeArr = []
				if (hex.bridges.length === 1) {
					bridgeArr = hex.bridges[0]
				} else {
					let bridgeIdx = 0
					if (stackAction.length > 3) bridgeIdx = stackAction[3]
					bridgeArr = hex.bridges[bridgeIdx]
				}

				thisStepHist.action = rf.STACK_BUILD_BRIDGE
				thisStepHist.hexID = hexID
				thisStepHist.bridgeArr = bridgeArr
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bridgeHighlight = [[hexID, [...bridgeArr]]]
			} else if (stackAction[0] === rf.STACK_BUILD_WALL) {
				//let stackAction = [rf.STACK_BUILD_WALL, store.context.selectedTransporterIDforTM, hex1ID, hex2ID]
				const transporterID = stackAction[1]
				const hex1ID = stackAction[2]
				const hex2ID = stackAction[3]
				const newLevel = stackAction[4]
				let ejectedTransporterIDs = []
				if (stackAction.length > 5) {
					ejectedTransporterIDs = stackAction[5]
				}
				thisStepHist.action = rf.STACK_BUILD_WALL
				thisStepHist.hex1ID = hex1ID
				thisStepHist.hex2ID = hex2ID
				thisStepHist.newLevel = newLevel
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.ejectedTransporterGfxs = []
				for (let i = 0; i < ejectedTransporterIDs.length; i++) {
					const transporterObj = history.getTransporterByID_HIST(ejectedTransporterIDs[i])
					thisStepHist.ejectedTransporterGfxs.push(`transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`)
				}
				thisStepHist.hex1wallHighlight = [[hex1ID, hex2ID]]
				thisStepHist.hex2wallHighlight = [[hex2ID, hex1ID]]
			} else if (stackAction[0] === rf.STACK_DEMOLISH_WALL) {
				//let stackAction = [rf.STACK_BUILD_WALL, store.context.selectedTransporterIDforTM, hex1ID, hex2ID]
				const transporterID = stackAction[1]
				const hex1ID = stackAction[2]
				const hex2ID = stackAction[3]
				const currentLevel = stackAction[4]
				thisStepHist.action = rf.STACK_DEMOLISH_WALL
				thisStepHist.hex1ID = hex1ID
				thisStepHist.hex2ID = hex2ID
				thisStepHist.currentLevel = currentLevel
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.hex1wallHighlight = [[hex1ID, hex2ID]]
				thisStepHist.hex2wallHighlight = [[hex2ID, hex1ID]]
			} else if (stackAction[0] === rf.STACK_BUILD_BUILDING) {
				//  let stackAction = [rf.STACK_BUILD_BUILDING, store.context.selectedTransporterIDforTM, buildingType, location.slice(1)]
				const transporterID = stackAction[1]
				const buildingType = stackAction[2]
				const compressedLocation = stackAction[3]
				const fullLocation = stack.decompressLocation(compressedLocation)
				const hexID = fullLocation[1]
				const bucketId = fullLocation[2]
				thisStepHist.action = rf.STACK_BUILD_BUILDING
				thisStepHist.buildingType = buildingType
				thisStepHist.hexID = fullLocation[1]
				thisStepHist.isMine = buildingType === rf.BLDG_MINE
				thisStepHist.mineContent = [3, 3]
				if (thisStepHist.isMine && stackAction.length > 4) {
					const mineType = stackAction[4]
					if (mineType === rf.MINE_IRON) thisStepHist.mineContent = [0, 4]
					else if (mineType === rf.MINE_GOLD) thisStepHist.mineContent = [4, 0]
					else if (mineType === rf.MINE_BIG) thisStepHist.mineContent = [5, 5]
				}
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bldgGfx = `bldg_${buildingType}`
				// Need bldgType, hexID, bucketID
				thisStepHist.buildingsToHighlight = [[buildingType, hexID, bucketId]]
				Object.assign(thisStepHist, getHighlightData([fullLocation]))
			}
			//
			else if (stackAction[0] === rf.STACK_RESHAFT_MINE) {
				const transporterID = stackAction[1]
				//const mineID = stackAction[2]
				const compressedLocation = stackAction[3]
				const fullLocation = stack.decompressLocation(compressedLocation)
				const hexID = fullLocation[1]
				const bucketID = fullLocation[2]

				thisStepHist.action = rf.STACK_RESHAFT_MINE
				thisStepHist.hexID = hexID
				thisStepHist.mineContent = [3, 3]
				if (stackAction.length > 4) {
					const mineType = stackAction[4]
					if (mineType === rf.MINE_IRON) thisStepHist.mineContent = [0, 4]
					else if (mineType === rf.MINE_GOLD) thisStepHist.mineContent = [4, 0]
					else if (mineType === rf.MINE_BIG) thisStepHist.mineContent = [5, 5]
				}
				//thisStepHist.location = location
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bldgGfx = `bldg_${rf.BLDG_MINE}`
				thisStepHist.buildingsToHighlight = [[rf.BLDG_MINE, hexID, bucketID]]
				Object.assign(thisStepHist, getHighlightData([fullLocation]))
			}
			//
			else if (stackAction[0] === rf.STACK_BOMB_BUILDING) {
				// stackAction = [STACK_BOMB_BUILDING, transporterID, buildingType, hexID, bucketID]
				const transporterID = stackAction[1]
				const buildingType = stackAction[2]
				const hexID = stackAction[3]
				const bucketID = stackAction[4]
				thisStepHist.action = rf.STACK_BOMB_BUILDING
				thisStepHist.hexID = hexID
				thisStepHist.buildingType = buildingType
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bldgGfx = `bldg_${buildingType}`
				thisStepHist.buildingsToHighlight = [[buildingType, hexID, bucketID]]
				Object.assign(thisStepHist, getHighlightData([[rf.LOCATION_BUCKET, hexID, bucketID]]))
			}
			//
			else if (stackAction[0] === rf.STACK_STRENGTHEN_BUILDING) {
				// stackAction = [STACK_STRENGTHEN_BUILDING, transporterID, buildingType, hexID, bucketID]
				const transporterID = stackAction[1]
				const buildingType = stackAction[2]
				const hexID = stackAction[3]
				const bucketID = stackAction[4]
				thisStepHist.action = rf.STACK_STRENGTHEN_BUILDING
				thisStepHist.hexID = hexID
				thisStepHist.buildingType = buildingType
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bldgGfx = `bldg_${buildingType}`
				thisStepHist.buildingsToHighlight = [[buildingType, hexID, bucketID]]
				Object.assign(thisStepHist, getHighlightData([[rf.LOCATION_BUCKET, hexID, bucketID]]))
			}
			//
			else if (stackAction[0] === rf.STACK_BUILD_ROAD_BRIDGE) {
				// stackAction = [STACK_BUILD_ROAD_BRIDGE, transporterID, cityHexID, bridgeArr, compressedFromLoc, compressedToLoc]
				const transporterID = stackAction[1]
				const cityHexID = stackAction[2]
				const bridgeArr = stackAction[3]
				const fromLocation = stack.decompressLocation(stackAction[4])
				const toLocation = stack.decompressLocation(stackAction[5])
				thisStepHist.action = rf.STACK_BUILD_ROAD_BRIDGE
				thisStepHist.hexID = cityHexID
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bridgeHighlight = [[cityHexID, [...bridgeArr]]]
				thisStepHist.fromData = {}
				thisStepHist.toData = {}
				Object.assign(thisStepHist.fromData, getHighlightData([fromLocation]))
				Object.assign(thisStepHist.toData, getHighlightData([toLocation]))
			}
			//
			/********************************************************* PRODUCTION ********************************************************* */
			else if (stackAction[0] === rf.STACK_MANUAL_PRODUCTION) {
				//	let stackAction = [rf.STACK_MANUAL_PRODUCTION, building.id, transporterID, building.location.slice(1) ]
				const buildingID = stackAction[1]
				const transporterID = stackAction[2]
				const compressedLocation = stackAction[3]
				const fullBuildingLocation = stack.decompressLocation(compressedLocation)
				const hexID = fullBuildingLocation[1]
				thisStepHist.action = rf.STACK_MANUAL_PRODUCTION
				thisStepHist.buildingID = buildingID
				thisStepHist.hexID = hexID
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
				thisStepHist.bldgGfx = `bldg_${history.getBuildingByID_HIST(buildingID).type}`
				Object.assign(thisStepHist, getHighlightData([fullBuildingLocation]))
				const buildingType = history.getBuildingByID_HIST(buildingID).type
				const bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)

				thisStepHist.inputResourcesGfx = []
				thisStepHist.outputResourcesGfx = []
				thisStepHist.waterTransportOutputData = {}
				// Art & The Atelier: recipe-based production. The recipe index is the
				// last element (resSetIdx > 0) or 0 when the default recipe was used.
				if (buildingType === rf.BLDG_ATELIER) {
					const recipeIdx = stackAction.length > 4 ? stackAction[stackAction.length - 1] : 0
					const inputRes = bldgStats.inputRes[recipeIdx]
					for (let j = 0; j < inputRes.length; j++) {
						// If it's a res, it's consumed
						if (inputRes[j] < rf.RES_UPPER_LIMIT) thisStepHist.inputResourcesGfx.push(`res_${String(inputRes[j])}`)
						// Otherwise, the transporter (donkey) is consumed
						else thisStepHist.inputResourcesGfx.push(`transporter_${inputRes[j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
					}
					const outputRes = atelier.getRecipeOutput(recipeIdx)
					if (outputRes < rf.RES_UPPER_LIMIT) thisStepHist.outputResourcesGfx.push(`res_${String(outputRes)}`)
					else thisStepHist.outputResourcesGfx.push(`transporter_${outputRes}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
				}
				// If len = 2, no input res was recorded. So must be default
				else if (stackAction.length === 4) {
					for (let j = 0; j < bldgStats.inputRes[0].length; j++) {
						// If it's a res, it's consumed
						if (bldgStats.inputRes[0][j] < rf.RES_UPPER_LIMIT) thisStepHist.inputResourcesGfx.push(`res_${String(bldgStats.inputRes[0][j])}`)
						// Otherwise, the transporter is consumed
						else thisStepHist.inputResourcesGfx.push(`transporter_${bldgStats.inputRes[0][j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
					}
				}
				// if you produced a water transporter, extract the location
				else if (rf.ALL_WATER_TRANSPORTER_BUILDINGS.includes(buildingType) && stackAction.length === 5) {
					// Add the input res
					for (let j = 0; j < bldgStats.inputRes[0].length; j++) thisStepHist.inputResourcesGfx.push(`res_${String(bldgStats.inputRes[0][j])}`)

					Object.assign(thisStepHist.waterTransportOutputData, getHighlightData([stack.decompressWaterLocation(stackAction[4])]))
				}
				// if it's a wagon factory, entry[4] is the removed transporterID
				else if (buildingType === rf.BLDG_WAGON_FACTORY && stackAction.length === 5) {
					for (let j = 0; j < bldgStats.inputRes[0].length; j++) {
						// If it's a res, it's consumed
						if (bldgStats.inputRes[0][j] < rf.RES_UPPER_LIMIT) thisStepHist.inputResourcesGfx.push(`res_${String(bldgStats.inputRes[0][j])}`)
						// Otherwise, the transporter is consumed
						else thisStepHist.inputResourcesGfx.push(`transporter_${bldgStats.inputRes[0][j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
					}
				}
				// Otherwise, it is a multi-input building
				else {
					const inputRes = bldgStats.inputRes[stackAction[4]]
					for (let j = 0; j < inputRes.length; j++) {
						thisStepHist.inputResourcesGfx.push("res_" + String(inputRes[j]))
					}
				}
				for (let j = 0; j < bldgStats.outputRes.length; j++) {
					// If it's a res, it's produced
					if (bldgStats.outputRes[j] < rf.RES_UPPER_LIMIT) thisStepHist.outputResourcesGfx.push(`res_${String(bldgStats.outputRes[j])}`)
					// Otherwise, the transporter is produced
					else thisStepHist.outputResourcesGfx.push(`transporter_${bldgStats.outputRes[j]}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
				}
			}
			//
			else if (stackAction[0] === rf.STACK_DO_RESEARCH) {
				const transporterID = stackAction[1]
				const RND_IDX = stackAction[2]
				const hexID = stackAction[3]
				thisStepHist.geeseUsed = 2
				if (stackAction.length >= 5) {
					thisStepHist.geeseUsed = stackAction[4]
				}
				thisStepHist.action = rf.STACK_DO_RESEARCH
				thisStepHist.RND_IDX = RND_IDX
				thisStepHist.hexID = hexID
				const transporterObj = history.getTransporterByID_HIST(transporterID)
				thisStepHist.transporterGfx = `transporter_${transporterObj.type}_${personal.getCorrectedColour(store.players[transporterObj.ownerIndex].colour)}`
			}
			//
			else if (stackAction[0] === rf.STACK_UPGRADE_BUILDING) {
				const oldBuildingID = stackAction[1]
				const newBuildingType = stackAction[2]
				const compressedLocation = stackAction[3]
				const fullLocation = stack.decompressLocation(compressedLocation)
				thisStepHist.action = rf.STACK_UPGRADE_BUILDING
				thisStepHist.oldBildingID = oldBuildingID
				thisStepHist.hexID = fullLocation[1]
				thisStepHist.oldBldgGfx = `bldg_${history.getBuildingByID_HIST(oldBuildingID).type}`
				thisStepHist.newBldgGfx = `bldg_${newBuildingType}`
				Object.assign(thisStepHist, getHighlightData([fullLocation]))
			}
			//
			else if (stackAction[0] === rf.STACK_PRODUCTION_SETUP) {
				thisStepHist.action = rf.STACK_PRODUCTION_SETUP
				const locations = []
				for (const [hexID] of stackAction[1] || []) locations.push([rf.LOCATION_BUCKET, hexID, 0])
				for (const [bldgID] of stackAction[2] || []) {
					const bldg = history.getBuildingByID_HIST(bldgID)
					if (bldg) locations.push(bldg.location)
				}
				Object.assign(thisStepHist, getHighlightData(locations))
			}
			//
			else if (stackAction[0] === rf.STACK_DONKEY_REPRODUCTION) {
				thisStepHist.action = rf.STACK_DONKEY_REPRODUCTION
				thisStepHist.donkeyTileIDsAndBuckets = []
				thisStepHist.transporterGfxs = []
				thisStepHist.transporterRemovedGfxs = []
				const allLocations = []
				for (const donkeyEntry of stackAction.slice(1)) {
					const donkeyLocation = donkeyEntry[0]
					if (donkeyEntry.length > 1) {
						const removedTransporterObj = history.getTransporterByID_HIST(donkeyEntry[1])
						thisStepHist.transporterRemovedGfxs.push(`transporter_${removedTransporterObj.type}_${personal.getCorrectedColour(store.players[removedTransporterObj.ownerIndex].colour)}`)
					}
					const fullLocation = stack.decompressLocation(donkeyLocation)
					allLocations.push(fullLocation)
					thisStepHist.donkeyTileIDsAndBuckets.push([fullLocation[1], fullLocation[2]])
					thisStepHist.transporterGfxs.push(`transporter_${rf.DONKEY}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`)
				}
				Object.assign(thisStepHist, getHighlightData(allLocations))
			}
			//
			else if (stackAction[0] === rf.STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY) {
				const removedTransporterID = stackAction[1]
				const hexID = stackAction[2]
				const removedTransporterObj = history.getTransporterByID_HIST(removedTransporterID)
				thisStepHist.action = rf.STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY
				thisStepHist.hexID = hexID
				thisStepHist.transporterGfx = `transporter_${removedTransporterObj.type}_${personal.getCorrectedColour(store.players[entry[1]].colour)}`

				//Object.assign(thisStepHist, getHighlightData([fullLocation]))
			}
			// ***************************************************** WONDERS *****************************************************
			else if (stackAction[0] === rf.STACK_ADD_WONDER_BRICKS) {
				thisStepHist.action = rf.STACK_ADD_WONDER_BRICKS
				const numBricks = stackAction.length - 1
				const addBrickText = numBricks === 1 ? i18n.global.t("history.addsBricks", { count: numBricks }) : i18n.global.t("history.addsBricksPlural", { count: numBricks })
				const bricks = []
				for (const brick of stackAction.slice(1)) {
					let resGfxs = []
					for (const resID of brick) {
						const resObj = history.getResByID_HIST(resID)
						resGfxs.push(resObj.gfx)
					}
					bricks.push([...resGfxs])
				}
				thisStepHist.bricks = bricks
				thisStepHist.addBrickText = addBrickText
			}
			// Art & The Atelier: [STACK_EXHIBITION, caravanTransID, stagerIdx, targetIdx, beauty]
			// A no-show appends its reason as the 6th element.
			else if (stackAction[0] === rf.STACK_EXHIBITION) {
				thisStepHist.action = rf.STACK_EXHIBITION
				thisStepHist.stagerIdx = stackAction[2]
				thisStepHist.targetIdx = stackAction[3]
				thisStepHist.beauty = stackAction[4]
				// A show has 5 elements; a no-show carries its reason as the 6th
				thisStepHist.reason = stackAction.length > 5 ? stackAction[5] : null
				thisStepHist.reasonText = view.exhibitionReasonText(thisStepHist.reason)
				if (thisStepHist.targetIdx < -1) thisStepHist.targetName = i18n.global.t("exhibition.neutralHome")
				else {
					thisStepHist.targetName = personal.getHistoryName(thisStepHist.targetIdx)
					thisStepHist.targetClass = "mainEntryPlayer" + personal.getCorrectedColour(store.players[thisStepHist.targetIdx].colour)
				}
			}
			thisStepHist.singleStackEntryID = i - 1
			ret.stackSteps.push(thisStepHist)
		}
	}

	if (props.singleStackEntryID !== -1) {
		ret.stackSteps = ret.stackSteps.filter((step) => step.singleStackEntryID === props.singleStackEntryID)
	}

	return ret
})
</script>

<template>
	<div v-if="rf.DEBUG_USERS.includes(personal.name) && !store.viewSettings.showReplay" class="entry3Div">0: {{ entry[0] }} 1: {{ entry[1] }} 3: {{ entry[3] }}</div>
	<!-- New Game -->
	<template v-if="entry[0] === rf.HIST_NEW_GAME">
		<div class="log separator mainEntry" :class="{ selectableHistory: store.viewSettings.showReplay }" @click="clickedHistoryEntry(entry[0], entry[3], entry_ID)">
			<div class="new_turn">
				{{ $t("history.welcome") }}
				<br />
				<div v-for="(player, idx) in store.players" :key="idx" class="playerScoreSummaryDiv">
					<span class="mainEntryPlayerNewTurn" :class="'mainEntryPlayer' + personal.getCorrectedColour(player.colour)">{{ teams.playerLabel(idx) }}</span>
				</div>
			</div>
		</div>
	</template>

	<!-- GAME END -->
	<template v-if="entry[0] === rf.HIST_GAME_END">
		<div class="log separator" :class="{ selectableHistory: store.viewSettings.showReplay }" @click="clickedHistoryEntry(entry[0], entry[3], entry_ID)">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="mainEntry new_turn">
				<b><u>{{ $t("history.finalScores") }}</u></b>
				<br />
				<br />
				<!--<template v-if="store.context.finalPositions.length === 1">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[store.context.finalPositions[0]].colour)">{{ teams.playerLabel(store.context.finalPositions[0]) }}</span>
					wins as King of the Hill
				</template>
				<template v-else>-->
				<template v-if="teamFinalEntries.length > 0">
					<template v-for="(finalTeam, idx) in teamFinalEntries" :key="finalTeam.teamNumber">
						{{ view.getOrdinal(idx + 1) }}:
						<b>{{ finalTeam.label }}</b>
						— {{ finalTeam.names }}
						{{ $t("history.total", { score: finalTeam.score }) }}
						<br />
					</template>
				</template>
				<template v-else>
					<template v-for="(finalEntry, idx) in entry[3]" :key="idx">
						{{ view.getOrdinal(idx + 1) }}:
						<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[finalEntry[0]].colour)">{{ personal.getHistoryName(finalEntry[0]) }}</span>
						{{ $t("history.total", { score: finalEntry[1] }) }}
						<br />
					</template>
				</template>
				<br />
			</div>
		</div>
	</template>

	<!-- New Turn -->
	<template v-if="entry[0] === rf.HIST_NEW_TURN">
		<div class="log separator mainEntry" :class="{ selectableHistory: store.viewSettings.showReplay }" @click="clickedHistoryEntry(entry[0], entry[3], entry_ID)">
			<div class="new_turn">{{ $t("history.startOfTurn", { turn: entry[3][0] }) }}</div>
		</div>
	</template>

	<!-- CUSTOM SCENARIO ELEMENTS -->
	<template v-if="entry[0] === rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">{{ $t("history.customScenario") }}</div>
		</div>
	</template>
	<!-- HIST_PRE_PRODUCTION_MINES -->
	<template v-if="entry[0] === rf.HIST_PRE_PRODUCTION_MINES">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.mineProduction") }}</u></b>
				<br />
				<template v-for="(primaryEntry, idx) in computedEntry3.primaryProductions" :key="idx">
					<div class="flexContainer">
						<MiniHex :hexID="primaryEntry.buildingHexID" :hexPiecesToOutline="primaryEntry.hexPiecesToOutline" />
						<svg class="buildingProductionSummaryImg" xmlns="http://www.w3.org/2000/svg" viewBox="-500 -500 1000 1000">
							<circle class="mineSVGcircle" cx="0" cy="0" r="450" fill="gray" stroke="#734A36" stroke-width="100" />
						</svg>
						<template v-if="primaryEntry.outputResourcesGfx.length > 0">
							<div class="rightArrow"></div>
							<img v-for="(resGfx, idx2) in primaryEntry.outputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							<!-- ELECTRICITY: a powered mine pulls an extra good -->
							<span v-if="primaryEntry.powered" class="electricitySymbol" :title="$t('history.poweredDoubled')">⚡</span>
							<template v-if="primaryEntry.powered">
								<img v-for="(resGfx, idx3) in primaryEntry.outputResourcesGfx" :key="'d' + idx3" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							</template>
						</template>
						<template v-else>{{ $t("history.emptyMine") }}</template>
					</div>
				</template>
			</div>
		</div>
	</template>

	<!-- PRE-PRODUCTION -->
	<template v-if="entry[0] === rf.HIST_PRE_PRODUCTION">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.primaryProduction") }}</u></b>
				<br />
				<template v-for="(primaryEntry, idx) in computedEntry3.primaryProductions" :key="idx">
					<div class="flexContainer">
						<MiniHex :hexID="primaryEntry.buildingHexID" :hexPiecesToOutline="primaryEntry.hexPiecesToOutline" />
						<template v-if="primaryEntry.isPowerPlant">
							<!-- ELECTRICITY: powered power plant - fuel in, doubled electricity out -->
							<img v-for="(resGfx, pi) in primaryEntry.inputResGfx" :key="'ppin' + pi" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							<div class="rightArrow"></div>
							<span class="electricitySymbol" :title="$t('history.poweredDoubled')">⚡</span>
							<span class="electricitySymbol" :title="$t('history.poweredDoubled')">⚡</span>
							<span class="electricitySymbol" :title="$t('history.poweredDoubled')">⚡</span>
						</template>
						<template v-else>
							<img v-if="!primaryEntry.isMine" class="buildingProductionSummaryImg" :src="view.getImage(primaryEntry.bldgGfx)" />
							<svg v-if="primaryEntry.isMine" class="buildingProductionSummaryImg" xmlns="http://www.w3.org/2000/svg" viewBox="-500 -500 1000 1000">
								<circle class="mineSVGcircle" cx="0" cy="0" r="450" fill="gray" stroke="#734A36" stroke-width="100" />
							</svg>
							<template v-if="primaryEntry.outputResourcesGfx.length > 0">
								<div class="rightArrow"></div>
								<img v-for="(resGfx, idx2) in primaryEntry.outputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
								<!-- ELECTRICITY: a powered primary also produces another of its goods -->
								<span v-if="primaryEntry.powered" class="electricitySymbol" :title="$t('history.poweredDoubled')">⚡</span>
								<template v-if="primaryEntry.powered">
									<img v-for="(resGfx, idx3) in primaryEntry.poweredExtraResourcesGfx" :key="'d' + idx3" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
								</template>
							</template>
							<template v-else>{{ $t("history.emptyMine") }}</template>
						</template>
					</div>
				</template>
				<span v-if="computedEntry3.primaryProductions.length === 0">
					{{ $t("history.noPrimary") }}
					<br />
				</span>
				<b><u>{{ $t("history.geeseReproduction") }}</u></b>
				<br />
				<template v-if="computedEntry3.totalGeeseReproduction !== 0">
					<MiniHex v-for="(data, idx) in computedEntry3.geeseReproductionData" :key="idx" :hexID="data.hexID" :hexPiecesToOutline="data.hexPiecesToOutline" />
					<br />
				</template>
				<span v-if="computedEntry3.totalGeeseReproduction === 0">
					{{ $t("history.noGeese") }}
					<br />
				</span>
				<b><u>{{ $t("history.unattendedSecondary") }}</u></b>
				<br />
				<template v-for="(secondaryEntry, idx) in computedEntry3.secondaryProductions" :key="idx">
					<div class="flexContainer">
						<MiniHex :hexID="secondaryEntry.buildingHexID" :hexPiecesToOutline="secondaryEntry.hexPiecesToOutline" />
						<img class="buildingProductionSummaryImg" :src="view.getImage(secondaryEntry.bldgGfx)" />
						<img v-for="(resGfx, idx2) in secondaryEntry.inputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
						<div class="rightArrow"></div>
						<img v-for="(resGfx, idx2) in secondaryEntry.outputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
					</div>
				</template>
				<span v-if="computedEntry3.secondaryProductions.length === 0">
					{{ $t("history.noSecondary") }}
					<br />
				</span>
			</div>
		</div>
	</template>

	<!-- POST-PRODUCTION -->
	<template v-if="entry[0] === rf.HIST_POST_PRODUCTION">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.remainingSecondary") }}</u></b>
				<br />
				<template v-for="(secondaryEntry, idx) in computedEntry3.secondaryProductions" :key="idx">
					<div class="flexContainer">
						<MiniHex :hexID="secondaryEntry.buildingHexID" :hexPiecesToOutline="secondaryEntry.hexPiecesToOutline" />
						<img class="buildingProductionSummaryImg" :src="view.getImage(secondaryEntry.bldgGfx)" />
						<img v-for="(resGfx, idx2) in secondaryEntry.inputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
						<div class="rightArrow"></div>
						<img v-for="(resGfx, idx2) in secondaryEntry.outputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
					</div>
				</template>
				<span v-if="computedEntry3.secondaryProductions.length === 0">{{ $t("history.noProduction") }}</span>

				<template v-if="computedEntry3.metaResearchEntries.length > 0">
					<b><u>{{ $t("history.metaphysicalResearch") }}</u></b>
					<br />
					<template v-for="(metaResearchEntry, idx) in computedEntry3.metaResearchEntries" :key="idx">
						<div class="flexContainer">
							<MiniHex :hexID="metaResearchEntry.hexID" :hexPiecesToOutline="metaResearchEntry.hexPiecesToOutline" />
							<img class="resourceProductionSummaryImg" :src="view.getImage(`res_${rf.RES_GOOSE}`)" />
							<img class="resourceProductionSummaryImg" :src="view.getImage(`res_${rf.RES_GOOSE}`)" />
							<img class="resourceProductionSummaryImg" :src="view.getImage(`res_${rf.RES_PAPER}`)" />
							<div class="rightArrow"></div>
							<img class="resourceProductionSummaryImg" :src="view.getImage(`res_blank`)" />
						</div>
					</template>
				</template>
			</div>
		</div>
	</template>

	<!-- HIST_CHOOSE_CONFLICT -->
	<template v-if="entry[0] === rf.HIST_CHOOSE_CONFLICT">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				{{ $t("history.conflictCalledBy") }}
				<template v-for="(playerIndex, idx) in entry[3]" :key="idx">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[playerIndex].colour)">{{ personal.getHistoryName(playerIndex) }}</span>
				</template>
			</div>
		</div>
	</template>

	<!-- HIST_CONFLICT_PRAYING -->
	<template v-if="entry[0] === rf.HIST_CONFLICT_PRAYING">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.conflictPraying") }}</u></b>
				<br />
				<template v-for="(entry, idx) in computedEntry3.playerOrderDataArrs" :key="idx">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[0]].colour)">{{ personal.getHistoryName(entry[0]) }}</span>
					<span v-if="entry[1] === 1">{{ $t("history.cashesIn") }}</span>
					<span v-else-if="entry[1] === 0">{{ $t("history.keepsPraying") }}</span>
					<span v-if="entry.length > 2 && entry[2] === 1">&nbsp;{{ $t("history.preset") }}</span>
					<br />
				</template>
				<template v-if="computedEntry3.missingPlayerIndex >= 0">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[computedEntry3.missingPlayerIndex].colour)">{{ personal.getHistoryName(computedEntry3.missingPlayerIndex) }}</span>
					{{ $t("history.lastPlayerKeepsPraying") }}
				</template>
				<template v-if="computedEntry3.newPrayingOrder.length > 0">
					<br />
					<b><u>{{ $t("history.newPrayingOrder") }}</u></b>
					<br />
					<template v-for="(playerIndex, idx) in computedEntry3.newPrayingOrder" :key="idx">
						<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[playerIndex].colour)">{{ personal.getHistoryName(playerIndex) }}</span>
					</template>
					<img class="templeIconImg" :src="view.getImage('temple_icon')" />
				</template>
			</div>
		</div>
	</template>

	<!-- HIST_CONFLICT_TURN_ORDER -->
	<template v-if="entry[0] === rf.HIST_CONFLICT_TURN_ORDER">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.conflictTurnOrder") }}</u></b>
				<br />
				<template v-for="(choiceEntry, idx) in computedEntry3.playerOrderData" :key="idx">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[choiceEntry[0]].colour)">{{ personal.getHistoryName(choiceEntry[0]) }}</span>
					{{ $t("history.choosesToPlay", { position: view.getOrdinal(choiceEntry[1] + 1) }) }}
					<span v-if="choiceEntry.length > 2 && choiceEntry[2] === 1">{{ $t("history.preset") }}</span>
					<br />
				</template>
				<template v-if="computedEntry3.missingPlayerData[0] >= 0">
					<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[computedEntry3.missingPlayerData[0]].colour)">{{ personal.getHistoryName(computedEntry3.missingPlayerData[0]) }}</span>
					{{ $t("history.hasToPlay", { position: view.getOrdinal(computedEntry3.missingPlayerData[1] + 1) }) }}
				</template>
				<template v-if="computedEntry3.newTurnOrder.length > 0">
					<br />
					<b><u>{{ $t("history.newTurnOrder") }}</u></b>
					<br />
					<template v-for="(playerIndex, idx) in computedEntry3.newTurnOrder" :key="idx">
						<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[playerIndex].colour)">{{ personal.getHistoryName(playerIndex) }}</span>
					</template>
				</template>
			</div>
		</div>
	</template>

	<!-- HIST_NO_CONFLICT -->
	<template v-if="entry[0] === rf.HIST_NO_CONFLICT">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<b><u>{{ $t("history.noConflict") }}</u></b>
			</div>
		</div>
	</template>

	<!-- REWIND -->
	<template v-if="entry[0] === rf.HIST_REWIND">
		<div class="log">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="mainEntry rewind">{{ $t("history.gameRewound", { name: getRewindName(entry[1]) }) }}</div>
		</div>
	</template>

	<!-- RESIGN -->
	<template v-if="entry[0] === rf.HIST_RESIGN">
		<div class="log">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="mainEntry rewind">{{ $t("history.resigns", { name: entry[3][0] }) }}</div>
		</div>
	</template>

	<!-- KICKOUT -->
	<template v-if="entry[0] === rf.HIST_KICKOUT">
		<div class="log">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="mainEntry rewind">{{ $t("history.kickedOut", { name: personal.getHistoryName(entry[3][0]) }) }}</div>
		</div>
	</template>

	<!-- PLAYER ACTIONS -->
	<!-- PLAYER ACTIONS -->
	<!-- PLAYER ACTIONS -->

	<!-- NO PRODUCTION-->
	<template v-if="entry[0] === rf.HIST_NO_PRODUCTION_ACTIONS || entry[0] === rf.HIST_NO_MOVEMENT_ACTIONS || entry[0] === rf.HIST_NO_BUILDING_ACTIONS || entry[0] === rf.HIST_NO_WONDER_ACTIONS">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[1]].colour)">{{ personal.getHistoryName(entry[1]) }}</span>
				<span v-if="entry[0] === rf.HIST_NO_PRODUCTION_ACTIONS">{{ $t("history.skipsProduction") }}</span>
				<span v-else-if="entry[0] === rf.HIST_NO_MOVEMENT_ACTIONS">{{ $t("history.skipsMovement") }}</span>
				<span v-else-if="entry[0] === rf.HIST_NO_BUILDING_ACTIONS">{{ $t("history.skipsBuilding") }}</span>
				<span v-else-if="entry[0] === rf.HIST_NO_WONDER_ACTIONS">{{ $t("history.skipsWonder") }}</span>
			</div>
		</div>
	</template>

	<!-- ADD HEX -->

	<!-- CHOOSE HOME TILE-->
	<template v-if="entry[0] === rf.HIST_CHOOSE_HOME_TILE">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span>
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[1]].colour)">{{ personal.getHistoryName(entry[1]) }}</span>
				{{ $t("history.choosesHomeTile") }}
				<br />
				<div class="flexContainer">
					<MiniHex :hexID="computedEntry3.hexID" :hexPiecesToOutline="computedEntry3.hexPiecesToOutline" />
					<img class="buildingProductionSummaryImg" :src="view.getImage(computedEntry3.homeTileGfx)" />
					<img v-for="(transporterGfx, idx) in computedEntry3.transporterGfxs" :key="idx" class="buildingProductionTransporterImg" :src="view.getImage(transporterGfx)" />
					<img v-for="(resGfx, idx) in computedEntry3.resGfxs" :key="idx" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
				</div>
			</div>
		</div>
	</template>

	<!-- &c JUMPSTART -->
	<template v-if="entry[0] === rf.HIST_JUMPSTART_ADD_GOOD || entry[0] === rf.HIST_JUMPSTART_BID">
		<div class="log mainEntry">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="container">
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[1]].colour)">{{ personal.getHistoryName(entry[1]) }}</span>
				<template v-if="entry[0] === rf.HIST_JUMPSTART_ADD_GOOD">
					{{ " " + $t("jumpstart.histAddsGood", { pile: entry[3][0] + 1 }) }}
					<img class="resourceProductionSummaryImg" :src="view.getImage('res_' + entry[3][1])" />
				</template>
				<template v-else>{{ " " + $t("jumpstart.histBids", { pile: entry[3][0] + 1, amount: entry[3][1] }) }}</template>
			</div>
		</div>
	</template>
	<template v-if="entry[0] === rf.HIST_JUMPSTART_RESULT">
		<div class="log mainEntry">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="container">
				<b>{{ $t("jumpstart.histResult") }}</b>
				<div v-for="(pile, pileIdx) in entry[3][0]" :key="pileIdx">
					{{ pileIdx + 1 }}:
					<span v-if="entry[3][1][pileIdx] !== -1" class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[3][1][pileIdx]].colour)">{{ personal.getHistoryName(entry[3][1][pileIdx]) }} (-{{ entry[3][2][pileIdx] }})</span>
					<img v-for="(resType, idx) in pile" :key="idx" class="resourceProductionSummaryImg" :src="view.getImage('res_' + resType)" />
				</div>
			</div>
		</div>
	</template>

	<!-- PLAYER TRADE -->
	<template v-if="entry[0] === rf.HIST_PLAYER_TRADE">
		<div class="log mainEntry">
			<div class="header">
				<span>{{ funcs.timestampToString(entry[2]) }}</span>
			</div>
			<div class="container">
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[1]].colour)">{{ personal.getHistoryName(entry[1]) }}</span>
				{{ $t("trade.offers") }}
				<img v-for="(resGfx, idx) in computedEntry3.offeredResGfxs" :key="'give' + idx" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
				{{ $t("trade.to") }}
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[3][0]].colour)">{{ personal.getHistoryName(entry[3][0]) }}</span>
				{{ $t("trade.for") }}
				<img v-for="(resGfx, idx) in computedEntry3.requestedResGfxs" :key="'receive' + idx" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
				<div v-if="entry[3][3] === true">{{ $t("trade.presetsCleared") }}</div>
			</div>
		</div>
	</template>

	<!-- STACK ACTIONS -->
	<template v-if="entry[0] === rf.HIST_STACK_ACTIONS">
		<div class="log mainEntry selectableHistory" @click="clickedHistoryEntry(entry[0], entry[3], computedEntry3, entry_ID)">
			<div class="header">
				<span v-if="entry[2] !== -1">
					{{ funcs.timestampToString(entry[2]) }}
				</span>
			</div>
			<div class="container">
				<span class="mainEntryPlayer" :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[entry[1]].colour)">{{ personal.getHistoryName(entry[1]) }}</span>
				<strong v-if="computedEntry3.title">{{ computedEntry3.title }}</strong>
				<br />
				<template v-for="(stackEntry, idx) in computedEntry3.stackSteps" :key="idx">
					<!-- LAND MOVE (a train ride reuses this, minus the fare shown as spent) -->
					<template v-if="stackEntry.action === rf.STACK_MOVE_LAND || stackEntry.action === rf.STACK_TAKE_TRAIN">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [])">
							<span v-if="stackEntry.action === rf.STACK_TAKE_TRAIN" class="trainRideLabel">{{ $t("history.takesTrain") }}</span>
							<MiniHex :hexID="stackEntry.fromHexID" :hexPiecesToOutline="[[stackEntry.fromHexID, [stackEntry.fromBucketId]]]" :resGfx="stackEntry.fareGfx" />
							<img v-for="i in stackEntry.numGeeseFollowing" :key="i" class="stackResFollowingTransporterImg" :src="view.getImage(`res_${rf.RES_GOOSE}`)" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							<img class="stackContentsImg" v-for="(content, idx2) in stackEntry.contentsGfx" :key="idx2" :src="view.getImage(content)" />
							<div class="rightArrow"></div>
							<MiniHex :hexID="stackEntry.toHexID" :hexPiecesToOutline="[[stackEntry.toHexID, [stackEntry.toBucketId]]]" />
							<span v-if="stackEntry.droppedGeese">{{ $t("history.dropsGeese") }}</span>
						</div>
					</template>
					<!-- WATER MOVE -->
					<template v-else-if="stackEntry.action === rf.STACK_MOVE_WATER">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.fromData.hexPiecesToHighlight.concat(stackEntry.toData.hexPiecesToHighlight), stackEntry.fromData.riversToOutline.concat(stackEntry.toData.riversToOutline), stackEntry.fromData.shoresToHighlight.concat(stackEntry.toData.shoresToHighlight), stackEntry.fromData.halfShoresToHighlight.concat(stackEntry.toData.halfShoresToHighlight))">
							<MiniHex :hexID="stackEntry.fromHexID" :hexPiecesToOutline="stackEntry.fromData.hexPiecesToOutline" :riversToOutline="stackEntry.fromData.riversToOutline" :shoresToOutline="stackEntry.fromData.shoresToHighlight" :halfShoresToOutline="stackEntry.fromData.halfShoresToOutline" />
							<img v-for="i in stackEntry.numGeeseFollowing" :key="i" class="stackResFollowingTransporterImg" :src="view.getImage(`res_${rf.RES_GOOSE}`)" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							<img class="stackContentsImg" v-for="(content, idx2) in stackEntry.contentsGfx" :key="idx2" :src="view.getImage(content)" />
							<div class="rightArrow"></div>
							<MiniHex :hexID="stackEntry.toHexID" :hexPiecesToOutline="stackEntry.toData.hexPiecesToOutline" :riversToOutline="stackEntry.toData.riversToOutline" :shoresToOutline="stackEntry.toData.shoresToOutline" :halfShoresToOutline="stackEntry.toData.halfShoresToOutline" />
							<template v-if="stackEntry.geeseDropLocation.hexID !== -1">
								{{ $t("history.dropsGeese") }}
								<MiniHex :hexID="stackEntry.toHexID" :hexPiecesToOutline="stackEntry.geeseDropLocation.hexPiecesToOutline" :riversToOutline="stackEntry.geeseDropLocation.riversToOutline" :shoresToOutline="stackEntry.geeseDropLocation.shoresToOutline" :halfShoresToOutline="stackEntry.geeseDropLocation.halfShoresToOutline" />
							</template>
						</div>
					</template>
					<!-- PICKUP RES -->
					<template v-else-if="stackEntry.action === rf.STACK_STRICT_PICKUP_RES">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, stackEntry.riversToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" :riversToOutline="stackEntry.riversToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.picksUp") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
						</div>
					</template>
					<!-- PICKUP Transporter -->
					<template v-else-if="stackEntry.action === rf.STACK_PICKUP_TRANSPORTER">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, stackEntry.riversToHighlight, stackEntry.shoresToHighlight, stackEntry.halfShoresToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" :riversToOutline="stackEntry.riversToOutline" :shoresToOutline="stackEntry.shoresToHighlight" :halfShoresToOutline="stackEntry.halfShoresToHighlight" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.pickingUpTransporterGfx}`)" />
							{{ $t("history.picksUp") }}&nbsp;
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.beingCarriedTransporterGfx}`)" />
						</div>
					</template>
					<!-- STACK_STRICT_DROP_RES -->
					<template v-else-if="stackEntry.action === rf.STACK_STRICT_DROP_RES">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.drops") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
						</div>
					</template>
					<!-- STACK_STRICT_FERRY_RES -->
					<template v-else-if="stackEntry.action === rf.STACK_STRICT_FERRY_RES">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight)">
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.ferries") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
						</div>
					</template>
					<!-- DROP Transporter -->
					<template v-else-if="stackEntry.action === rf.STACK_DROP_TRANSPORTER">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, stackEntry.riversToHighlight, stackEntry.shoresToHighlight, stackEntry.halfShoresToHighlight)">
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.carryingTransporterGfx}`)" />
							{{ $t("history.drops") }}&nbsp;
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.beingDroppedTransporterGfx}`)" />
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" :riversToOutline="stackEntry.riversToOutline" :shoresToOutline="stackEntry.shoresToHighlight" :halfShoresToOutline="stackEntry.halfShoresToHighlight" />
						</div>
					</template>
					<!-- STEAL RES -->
					<template v-else-if="stackEntry.action === rf.STACK_STEAL_RES">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, stackEntry.riversToHighlight, stackEntry.shoresToHighlight, stackEntry.halfShoresToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" :riversToOutline="stackEntry.riversToOutline" :shoresToOutline="stackEntry.shoresToOutline" :halfShoresToOutline="stackEntry.halfShoresToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.transfers") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
							{{ $t("history.from") }}
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.otherTransporterGfx}`)" />
						</div>
					</template>
					<!-- PICKUP RES AS FOLLOWER -->
					<template v-else-if="stackEntry.action === rf.STACK_PICKUP_RES_TO_FOLLOW">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, stackEntry.riversToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" :riversToOutline="stackEntry.riversToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.picksUpFollower") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
						</div>
					</template>
					<!-- STACK_DROP_RES_FOLLOWING -->
					<template v-else-if="stackEntry.action === rf.STACK_DROP_RES_FOLLOWING">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight)">
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.depositsFollower") }}&nbsp;
							<img v-for="(resGfx, idx) in stackEntry.resGfxs" :key="idx" class="stackContentsImg" :src="view.getImage(resGfx)" />
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
						</div>
					</template>
					<!-- BUILD ROAD -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_ROAD">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.fromData.hexPiecesToHighlight.concat(stackEntry.toData.hexPiecesToHighlight))">
							<MiniHex :hexID="stackEntry.fromHexID" :hexPiecesToOutline="stackEntry.fromData.hexPiecesToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.buildsRoad") }}
							<div class="rightArrow"></div>
							<MiniHex :hexID="stackEntry.toHexID" :hexPiecesToOutline="stackEntry.toData.hexPiecesToOutline" />
						</div>
					</template>
					<!-- BUILD POWER LINE -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_POWER_LINE">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.fromData.hexPiecesToHighlight.concat(stackEntry.toData.hexPiecesToHighlight))">
							<MiniHex :hexID="stackEntry.fromHexID" :hexPiecesToOutline="stackEntry.fromData.hexPiecesToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.buildsPowerLine") }}
							<div class="rightArrow"></div>
							<MiniHex :hexID="stackEntry.toHexID" :hexPiecesToOutline="stackEntry.toData.hexPiecesToOutline" />
						</div>
					</template>
					<!-- BUILD BRIDGE -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_BRIDGE">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], [], [], [], [], stackEntry.bridgeHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :bridgehighlight="stackEntry.bridgeHighlight" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.buildsBridge") }}
						</div>
					</template>
					<!-- BUILD ROAD & BRIDGE (CITY) -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_ROAD_BRIDGE">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], [], [], [], [], stackEntry.bridgeHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :bridgehighlight="stackEntry.bridgeHighlight" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.buildsRoadBridge") }}
						</div>
					</template>
					<!-- BUILD WALL -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_WALL">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], [], [], [], [], [], stackEntry.hex1wallHighlight.concat(stackEntry.hex2wallHighlight))">
							<MiniHex :hexID="stackEntry.hex1ID" :wallsToOutline="stackEntry.hex1wallHighlight" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.buildsWall", { level: stackEntry.newLevel }) }}
							<MiniHex :hexID="stackEntry.hex2ID" :wallsToOutline="stackEntry.hex2wallHighlight" />

							<g v-if="stackEntry.ejectedTransporterGfxs.length > 0">
								{{ $t("history.pushesToSea") }}
								<g v-for="ejectedTransporterGfx in stackEntry.ejectedTransporterGfxs" :key="ejectedTransporterGfx">
									<img class="stackTransporterImg" :src="view.getImage(`${ejectedTransporterGfx}`)" />
								</g>
							</g>
						</div>
					</template>
					<!-- DEMOLISH WALL-->
					<template v-if="stackEntry.action === rf.STACK_DEMOLISH_WALL">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], [], [], [], [], [], stackEntry.hex1wallHighlight.concat(stackEntry.hex2wallHighlight))">
							<MiniHex :hexID="stackEntry.hex1ID" :wallsToOutline="stackEntry.hex1wallHighlight" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.demolishesWall", { level: stackEntry.currentLevel }) }}&nbsp;
							<MiniHex :hexID="stackEntry.hex2ID" :wallsToOutline="stackEntry.hex2wallHighlight" />
						</div>
					</template>
					<!-- BUILD BUILDING -->
					<template v-if="stackEntry.action === rf.STACK_BUILD_BUILDING">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [], [], stackEntry.buildingsToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.builds") }}
							<img v-if="!stackEntry.isMine" class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.bldgGfx)" />
							<svg v-if="stackEntry.isMine" class="buildingProductionSummaryImg" xmlns="http://www.w3.org/2000/svg" viewBox="-110 -110 220 220">
								<circle cx="0" cy="0" r="100" fill="gray" stroke="#734A36" stroke-width="20" />
								<text x="-40" y="10" class="mineText redMineText">
									{{ stackEntry.mineContent[1] }}
								</text>
								<text class="mineText goldMineText" x="40" y="10">
									{{ stackEntry.mineContent[0] }}
								</text>
							</svg>
						</div>
					</template>
					<!-- STACK_RESHAFT_MINE -->
					<template v-if="stackEntry.action === rf.STACK_RESHAFT_MINE">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [], [], stackEntry.buildingsToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="stackTransporterImg" :src="view.getImage(`${stackEntry.transporterGfx}`)" />
							{{ $t("history.reshaftsMine") }}
							<svg class="buildingProductionSummaryImg" xmlns="http://www.w3.org/2000/svg" viewBox="-110 -110 220 220">
								<circle cx="0" cy="0" r="100" fill="gray" stroke="#734A36" stroke-width="20" />
								<text x="-40" y="10" class="mineText redMineText">
									{{ stackEntry.mineContent[1] }}
								</text>
								<text class="mineText goldMineText" x="40" y="10">
									{{ stackEntry.mineContent[0] }}
								</text>
							</svg>
						</div>
					</template>
					<!-- STACK_BOMB_BUILDING -->
					<template v-if="stackEntry.action === rf.STACK_BOMB_BUILDING">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [], [], stackEntry.buildingsToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfx)" />
							{{ $t("history.bombs") }}
							<img class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.bldgGfx)" />
						</div>
					</template>
					<!-- STACK_STRENGTHEN_BUILDING -->
					<template v-if="stackEntry.action === rf.STACK_STRENGTHEN_BUILDING">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [], [], stackEntry.buildingsToHighlight)">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfx)" />
							{{ $t("history.strengthens") }}
							<img class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.bldgGfx)" />
						</div>
					</template>
					<!-- MANUAL PRODUCTION -->
					<template v-if="stackEntry.action === rf.STACK_MANUAL_PRODUCTION">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfx)" />
							<img class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.bldgGfx)" />
							<img v-for="(resGfx, idx2) in stackEntry.inputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							<!-- If outputting rowboat, must split lines here-->
							<template v-if="stackEntry.outputResourcesGfx[0].slice(0, 14) === 'transporter_34'">
								<br />
								&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
							</template>
							<div class="rightArrow"></div>
							<img v-for="(resGfx, idx2) in stackEntry.outputResourcesGfx" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							<template v-if="stackEntry.waterTransportOutputData.hexID">
								<MiniHex :hexID="stackEntry.waterTransportOutputData.hexID" :shoresToOutline="stackEntry.waterTransportOutputData.shoresToOutline" :halfShoresToOutline="stackEntry.waterTransportOutputData.halfShoresToOutline" :riversToOutline="stackEntry.waterTransportOutputData.riversToOutline" />
							</template>
						</div>
					</template>
					<!-- STACK_DO_RESEARCH -->
					<template v-if="stackEntry.action === rf.STACK_DO_RESEARCH">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							<MiniHex :hexID="stackEntry.hexID" />
							<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfx)" />
							{{ $t("history.researches") }}
							<img class="researchImg" :src="view.getImage(`research_${stackEntry.RND_IDX}`)" />
							{{ view.rndName(stackEntry.RND_IDX) }}
							<span v-if="stackEntry.geeseUsed === 1">
								<br />
								{{ $t("history.fundamentalResearch") }}
							</span>
						</div>
					</template>
					<!-- STACK_UPGRADE_BUILDING -->
					<template v-if="stackEntry.action === rf.STACK_UPGRADE_BUILDING">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							<MiniHex :hexID="stackEntry.hexID" :hexPiecesToOutline="stackEntry.hexPiecesToOutline" />
							<img class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.oldBldgGfx)" />
							{{ $t("history.upgradedTo") }}&nbsp;
							<img class="buildingProductionSummaryImg" :src="view.getImage(stackEntry.newBldgGfx)" />
						</div>
					</template>
					<!-- &c PRODUCTION SETUP -->
					<template v-if="stackEntry.action === rf.STACK_PRODUCTION_SETUP">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							{{ $t("history.productionSetup") }}
						</div>
					</template>
					<!-- DONKEY REPRODUCTION -->
					<template v-if="stackEntry.action === rf.STACK_DONKEY_REPRODUCTION">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							{{ $t("history.donkeyReproduction") }}
							<div class="lineBreak"></div>
							<template v-for="(entry, idx) in stackEntry.donkeyTileIDsAndBuckets" :key="idx">
								<div class="flexContainer">
									<MiniHex :hexID="entry[0]" :hexPiecesToOutline="[[entry[0], [entry[1]]]]" />
									<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfxs[idx])" />
									<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfxs[idx])" />
									<div class="rightArrow"></div>
									<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfxs[idx])" />
								</div>
							</template>
							<template v-if="stackEntry.transporterRemovedGfxs.length > 0">
								<div class="flexContainer">
									{{ $t("history.byRemoving") }}&nbsp;
									<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterRemovedGfxs[0])" />
								</div>
							</template>
						</div>
					</template>
					<!-- STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY -->
					<template v-if="stackEntry.action === rf.STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], [], [], [], [], [])">
							<MiniHex :hexID="stackEntry.hexID" />

							{{ $t("history.excessTransporterRemoved") }}&nbsp;
							<img class="buildingProductionTransporterImg" :src="view.getImage(stackEntry.transporterGfx)" />
						</div>
					</template>
					<!-- WONDER -->
					<template v-if="stackEntry.action === rf.STACK_ADD_WONDER_BRICKS">
						<div class="flexContainer stackEntryDiv" @click.stop="clickedStackEntry(entry[0], stackEntry.hexPiecesToHighlight, [], [], [], [])">
							{{ stackEntry.addBrickText }}
							<br />
							<div v-for="(brick, idx) in stackEntry.bricks" :key="idx" class="flexContainer">
								<span v-if="idx > 0">+&nbsp;</span>
								<img v-for="(resGfx, idx2) in brick" :key="idx2" class="resourceProductionSummaryImg" :src="view.getImage(resGfx)" />
							</div>
						</div>
					</template>
					<!-- Art & The Atelier: EXHIBITION -->
					<template v-if="stackEntry.action === rf.STACK_EXHIBITION">
						<div class="flexContainer stackEntryDiv">
							<i18n-t v-if="stackEntry.beauty > 0" keypath="history.stagedExhibition" tag="span" scope="global">
								<template #name><span :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[stackEntry.stagerIdx].colour)">{{ personal.getHistoryName(stackEntry.stagerIdx) }}</span></template>
								<template #target><span :class="stackEntry.targetClass">{{ stackEntry.targetName }}</span></template>
								<template #beauty>{{ stackEntry.beauty }}</template>
							</i18n-t>
							<i18n-t v-else-if="stackEntry.reasonText" keypath="history.exhibitionNoShow" tag="span" scope="global">
								<template #name><span :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[stackEntry.stagerIdx].colour)">{{ personal.getHistoryName(stackEntry.stagerIdx) }}</span></template>
								<template #target><span :class="stackEntry.targetClass">{{ stackEntry.targetName }}</span></template>
								<template #reason>{{ stackEntry.reasonText }}</template>
							</i18n-t>
							<i18n-t v-else keypath="history.caravanArrived" tag="span" scope="global">
								<template #name><span :class="'mainEntryPlayer' + personal.getCorrectedColour(store.players[stackEntry.stagerIdx].colour)">{{ personal.getHistoryName(stackEntry.stagerIdx) }}</span></template>
								<template #target><span :class="stackEntry.targetClass">{{ stackEntry.targetName }}</span></template>
							</i18n-t>
						</div>
					</template>
					<!-- End of stack entries -->
				</template>
			</div>
		</div>
	</template>
	<!-- END -->
</template>

<style scoped>
.container {
	display: inline-block;
}

.entry3Div {
	width: 426px;
}

.playerScoreSummaryDiv {
	border: 1px solid white;
	display: inline-block;
	font-size: 20px;
	font-weight: bolder;
	margin: 4px;
	padding: 0px;
	box-sizing: border-box;
}

.flexContainer {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0px;
	/* Add spacing between elements */
	margin-bottom: 2px;
}

.lineBreak {
	width: 100%;
	height: 0;
}

.log {
	direction: ltr;
	margin: 5px;
	border: #000 1px solid;
	text-align: left;
	padding: 3px 3px 3px 3px;
	background-size: 35px 34px;
	background-repeat: no-repeat;
	background-position: right top;
	background-color: #d4eafd;
	z-index: 30;
}

.log .header {
	font-size: 0.8em;
}

.mainEntry {
	line-height: 25px;
}

.selectableHistory:hover:not(:has(.stackEntryDiv:hover)) {
	border: 1px solid yellow;
}

.log .new_turn {
	background-color: #000;
	text-align: center;
	color: #fff;
	font-weight: bold;
	font-size: 1.2em;
	padding: 8px;
}

.log .rewind {
	background-color: #d4eafd;
	text-align: center;
	color: #000;
	font-weight: bold;
	font-size: 1.2em;
	padding: 8px;
}

.log.separator {
	padding: 3px;
}

/*.reverseHistory {
	display: flex;
	flex-direction: column-reverse;
}*/

/** Production */
.buildingProductionSummaryImg {
	width: 50px;
	height: 50px;
	margin-right: 10px;
}

.buildingProductionTransporterImg {
	height: 40px;
	margin-right: 5px;
}

.resourceProductionSummaryImg {
	/*width: 35px; no; allow transporters to be variable width */
	height: 35px;
	width: auto;
	max-width: 56px;
	margin-right: 5px;
}

.rightArrow {
	position: relative;
	width: 50px;
	height: 0;
	border-bottom: 10px solid black;
	display: inline-block;
	vertical-align: middle;
	margin-left: 4px;
	margin-right: 14px;
}

.rightArrow::after {
	content: "";
	width: 0;
	height: 0;
	border-top: 15px solid transparent;
	border-bottom: 15px solid transparent;
	border-left: 30px solid black;
	position: absolute;
	right: -10px;
	top: -10.5px;
}

/* ELECTRICITY history markers */
.electricitySymbol {
	font-size: 28px;
	line-height: 1;
	margin-right: 4px;
	vertical-align: middle;
	color: #b22222;
}

/******** STACK ITEMS */
.stackEntryDiv {
	border: 2px solid black;
	padding: 2px;
	width: 426px;
}

.stackEntryDiv:hover {
	border: 2px solid yellow;
}

.stackResFollowingTransporterImg {
	width: 20px;
	height: 20px;
	margin-right: 2px;
	border: 2px solid black;
	box-sizing: border-box;
}

/* Trains: labels the entry as a train ride; the fare is drawn on the departure hex */
.trainRideLabel {
	font-weight: bold;
	margin-right: 4px;
	white-space: nowrap;
}

.stackTransporterImg {
	height: 40px;
	margin-right: 2px;
}

.stackContentsImg {
	width: 30px;
	height: 30px;
	margin-right: 2px;
	border: 2px solid black;
	box-sizing: border-box;
}

.templeIconImg {
	width: 38px;
	height: 38px;
	vertical-align: middle;
}

.mineText {
	fill: gold;
	stroke: black;
	font-weight: 700;
	text-anchor: middle;
	dominant-baseline: central;
	/* 'central' often aligns better than 'middle' in CSS */
	font-size: 175px;
	stroke-width: 10px;
}

.goldMineText {
	fill: gold;
}

.redMineText {
	fill: red;
}

.researchImg {
	height: 47px;
	margin-left: 2px;
	margin-right: 2px;
}
</style>
