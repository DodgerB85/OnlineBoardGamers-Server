/** History Functions
 *  Generally handles clicks to a history entry
 * So this sets up the appropriate flashing highlights in the game
 */

import * as rf from "./KFWreference"
import { useModelStore } from "../stores/KFWstore.js"
import { nextTick } from "vue"

const DESTINATION_ACTIONS = [rf.ACT_TILE_GET_RES, rf.ACT_TILE_GET_RES_CHOICE_THEN_ALL, rf.ACT_TILE_SKILL_FOR_RES]

export async function setupHistoryHighlight(action, entry3, entry_id, playerIndex = -1) {
	const store = useModelStore()
	store.clearHistoryHelpers()
	await nextTick()
	if (!Array.isArray(entry3)) {
		if (playerIndex >= 0) store.historyHelpers.histPlayerIndexesToHighlight.push(playerIndex)
		return
	}

	const ids = new Set()
	const addTileID = (id) => {
		const def = rf.ALL_TILES.find((tile) => tile.tileID.includes(id))
		if (def) ids.add(id)
	}

	if (action === rf.HIST_BID_ON_TILE || action === rf.HIST_COLLECT_BOAT_RESOURCES || action === rf.HIST_COLLECT_BOAT_TILE || action === rf.HIST_REPLACE_SEA_BASTION_2 || action === rf.HIST_GET_FARM_ITEMS || action === rf.HIST_FREE_UPGRADE || action === rf.HIST_FREE_EXTENSION) {
		addTileID(entry3[0])
	} else if (action === rf.HIST_ACT_ON_TILE) {
		addTileID(entry3[0])
		const def = rf.ALL_TILES.find((tile) => tile.tileID.includes(entry3[0]))
		const actionType = def?.action?.[0]
		const clean = entry3[entry3.length - 1]
		if (actionType === rf.ACT_TILE_USE_OTHER_TILE) addTileID(entry3[entry3.length - 2])
		else if (actionType === rf.ACT_TILE_MOVE_AND_UPGRADE) {
			for (const step of clean || []) {
				if (!Array.isArray(step) || step.length === 0) continue
				if (step[0] === -3 || step[0] === -4) addTileID(step[1])
				else {
					addTileID(step[0])
					addTileID(step[1])
				}
			}
		} else if (DESTINATION_ACTIONS.includes(actionType)) {
			if (Array.isArray(clean)) addTileID(clean[0])
		} else if (actionType === rf.ACT_TILE_CONTRACT_OR_AND_ITEMS && Array.isArray(clean) && clean.length === 2 && clean[0] !== -1) {
			addTileID(clean[0])
		}
	} else if (action === rf.HIST_VILLAGE_EXPANSION) {
		for (const id of entry3) addTileID(id)
	} else if (action === rf.HIST_CHOSEN_WINTER_TILES) {
		for (let i = Array.isArray(entry3[0]) ? 1 : 0; i < entry3.length; i++) addTileID(entry3[i])
	} else if (action === rf.HIST_FILL_BOAT_TILES) {
		for (const boatEntry of entry3) if (Array.isArray(boatEntry)) addTileID(boatEntry[0])
	} else if (action === rf.HIST_COLLECT_SEASON_TILES || action === rf.HIST_COLLECT_OUTBID_MEEPLES) {
		for (const playerEntries of entry3) {
			if (!Array.isArray(playerEntries)) continue
			for (const tileEntry of playerEntries) {
				if (Array.isArray(tileEntry)) addTileID(tileEntry[0])
			}
		}
	}

	store.historyHelpers.histTileIDsToHighlight.push(...ids)
	if (playerIndex >= 0) store.historyHelpers.histPlayerIndexesToHighlight.push(playerIndex)
}
