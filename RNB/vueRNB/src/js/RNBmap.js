/**
 * These are functions to do with manipulating or interacting with the map.
 * NOTE: Pixel / hex coord / layout / display functions are generally in RNBhex
 * This is for more "game" type functions, rather than display/layout
 * If they do not need to be directly in the component, it is easier to put them here.
 * This helps to stop the component getting cluttered up with a lot of functions,
 * and keeps the component mainly for the display
 *
 */

/**
AVAILABLE FUNCTIONS
===================
resetAllEdgeData()
updateEdgeData()
getAnyHexPlacementError(tile, hexRef, rotation)
addBridgeToMap(hexID, bridgeArr, deductResources)
addBuildingToMap(buildingType, location, deductResources)
isVertexGroupValid(vertexGroup)
addWallToMap(hex1ID, hex2ID, playerIndex, deductResources)
clickedRes(event, hexID, resID)
clickedResOnTransporter(transporterID, resourceID)
sortTransporters(transporterID)
clickedTransporter(transporterID)
addRoadToMap([fromHexID, fromBucketId], [toHexID, toBucketId])

*/

import * as rf from "./RNBreference.js"
import * as hd from "./RNBhex.js"
import * as controller from "./RNBcontroller.js"
import * as model from "./RNBmodel.js"
import * as vec from "./RNBvector.js"
import * as util from "./RNButil.js"
import * as loc from "./RNBlocation.js"
import * as graph from "./RNBgraph.js"
import * as highlight from "./RNBhighlight"
//import * as computes from "./RNBcomputes"
import * as context from "./RNBcontext"
import * as prod from "./RNBproduce"
import * as stack from "./RNBstack"
import * as produce from "./RNBproduce"
import * as atelier from "./RNBatelier"
import * as train from "./RNBtrain"
import * as productionSetup from "./RNBproductionSetup.js"
import * as teams from "./RNBteams.js"
import * as view from "./RNBview"
import i18n from "../i18n"

import { useModelStore } from "../stores/RNBstore.js"
import { usePersonalStore } from "../stores/RNBpersonal.js"

export function addNewEdge(hexIds) {
	const store = useModelStore()

	let hexData = model.getHexByID(hexIds[0])
	let otherHexData = model.getHexByID(hexIds[1])
	let joiningSide = hd.getJoiningSide(hexData.coord, otherHexData.coord)
	let otherSide = (joiningSide + 3) % 6
	// CITY: the moat is internal to the city, so its edges are land-to-land. The road
	// enters the city at the outer side node, and the bridge crosses the moat behind it.
	const hexIsCity = hexData.hexTerrainID === rf.CITY
	const otherIsCity = otherHexData.hexTerrainID === rf.CITY
	const involvesCity = hexIsCity || otherIsCity
	let hasRiver = !involvesCity && (hexData.sideRiverVertexIds[joiningSide] >= 0 || otherHexData.sideRiverVertexIds[otherSide] >= 0)
	// CITY: a city edge to a river side behaves like a river edge for roads/power
	// lines - two options, one per bank of the neighbouring river (not city-to-city)
	const cityRiverNeighbour = involvesCity && !(hexIsCity && otherIsCity) && (hexIsCity ? otherHexData.sideRiverVertexIds[otherSide] >= 0 : hexData.sideRiverVertexIds[joiningSide] >= 0)
	// Find out the direction we're going in
	let firstOppositeVertex = (joiningSide + 4) % 6
	let secondOppositeVertex = (firstOppositeVertex + 5) % 6
	let edgeId = store.mapData.edgeData.length

	store.mapData.edgeData.push({
		edgeID: edgeId,
		edgeHexIDs: hexIds,
		wall: [0, -1], // [wallLevel, ownerIndex]
		// DO NOT USE - Wall points calculated on the fly depending on map size / zoom
		//wallSVGpoints: hd.getWallSVGpoints(hexData.hexID, store.mapData.neighbours[i][j], false),
		joiningSides: [joiningSide, otherSide],
		joiningVertexes: [
			[joiningSide, firstOppositeVertex],
			[(joiningSide + 1) % 6, secondOppositeVertex],
		],
		hasRoad: hasRiver || cityRiverNeighbour ? [false, false] : [false], // Road either side of the river,
		hasPowerLine: hasRiver || cityRiverNeighbour ? [false, false] : [false], // Power line either side of the river,
		hasTrainTrack: hasRiver || cityRiverNeighbour ? [false, false] : [false], // Rail track either side of the river,
		hasRiver: hasRiver,
	})

	// Update the hexes with the edgeData idx
	hexData.edgeLookup[joiningSide] = edgeId
	hexData.hexLookup[joiningSide] = hexIds[1]
	otherHexData.edgeLookup[otherSide] = edgeId
	otherHexData.hexLookup[otherSide] = hexIds[0]
}

export function getJoiningSideFromHexIDs(hex1ID, hex2ID) {
	return hd.getJoiningSide(model.getHexByID(hex1ID).coord, model.getHexByID(hex2ID).coord)
}

/**
 * This function (re)creats ALL the edge data
 */
export function resetAllEdgeData() {
	const store = useModelStore()

	// Reset the edges
	store.mapData.edgeData.splice(0)

	// Neighbours have just been set
	for (let i = 0; i < store.mapData.neighbours.length; i++) {
		for (let j = 0; j < store.mapData.neighbours[i].length; j++) {
			if (store.mapData.neighbours[i][j] > i) {
				addNewEdge([i, store.mapData.neighbours[i][j]])
			}
		}
	}
}

export function updateEdgeData() {
	const store = useModelStore()

	for (let i = 0; i < store.mapData.neighbours.length; i++) {
		for (let j = 0; j < store.mapData.neighbours[i].length; j++) {
			if (store.mapData.neighbours[i][j] > i) {
				const hex1Id = i
				const hex2Id = store.mapData.neighbours[i][j]
				let hexData = model.getHexByID(hex1Id)
				let otherHexData = model.getHexByID(hex2Id)
				let joiningSide = hd.getJoiningSide(hexData.coord, otherHexData.coord)
				if (hexData.edgeLookup[joiningSide] === -1) {
					// Edge doesn't exist, so add it
					addNewEdge([hex1Id, hex2Id])
				}
			}
		}
	}
}

export function getEdgeIDsToBuildWallFromWaterHexID(hexID) {
	const store = useModelStore()
	let res = []
	const landNeighbours = store.mapData.neighbours[hexID].filter((n) => model.getHexByID(n).currentTerrain !== rf.TERR_SEA)
	for (const hexID2 of landNeighbours) {
		const edgeData = model.getEdgeDataFromHexID(hexID, hexID2)
		res.push(edgeData.edgeID)
	}
	return res
}

export function existingEntryPoints(hexId) {
	const store = useModelStore()
	const hex = model.getHexByID(hexId)
	let isEntryPoint = util.makeArrayOfSizeWithFill(hex.nodeBucketIds.length, false)
	for (const side of util.indexArray(6)) {
		const edgeId = hex.edgeLookup[side]
		if (edgeId !== -1) {
			const edge = store.mapData.edgeData[edgeId]
			if (edge.hasRoad.length === 1) {
				isEntryPoint[hex.sideNodeIds[side]] = edge.hasRoad[0]
			} else {
				let offset = hexId === edge.edgeHexIDs[0] ? 0 : 1
				for (const k of [0, 1].filter((k) => edge.hasRoad[k])) {
					// CITY: city-river edges attach per bank (25%/75% nodes); other city
					// edges at the centre outer gate
					if (hex.hexTerrainID === rf.CITY) {
						const node = edge.hasRoad.length === 2 ? cityBankNodeForEdgeSlot(hex, side, edge, k) : hex.sideNodeIds[side]
						isEntryPoint[node] = true
					} else isEntryPoint[hex.cornerNodeIds[side][(k + offset) % 2]] = true
				}
			}
		}
	}
	return isEntryPoint
}

export function existingPowerLineEntryPoints(hexId) {
	const store = useModelStore()
	const hex = model.getHexByID(hexId)
	let isEntryPoint = util.makeArrayOfSizeWithFill(hex.nodeBucketIds.length, false)
	for (const side of util.indexArray(6)) {
		const edgeId = hex.edgeLookup[side]
		if (edgeId !== -1) {
			const edge = store.mapData.edgeData[edgeId]
			if (edge.hasPowerLine.length === 1) {
				isEntryPoint[hex.sideNodeIds[side]] = edge.hasPowerLine[0]
			} else {
				let offset = hexId === edge.edgeHexIDs[0] ? 0 : 1
				for (const k of [0, 1].filter((k) => edge.hasPowerLine[k])) {
					// CITY: city-river edges attach per bank (25%/75% nodes); other city
					// edges at the centre outer gate
					if (hex.hexTerrainID === rf.CITY) {
						const node = edge.hasPowerLine.length === 2 ? cityBankNodeForEdgeSlot(hex, side, edge, k) : hex.sideNodeIds[side]
						isEntryPoint[node] = true
					} else isEntryPoint[hex.cornerNodeIds[side][(k + offset) % 2]] = true
				}
			}
		}
	}
	return isEntryPoint
}

export function addRedundantRoads(hexId) {
	addRedundantPaths(hexId, "edgeHasRoad")
}

export function addRedundantPowerLines(hexId) {
	addRedundantPaths(hexId, "edgeHasPowerLine")
}

function addRedundantPaths(hexId, edgeHasKey) {
	const hex = model.getHexByID(hexId)
	let nodeHasRoad = util.makeArrayOfSizeWithFill(hex.nodeBucketIds, false)
	for (let i = 0; i < hex.nodeEdges.length; i++) {
		if (hex[edgeHasKey][i]) {
			for (const node of hex.nodeEdges[i]) {
				nodeHasRoad[node] = true
			}
		}
	}
	for (let i = 0; i < hex.nodeEdges.length; i++) {
		const nodes = hex.nodeEdges[i]
		if (nodeHasRoad[nodes[0]] && nodeHasRoad[nodes[1]]) {
			hex[edgeHasKey][i] = true
		}
	}
}

export function updateHexInternalRoadsViaNode(hexId, hexGraph, initialEntryPoints, nodeId, edgeHasKey = "edgeHasRoad", includeBridges = true, anchorNodes = null) {
	const hex = model.getHexByID(hexId)
	let isEntryPoint = initialEntryPoints.slice()
	if (includeBridges) {
		for (const bridge of hex.builtBridges) {
			for (const node of bridge) {
				isEntryPoint[node] = true
			}
		}
	}
	isEntryPoint[nodeId] = false

	// Wet polders use sea vertex locations in the graph
	const startLocation = rf.TERR_ACTS_LIKE_WATER.includes(hex.currentTerrain)
		? loc.setSeaVertexLocation(hexId, nodeId)
		: loc.setLandVertexLocation(hexId, nodeId)
	const pathfind = graph.pathfind(hexGraph, startLocation, [rf.MOVE_INTERNAL], 1)
	let indices = util.indexArray(pathfind.locations.length)
	//indices.sort((a, b) => pathfind.distances[a] > pathfind.distances[b])
	indices.sort((a, b) => pathfind.distances[a] - pathfind.distances[b])

	let entryPointIndices = indices.filter((i) => loc.isNonRiverVertexLocation(pathfind.locations[i]) && isEntryPoint[pathfind.locations[i][2]])
	if (entryPointIndices.length === 0) {
		let anchorIndices = indices.filter((i) => loc.isNonRiverVertexLocation(pathfind.locations[i]) && (anchorNodes ? anchorNodes.includes(pathfind.locations[i][2]) : hex.nodeIsRoadAnchor[pathfind.locations[i][2]]))
		if (anchorIndices.length > 0) {
			let dest = anchorIndices[0]
			while (dest !== pathfind.previous[dest]) {
				let edgeId = pathfind.viaEdge[dest]
				hex[edgeHasKey][edgeId] = true
				dest = pathfind.previous[dest]
			}
		}
	} else {
		for (const index of entryPointIndices) {
			let dest = index
			while (dest !== pathfind.previous[dest]) {
				let edgeId = pathfind.viaEdge[dest]
				hex[edgeHasKey][edgeId] = true
				dest = pathfind.previous[dest]
			}
		}
	}
	addRedundantPaths(hexId, edgeHasKey)
}

export function updateHexInternalRoads(hexId, nodeIds) {
	const hex = model.getHexByID(hexId)
	const hexGraph = graph.createCompleteGraph([hex], [], -1)
	const isEntryPoint = existingEntryPoints(hexId)

	for (const nodeId of nodeIds) {
		if (nodeId < 0) continue // Skip invalid nodeIds (e.g. -1 from polder cornerNodeIds)
		// CITY: a moat bridge only carries road once a road reaches it from outside
		updateHexInternalRoadsViaNode(hexId, hexGraph, isEntryPoint, nodeId, "edgeHasRoad", hex.hexTerrainID !== rf.CITY)
	}
}

export function updateHexInternalPowerLines(hexId, nodeIds) {
	const hex = model.getHexByID(hexId)
	const hexGraph = graph.createCompleteGraph([hex], [], -1)
	const isEntryPoint = existingPowerLineEntryPoints(hexId)

	for (const nodeId of nodeIds) {
		if (nodeId < 0) continue
		updateHexInternalRoadsViaNode(hexId, hexGraph, isEntryPoint, nodeId, "edgeHasPowerLine")
	}
}

// Rebuild a hex's internal road/power/track paths from the edges that are still connected to it.
export function recomputeHexInternalPaths(hexId) {
	const hex = model.getHexByID(hexId)
	if (!hex) return
	const nodeCount = hex.nodeEdges.length
	hex.edgeHasRoad = util.makeArrayOfSizeWithFill(nodeCount, false)
	hex.edgeHasPowerLine = util.makeArrayOfSizeWithFill(nodeCount, false)
	hex.edgeHasTrainTrack = util.makeArrayOfSizeWithFill(nodeCount, false)

	const entryNodes = (entryPoints) => util.boolFilter(util.indexArray(entryPoints.length), entryPoints)
	updateHexInternalRoads(hexId, entryNodes(existingEntryPoints(hexId)))
	updateHexInternalPowerLines(hexId, entryNodes(existingPowerLineEntryPoints(hexId)))
	const trackNodes = entryNodes(existingTrainTrackEntryPoints(hexId))
	if (trackNodes.length > 0) updateHexInternalTrainTracks(hexId, trackNodes)
	refreshUseTrainsFlag()
}

export function existingTrainTrackEntryPoints(hexId) {
	const store = useModelStore()
	const hex = model.getHexByID(hexId)
	let isEntryPoint = util.makeArrayOfSizeWithFill(hex.nodeBucketIds.length, false)
	for (const side of util.indexArray(6)) {
		const edgeId = hex.edgeLookup[side]
		if (edgeId !== -1) {
			const edge = store.mapData.edgeData[edgeId]
			const lanes = edge.hasTrainTrack || []
			if (lanes.length === 1) {
				isEntryPoint[hex.sideNodeIds[side]] = lanes[0]
			} else {
				let offset = hexId === edge.edgeHexIDs[0] ? 0 : 1
				for (const k of [0, 1].filter((k) => lanes[k])) {
					if (hex.hexTerrainID === rf.CITY) {
						const node = lanes.length === 2 ? cityBankNodeForEdgeSlot(hex, side, edge, k) : hex.sideNodeIds[side]
						isEntryPoint[node] = true
					} else isEntryPoint[hex.cornerNodeIds[side][(k + offset) % 2]] = true
				}
			}
		}
	}
	return isEntryPoint
}

export function updateHexInternalTrainTracks(hexId, nodeIds) {
	const hex = model.getHexByID(hexId)
	if (!hex.edgeHasTrainTrack) hex.edgeHasTrainTrack = util.makeArrayOfSizeWithFill(hex.nodeEdges.length, false)

	// Sea/wet polders use the simplified water graph, which only has vertex moves.
	// Draw a direct line from each entry node to the tile centre instead.
	if (rf.TERR_ACTS_LIKE_WATER.includes(hex.currentTerrain)) {
		for (const nodeId of nodeIds) {
			if (nodeId < 0) continue
			const edgeIdx = hex.nodeEdges.findIndex((nodes) => (nodes[0] === 0 && nodes[1] === nodeId) || (nodes[1] === 0 && nodes[0] === nodeId))
			if (edgeIdx !== -1) hex.edgeHasTrainTrack[edgeIdx] = true
		}
		return
	}

	const hexGraph = graph.createCompleteGraph([hex], [], -1)
	const isEntryPoint = existingTrainTrackEntryPoints(hexId)
	// Land hexes without road anchors (none currently) fall back to the centre node
	const anchorNodes = (hex.nodeIsRoadAnchor || []).some(Boolean) ? null : [0]

	for (const nodeId of nodeIds) {
		if (nodeId < 0) continue
		// Tracks never use bridges: includeBridges = false
		updateHexInternalRoadsViaNode(hexId, hexGraph, isEntryPoint, nodeId, "edgeHasTrainTrack", false, anchorNodes)
	}
}

export function clickedHighlight(entry, event = null) {
	const store = useModelStore()
	store.clearMessages()
	// Art & The Atelier: block map clicks while choosing an atelier recipe
	if (store.context.action === rf.ACT_SELECT_ATELIER_RECIPE) return
	const hexID = entry[0]
	const bucketIds = entry[1]
	const clickedLocation = entry[2]
	// CHECK ADMIN MOVES FIRST
	if (store.context.action === rf.ACT_ADMIN_ADD_RES) {
		// This only provides hexID and bucketID.
		// So create a location from that
		let bucketID = bucketIds[0]
		// We need any vertex in this bucketID
		const resLoc = [rf.LOCATION_BUCKET, hexID, bucketID]

		model.addResourceToGame_core(store.adminCheatMoveData.selectedRes, resLoc, 9)
		// Add a hacky history entry to allow replay to work
		model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_RESOURCE, [store.adminCheatMoveData.selectedRes, [hexID, bucketID]]]])

		context.resetContextAndHighlights()
		highlight.updateAllHighlightsForTransporterMode()
		return
	} else if (store.context.action === rf.ACT_ADMIN_ADD_BLDG) {
		// This only provides hexID and bucketID.
		// So create a location from that
		let bucketID = bucketIds[0]
		// We need any vertex in this bucketID
		const bldgLoc = [rf.LOCATION_BUCKET, hexID, bucketID]

		addBuildingToMap_core(store.adminCheatMoveData.selectedBldg, bldgLoc, false, -1, 9)
		// Add a hacky history entry to allow replay to work
		model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_BUILDING, [store.adminCheatMoveData.selectedBldg, [hexID, bucketID]]]])

		context.resetContextAndHighlights()
		highlight.updateAllHighlightsForTransporterMode()
		return
	} else if (store.context.action === rf.ACT_ADMIN_ADD_TRANSPORTER) {
		// This only provides hexID and bucketID.
		// So create a location from that
		//const hex = model.getHexByID(hexID)
		//let location0 = rf.LOCATION_LAND_VERTEX
		//let bucketID = bucketIds[0]
		// We need any vertex in this bucketID
		//let resVertex = loc.getAnyVertexInHexIDbucketID(hexID, bucketID)
		//if (hex.baseTerrain === rf.TERR_SEA) location0 = rf.LOCATION_SEA_VERTEX
		//const transpLoc = [location0, hexID, resVertex]

		const bucketID = bucketIds[0]
		const transLoc = loc.setBucketLocation(hexID, bucketID)

		model.addTransporterToGame(store.adminCheatMoveData.selectedTransportPlayerIndex, store.adminCheatMoveData.selectedTransporter, transLoc, true)
		const compressedLoc = stack.compressLocation(transLoc)
		model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_TRANSPORTER, [store.adminCheatMoveData.selectedTransportPlayerIndex, store.adminCheatMoveData.selectedTransporter, [...compressedLoc]]]])

		if (![rf.ACT_REMOVE_EXCESS_TRANSPORTERS, rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY].includes(store.context.action)) {
			context.resetContextAndHighlights()
			highlight.updateAllHighlightsForTransporterMode()
		}
		return
	}

	if (store.gameflow.phase === rf.PHASE_CHOOSE_HOME_TILE) {
		model.setupStartTileForPlayerIndex(controller.currentPlayerIndex(), hexID, bucketIds[0])
		context.resetContextAndHighlights()
		store.context.action = rf.ACT_CONFIRM_END_TURN
	}

	if (rf.PHASE_MOVEMENTS.includes(store.gameflow.phase) || rf.PHASE_PRODUCTIONS.includes(store.gameflow.phase) || rf.PHASE_BUILDINGS.includes(store.gameflow.phase) || rf.PHASE_WONDERS.includes(store.gameflow.phase)) {
		if (store.context.action === rf.ACT_SELECT_WATER_FOR_NEW_TRANSPORTER) {
			// Save this now - it will get wiped if adding the transporter moves to removing excess
			const pendingTransporterTypeForLocationSelectionData = [...store.context.pendingTransporterTypeForLocationSelectionData]
			//const bucketID = bucketIds[0]
			const transBucketLoc = loc.getBucketLocationFromVertexLocation(clickedLocation)
			// Place the new transporter onto the water location
			const finalLocation = model.addTransporterToGame(controller.currentPlayerIndex(), pendingTransporterTypeForLocationSelectionData[0], transBucketLoc, false)
			// Add the stack entry with the location of the transporter
			const buildingID = pendingTransporterTypeForLocationSelectionData[1]
			const transporterID = pendingTransporterTypeForLocationSelectionData[2]
			const buildingLocation = pendingTransporterTypeForLocationSelectionData[3]
			const compressedBuildingLocation = stack.compressLocation([rf.LOCATION_BUCKET, ...buildingLocation])
			const compressedNewBoatLocation = stack.compressWaterLocation(finalLocation)
			// NB Clikcked location needs to be stored as that is where the water transport spwans
			const building = model.getBuildingByID(buildingID)
			const transporterObj = model.getTransporterByID(transporterID)
			let stackAction = [rf.STACK_MANUAL_PRODUCTION, stack.getBldgIDtoUse(building), stack.getTransIDtoUse(transporterObj), [...compressedBuildingLocation], [...compressedNewBoatLocation]]
			stack.addItemToStack({
				action: rf.STACK_MANUAL_PRODUCTION,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})
			building.remainingConversions--
			if (![rf.ACT_REMOVE_EXCESS_TRANSPORTERS, rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY].includes(store.context.action)) {
				context.resetContextAndHighlights()
				highlight.updateAllHighlightsForTransporterMode()
			}
			context.createUndoPoint()
			return
		}

		if (store.context.action === rf.ACT_TM_ANY_PHASE_DROP_RES_OR_TRANSPORT || store.context.action === rf.ACT_TM_ANY_PHASE_STRICT_DROP_RES_OR_TRANSPORT || store.context.action === rf.ACT_TM_CHOOSE_GOOSE_DEPOSIT_LOCATION) {
			// Drop the res or transport onto the section
			const strictDrop = store.context.action === rf.ACT_TM_ANY_PHASE_STRICT_DROP_RES_OR_TRANSPORT
			const strictDeposit = store.context.action === rf.ACT_TM_CHOOSE_GOOSE_DEPOSIT_LOCATION
			dropResOrTransporterOnLocation(clickedLocation, strictDrop, strictDeposit)
			return
		}
		if (store.context.action === rf.ACT_TM_TAKE_TRAIN) {
			// Ride the train to the clicked tile area. Read the CURRENT bucket off the
			// clicked vertex - the highlight entry only carries initial bucket ids.
			const toBucketLocation = loc.convertLocationToBucket(clickedLocation)
			const fare = model.getResByID(store.context.selectedTrainFareResID)
			train.takeTrain(store.context.selectedTransporterIDforTM, toBucketLocation[1], toBucketLocation[2], fare)
			context.createUndoPoint()
			return
		}
		if (store.context.action === rf.ACT_TM_SELECT_PICKUP_DROP_MOVE) {
			// Move the transporter
			loc.moveTransporterTo(clickedLocation, store.context.transporterMoveInfo[0], event)
			context.createUndoPoint()
			return
		}
	}

	// CHEAT ONLY - build road code
	if (store.context.action === rf.ACT_BUILD_ROAD /*|| rf.PHASE_BUILDINGS.includes(store.gameflow.phase)*/) {
		store.context.hexPiecesToHighlight.splice(0)
		// If it's the first piece, add it and highlight options
		if (store.context.newRoadInfo.length === 0) {
			store.context.newRoadInfo.push(entry)
			if (bucketIds.length > 1) {
				rf.doAdminAlrt("build road should only highlight single buckets, instead got: " + JSON.stringify(bucketIds))
			}
			context.setHexPiecesToHighlight(allLandVertexBucketsWithoutRoadsAdjacentTo(hexID, bucketIds))
		}
		// Otherwise, add the road into the edge data
		else {
			store.context.newRoadInfo.push(entry)
			// Find the joining side from the first to the 2nd hex
			const fromHexID = store.context.newRoadInfo[0][0]
			const firstFromBucketInList = store.context.newRoadInfo[0][1][0]
			const secondEntry = store.context.newRoadInfo[1]
			// ADMIN CHEAT ONLY - no transporter or resources needed
			const fromBucketLocation = [rf.LOCATION_BUCKET, fromHexID, firstFromBucketInList]
			const toBucketLocation = [rf.LOCATION_BUCKET, secondEntry[0], secondEntry[1][0]]
			addRoadToMap_core([fromHexID, firstFromBucketInList], [secondEntry[0], secondEntry[1][0]], -1, false)
			// Recreate this cheat road from history on replay and game load
			model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_ROAD, [stack.compressLocation(fromBucketLocation), stack.compressLocation(toBucketLocation)]]])
			context.resetContextAndHighlights()
			highlight.updateAllHighlightsForTransporterMode()
			return
		}
	}

	// CHEAT ONLY - build power line code
	if (store.context.action === rf.ACT_ADMIN_ADD_POWER_LINE) {
		store.context.hexPiecesToHighlight.splice(0)
		// If it's the first piece, add it and highlight options
		if (store.context.newRoadInfo.length === 0) {
			store.context.newRoadInfo.push(entry)
			context.setHexPiecesToHighlight(allVertexBucketsWithoutPowerLinesAdjacentTo(hexID, bucketIds))
		}
		// Otherwise, add the power line into the edge data
		else {
			store.context.newRoadInfo.push(entry)
			const fromHexID = store.context.newRoadInfo[0][0]
			const firstFromBucketInList = store.context.newRoadInfo[0][1][0]
			const secondEntry = store.context.newRoadInfo[1]
			// ADMIN CHEAT ONLY - build without needing a transporter or resources
			const fromBucketLocation = [rf.LOCATION_BUCKET, fromHexID, firstFromBucketInList]
			const toBucketLocation = [rf.LOCATION_BUCKET, secondEntry[0], secondEntry[1][0]]
			addPowerLineToMap_core([fromHexID, firstFromBucketInList], [secondEntry[0], secondEntry[1][0]], -1, false)
			// Recreate this cheat line from history on replay and game load
			model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_POWER_LINE, [stack.compressLocation(fromBucketLocation), stack.compressLocation(toBucketLocation)]]])
			context.resetContextAndHighlights()
			highlight.updateAllHighlightsForTransporterMode()
			return
		}
	}

	// During building phase, the only reason to click a segment is to build a road or power line
	if (rf.PHASE_BUILDINGS.includes(store.gameflow.phase)) {
		if (store.context.action === rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP) {
			if (store.context.newRoadInfo.length === 0) {
				// If it's the first piece, add it to the 'first road' data
				// NB I think you can only get here using "cheat raod"
				store.context.newRoadInfo.push(entry)
				context.clearAllHighlights()
				if (store.context.buildingPowerLine) context.setHexPiecesToHighlight(allVertexBucketsWithoutPowerLinesAdjacentTo(hexID, bucketIds))
				else context.setHexPiecesToHighlight(allLandVertexBucketsWithoutRoadsAdjacentTo(hexID, bucketIds))
			} else {
				const firstEntry = store.context.newRoadInfo[0]
				const fromHexID = firstEntry[0]
				const fromBuckets = firstEntry[1]
				const toHexID = entry[0]
				const firstToBucket = entry[1][0]
				// NB you are clicking directly on a bucket, so should only be 1
				// Bridges do not affect these highlights, so can never be more than 1 bucket
				let fromBucketToUse = fromBuckets[0]
				if (fromBuckets.length > 0) {
					const fromHex = model.getHexByID(fromHexID)
					const toHex = model.getHexByID(toHexID)
					const fromHexSide = hd.getJoiningSide(fromHex.coord, toHex.coord)
					const toHexSide = (fromHexSide + 3) % 6
					const edge = store.mapData.edgeData[fromHex.edgeLookup[fromHexSide]]
					for (const fromBucket of fromBuckets) {
						let connects = false
						if (fromHex.sideNodeIds[fromHexSide] !== -1) {
							const b1 = fromHex.bucketIdsInitial[fromHex.nodeBucketIds[fromHex.sideNodeIds[fromHexSide]]]
							const b2 = toHex.bucketIdsInitial[toHex.nodeBucketIds[toHex.sideNodeIds[toHexSide]]]
							if (b1 === fromBucket && b2 === firstToBucket) {
								connects = true
							}
						} else {
							const cornerSide = edge.edgeHexIDs[0] === fromHexID ? [0, 1] : [1, 0]
							const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
							for (const k of [0, 1]) {
								const b1 = fromHex.bucketIdsInitial[fromHex.nodeBucketIds[fromHex.cornerNodeIds[fromHexSide][cornerSide[k]]]]
								const b2 = toHex.bucketIdsInitial[toHex.nodeBucketIds[toHex.cornerNodeIds[toHexSide][otherCornerSide[k]]]]
								if (b1 === fromBucket && b2 === firstToBucket) {
									connects = true
									break
								}
							}
						}
						if (connects) {
							fromBucketToUse = fromBucket
							break
						}
					}
				}
				if (store.context.buildingPowerLine) {
					addPowerLineToMap([fromHexID, fromBucketToUse], [toHexID, firstToBucket], true)
				} else {
					addRoadToMap([fromHexID, fromBucketToUse], [toHexID, firstToBucket], true)
				}
				return
			}
		}
		if (store.context.action === rf.ACT_TM_CHOOSE_BUILDING_SEGMENT) {
			let bldgNum = store.context.selectedBuildingToBuild
			addBuildingToMap(bldgNum, clickedLocation, true)
			return
		}
	}
}

export function dropResOrTransporterOnLocation(dropLocationInput, strictDrop = false, strictDeposit = false) {
	const store = useModelStore()
	let transporterID = store.context.selectedTransporterIDforTM
	const compressedLoc = stack.compressLocation(dropLocationInput)

	if (store.context.resIDbeingMoved !== -1) {
		const bucketLocation = loc.convertLocationToBucket(dropLocationInput)
		const hexID = dropLocationInput[1]
		const dropBucket = loc.getBucketIDfromAnyHexIDandVertex(dropLocationInput[1], dropLocationInput[2])
		const dropLocation = [rf.LOCATION_BUCKET, hexID, dropBucket]
		if (!loc.isBucketLocation(dropLocation)) rf.doAdminAlrt("Non bucket dropping location")
		if (dropLocationInput.length !== 3) rf.doAdminAlrt("Location Length inconsistent")

		let stackAction = []
		if (strictDrop) {
			const resObj = model.getResByID(store.context.resIDbeingMoved)
			const transporterObj = model.getTransporterByID(transporterID)
			stackAction = [rf.STACK_STRICT_DROP_RES, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedLoc]]
			stack.addItemToStack({
				action: rf.STACK_STRICT_DROP_RES,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})
		} else if (strictDeposit) {
			const resObj = model.getResByID(store.context.resIDbeingMoved)
			const transporterObj = model.getTransporterByID(transporterID)
			stackAction = [rf.STACK_DROP_RES_FOLLOWING, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedLoc]]
			stack.addItemToStack({
				action: rf.STACK_DROP_RES_FOLLOWING,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})
		} else {
			// This is a strict ferry action.
			const resObj = model.getResByID(store.context.resIDbeingMoved)
			const resLocation = resObj.location

			// However, for shortcuts, the SELECTRD transp could be a donkey.
			// So if the transporter is not a water one, then find a valid water transp id and use that
			let transporterIDtoUse = transporterID
			const transporterObjOriginal = model.getTransporterByID(transporterIDtoUse)
			// Check your ORIGINAL transporter can get to the bucket the res is in
			const validLocations = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(transporterObjOriginal.location, false)
			if (!util.includesArray(validLocations, resLocation)) {
				// Find the eligible water transporters
				const playerIndex = transporterObjOriginal.ownerIndex
				const waterTransporters = model.getTransportersByPlayerIndexAndHexID(playerIndex, hexID).filter((t) => rf.WATER_TRANSPORTERS.includes(t.type) && loc.isRiverVertexLocation(t.location) && loc.isSpecificHexLocation(t.location, hexID))
				// We want any of these that has DIRECT access to the res (in case it's a brackets river double ferry)
				for (const waterTrans of waterTransporters) {
					// find buckets accessible to the river transp
					const validLocations2 = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(waterTrans.location, false)
					if (util.includesArray(validLocations2, resLocation)) {
						transporterIDtoUse = waterTrans.id
						break
					}
				}
			}
			const transporterObjToUse = model.getTransporterByID(transporterIDtoUse)
			stackAction = [rf.STACK_STRICT_FERRY_RES, stack.getTransIDtoUse(transporterObjToUse), [stack.getResIDtoUse(resObj)], [...compressedLoc]] // was location[2]
			stack.addItemToStack({
				action: rf.STACK_STRICT_FERRY_RES,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
				// Additional info: from bucket
			})
		}

		dropResOnLocation_core(store.context.resIDbeingMoved, bucketLocation)
	} else if (store.context.transporterIDbeingMoved !== -1) {
		// create the stack
		const mainTransObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
		const carriedTransObj = model.getTransporterByID(store.context.transporterIDbeingDropped)
		let stackAction = [rf.STACK_DROP_TRANSPORTER, stack.getTransIDtoUse(mainTransObj), stack.getTransIDtoUse(carriedTransObj), [...compressedLoc]]
		stack.addItemToStack({
			action: rf.STACK_DROP_TRANSPORTER,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})

		dropTransporterOnLocation_core(store.context.transporterIDbeingDropped, dropLocationInput)
		// Art & The Atelier: unloading a caravan onto another player's home tile is an arrival
		triggerExhibitionOnDrop(carriedTransObj)
	}

	const wasPlaneInFlight = store.context.planeInFlight
	context.resetContextAndHighlights()
	store.context.selectedTransporterIDforTM = transporterID
	// Keep a plane in flight while it still has goods to airdrop
	if (wasPlaneInFlight && model.getTransporterByID(transporterID).type === rf.PLANE) {
		store.context.planeInFlight = true
		store.context.selectedPlaneMode = rf.MOVE_FLY
	}
	store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function dropResOnLocation_core(resID, dropLocation) {
	const res = model.getResByID(resID)
	if (loc.isBucketLocation(dropLocation)) res.location = [...dropLocation]
	else if (loc.isLandVertexLocation(dropLocation)) {
		const bucketID = loc.getBucketIDfromAnyHexIDandVertex(dropLocation[1], dropLocation[2])
		res.location = [rf.LOCATION_BUCKET, dropLocation[1], bucketID]
	} else if (loc.isSeaVertexLocation(dropLocation) && (hasOilRigOnHexID(dropLocation[1]) || model.getHexByID(dropLocation[1]).currentTerrain === rf.TERR_POLDER_WET)) {
		const bucketID = loc.getBucketIDfromAnyHexIDandVertex(dropLocation[1], dropLocation[2])
		res.location = [rf.LOCATION_BUCKET, dropLocation[1], bucketID]
	} else rf.doAdminAlrt("Non land dropping location map-DROLC")
}

export function dropTransporterOnLocation_core(transporterID, dropLocation) {
	const transporter = model.getTransporterByID(transporterID)
	transporter.location = dropLocation
}

// Art & The Atelier: a carried exhibition caravan unloaded onto another player's home
// tile has arrived. It stages its exhibition (a no-show: while carried it holds no artwork)
// and vanishes, so art cannot be loaded onto it afterwards.
function triggerExhibitionOnDrop(transporterObj) {
	const outcome = atelier.checkExhibitionOnMove(transporterObj)
	if (outcome) view.showExhibitionPopup(outcome)
}

// Planes & Aeroports: visual position while in flight - centred on the top-middle
// edge of the hex, so the plane straddles the boundary with the next tile.
export function getPlaneInFlightPosition(transporterObj, location = transporterObj.location) {
	const store = useModelStore()
	const hex = model.getHexByID(location[1])
	if (!hex || !hex.vertices || hex.vertices.length === 0) return null
	const stats = rf.getTransporterStats(transporterObj.type)
	const imgWidth = stats.width * store.RATIO
	const imgHeight = stats.height * store.RATIO
	// Use the tile's outer top point/edge, not the inner map nodes (which sit lower in the hex)
	let topY = Math.min(...store.VERTICES_POINTY_EXT.map((v) => v[1]))
	if (store.hexStyle === rf.FLAT) {
		const angle = Math.PI / 6
		const rotated = store.VERTICES_POINTY_EXT.map(([x, y]) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)])
		topY = Math.min(...rotated.map((v) => v[1]))
	}
	topY *= store.RATIO
	return [hex.rawXY[0] - imgWidth / 2, hex.rawXY[1] + topY - imgHeight / 2]
}

// Where can `carriedObj` be dropped while its carrier sits at its current location?
// Returns bucket locations in the same shape the drop UI uses (see highlightLocations).
// Planes may never be put in a river: when the carrier is in/on a river (or docked),
// only the land buckets of the adjacent shores are offered, so the player picks a shore.
// If the hex is fully bridged the shores share one bucket and there is no choice to make.
export function getValidDropLocationsForCarriedTransporter(carrierObj, carriedObj) {
	const carrierLocation = carrierObj.location
	const reachable = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(carrierLocation, false)
	let validDropLocations = []
	if (carriedObj.type === rf.PLANE) {
		// Land carrier -> land bucket, sea carrier -> sea bucket, river/docked carrier -> shore land buckets.
		// Buckets that are bridged together are one choice, so dedupe by current bucket ID: a fully
		// bridged river hex offers a single option and the plane is dropped without a prompt.
		const seenBuckets = new Set()
		for (const resLoc of reachable) {
			if (!loc.isBucketLocation(resLoc)) continue
			const currentBucketID = model.getHexByID(resLoc[1]).bucketIdsCurrent[resLoc[2]]
			const key = `${resLoc[1]}:${currentBucketID}`
			if (seenBuckets.has(key)) continue
			seenBuckets.add(key)
			validDropLocations.push(resLoc)
		}
	} else if (rf.LAND_TRANSPORTERS.includes(carriedObj.type) || carriedObj.type === rf.EXHIBITION_TRANSPORTER) {
		// If you are at sea, you cannot drop it
		if (model.getHexByID(carrierLocation[1]).currentTerrain === rf.TERR_SEA) return []
		validDropLocations = reachable.filter((resLoc) => loc.isBucketLocation(resLoc))
	} else {
		// WATER transporters can be dropped on SEA, RIVER, or DOCKED locations
		const isSeaHex = model.getHexByID(carrierLocation[1]).currentTerrain === rf.TERR_SEA
		validDropLocations = reachable.filter((resLoc) => (isSeaHex && loc.isBucketLocation(resLoc)) || loc.isRiverVertexLocation(resLoc) || loc.isDockedLocation(resLoc))
		// Now convert any river vertex to river ID, and remove docked offsets
		for (let i = 0; i < validDropLocations.length; i++) {
			if (loc.isRiverVertexLocation(validDropLocations[i])) {
				const hexID = validDropLocations[i][1]
				const riverID = loc.getRiverIDfromAnyHexIDandRiverVertex(hexID, validDropLocations[i][2])
				validDropLocations[i] = loc.setRiverBucketLocation(hexID, riverID)
			} else if (loc.isDockedLocation(validDropLocations[i])) {
				validDropLocations[i][4] = rf.DOCKED_OFFSET_NONE
			}
		}
	}
	return util.makeUniqueSubarrays(validDropLocations)
}

export function addRoadToMap([fromHexID, fromBucketId], [toHexID, toBucketId], deductResources) {
	const store = useModelStore()

	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		let errorFlag = model.removeResourcesFromGameUsingTransporter(store.context.selectedTransporterIDforTM, [rf.RES_STONE], true)
		if (errorFlag === 1) {
			// Alrt is ok as this should never happen - if not enough res then it shouldn't allow highlight
			rf.doAdminAlrt("You don't have enough resources to build a road")
			return
		}
	}

	// Add the road
	addRoadToMap_core([fromHexID, fromBucketId], [toHexID, toBucketId], store.context.selectedTransporterIDforTM, deductResources)

	// Add to the stack
	const compressedFromLocation = stack.compressLocation([rf.LOCATION_BUCKET, fromHexID, fromBucketId])
	const compressedToLocation = stack.compressLocation([rf.LOCATION_BUCKET, toHexID, toBucketId])
	const transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	let stackAction = [rf.STACK_BUILD_ROAD, stack.getTransIDtoUse(transporterObj), [...compressedFromLocation], [...compressedToLocation]]
	if (store.context.action !== rf.ACT_BUILD_ROAD)
		stack.addItemToStack({
			action: rf.STACK_BUILD_ROAD,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})

	// Reset the context
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function addRoadToMap_core([fromHexID, fromBucketId], [toHexID, toBucketId], transporterID, deductResources) {
	const store = useModelStore()

	if (deductResources) {
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE], false)
		if (errorFlag === 1) {
			rf.doAdminAlrt("ERROR: No resources for building road - but this should already have been checked or proven")
			return
		}
	}

	// Find the joining side from the first to the 2nd hex
	const fromHex = model.getHexByID(fromHexID)
	const toHex = model.getHexByID(toHexID)
	const fromHexSide = hd.getJoiningSide(fromHex.coord, toHex.coord)
	const toHexSide = (fromHexSide + 3) % 6
	const edgeData = store.mapData.edgeData[fromHex.edgeLookup[fromHexSide]]
	const flipped = edgeData.edgeHexIDs[1] === fromHexID
	const hexIds = flipped ? [toHexID, fromHexID] : [fromHexID, toHexID]
	const hexSides = flipped ? [toHexSide, fromHexSide] : [fromHexSide, toHexSide]
	const bucketIds = flipped ? [toBucketId, fromBucketId] : [fromBucketId, toBucketId]
	const hexes = hexIds.map(model.getHexByID)

	let entryNodes = [-1, -1]

	// If there is only 1 road option, then build the road
	if (edgeData.hasRoad.length === 1) {
		edgeData.hasRoad = [true]
		entryNodes = [0, 1].map((j) => hexes[j].sideNodeIds[hexSides[j]])
	}
	// Otherwise we need to find which side of the river the road should be
	else {
		const firstHexCorner = hexes[0].cornerNodeIds[hexSides[0]][0]
		const secondHexCorner = hexes[1].cornerNodeIds[hexSides[1]][1]
		const oppositeCorner = hexes[0].nodeBucketIds[firstHexCorner] !== bucketIds[0] || hexes[1].nodeBucketIds[secondHexCorner] !== bucketIds[1]
		const actual = oppositeCorner ? 1 : 0
		edgeData.hasRoad[actual] = true
		entryNodes = [0, 1].map((k) => hexes[k].cornerNodeIds[hexSides[k]][(actual + k) % 2])
		// CITY: on city-river edges the city road attaches at the bank node matching
		// the chosen bank (not the centre outer gate)
		for (const k of [0, 1]) {
			if (hexes[k].hexTerrainID === rf.CITY) entryNodes[k] = cityBankNodeForEdgeSlot(hexes[k], hexSides[k], edgeData, actual)
		}
	}
	for (const k of [0, 1]) {
		updateHexInternalRoads(hexIds[k], [entryNodes[k]])
	}
}

export function removeRoadFromMap_core(edgeID, lane) {
	return removeEdgeLaneFromMap(edgeID, lane, "hasRoad")
}

export function removePowerLineFromMap_core(edgeID, lane) {
	return removeEdgeLaneFromMap(edgeID, lane, "hasPowerLine")
}

function removeEdgeLaneFromMap(edgeID, lane, key) {
	const store = useModelStore()
	const edge = store.mapData.edgeData[edgeID]
	if (!edge || !edge[key] || !edge[key][lane]) return false
	edge[key][lane] = false
	for (const hexID of edge.edgeHexIDs) if (hexID >= 0) recomputeHexInternalPaths(hexID)
	return true
}

export function addPowerLineToMap([fromHexID, fromBucketId], [toHexID, toBucketId], deductResources) {
	const store = useModelStore()

	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		let errorFlag = model.removeResourcesFromGameUsingTransporter(store.context.selectedTransporterIDforTM, [rf.RES_IRON], true)
		if (errorFlag === 1) {
			rf.doAdminAlrt("You don't have enough resources to build a power line")
			return
		}
	}

	// Add the power line
	addPowerLineToMap_core([fromHexID, fromBucketId], [toHexID, toBucketId], store.context.selectedTransporterIDforTM, deductResources)

	// Add to the stack
	const compressedFromLocation = stack.compressLocation([rf.LOCATION_BUCKET, fromHexID, fromBucketId])
	const compressedToLocation = stack.compressLocation([rf.LOCATION_BUCKET, toHexID, toBucketId])
	const transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	let stackAction = [rf.STACK_BUILD_POWER_LINE, stack.getTransIDtoUse(transporterObj), [...compressedFromLocation], [...compressedToLocation]]
	stack.addItemToStack({
		action: rf.STACK_BUILD_POWER_LINE,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})

	// Reset the context
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function addPowerLineToMap_core([fromHexID, fromBucketId], [toHexID, toBucketId], transporterID, deductResources) {
	const store = useModelStore()

	if (deductResources) {
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_IRON], false)
		if (errorFlag === 1) {
			rf.doAdminAlrt("ERROR: No resources for building power line - but this should already have been checked or proven")
			return
		}
	}

	// Find the joining side from the first to the 2nd hex
	const fromHex = model.getHexByID(fromHexID)
	const toHex = model.getHexByID(toHexID)
	const fromHexSide = hd.getJoiningSide(fromHex.coord, toHex.coord)
	const toHexSide = (fromHexSide + 3) % 6
	const edgeData = store.mapData.edgeData[fromHex.edgeLookup[fromHexSide]]
	const flipped = edgeData.edgeHexIDs[1] === fromHexID
	const hexIds = flipped ? [toHexID, fromHexID] : [fromHexID, toHexID]
	const hexSides = flipped ? [toHexSide, fromHexSide] : [fromHexSide, toHexSide]
	const bucketIds = flipped ? [toBucketId, fromBucketId] : [fromBucketId, toBucketId]
	const hexes = hexIds.map(model.getHexByID)

	let entryNodes = [-1, -1]

	// If there is only 1 power line option, then build the power line
	if (edgeData.hasPowerLine.length === 1) {
		edgeData.hasPowerLine = [true]
		entryNodes = [0, 1].map((j) => hexes[j].sideNodeIds[hexSides[j]])
	}
	// Otherwise we need to find which side of the river the power line should be
	else {
		const firstHexCorner = hexes[0].cornerNodeIds[hexSides[0]][0]
		const secondHexCorner = hexes[1].cornerNodeIds[hexSides[1]][1]
		const oppositeCorner = hexes[0].nodeBucketIds[firstHexCorner] !== bucketIds[0] || hexes[1].nodeBucketIds[secondHexCorner] !== bucketIds[1]
		const actual = oppositeCorner ? 1 : 0
		edgeData.hasPowerLine[actual] = true
		entryNodes = [0, 1].map((k) => hexes[k].cornerNodeIds[hexSides[k]][(actual + k) % 2])
		// CITY: on city-river edges the city power line attaches at the bank node
		// matching the chosen bank (not the centre outer gate)
		for (const k of [0, 1]) {
			if (hexes[k].hexTerrainID === rf.CITY) entryNodes[k] = cityBankNodeForEdgeSlot(hexes[k], hexSides[k], edgeData, actual)
		}
	}
	for (const k of [0, 1]) {
		updateHexInternalPowerLines(hexIds[k], [entryNodes[k]])
	}
}

// ============================================================================
// TRAIN TRACKS (map editor only - gameplay is not implemented yet)
// ============================================================================

export function refreshUseTrainsFlag() {
	const store = useModelStore()
	store.gameOptions.useTrains = store.mapData.edgeData.some((edge) => (edge.hasTrainTrack || []).some(Boolean))
}

// Map editor: build one track edge between the two clicked tile areas.
// A river edge carries one track lane per bank (like roads); a track never
// switches banks, so it never crosses the river. Sea <-> land is allowed.
export function addTrainTrackToMap_core([fromHexID, fromBucketId], [toHexID, toBucketId]) {
	const store = useModelStore()
	const fromHex = model.getHexByID(fromHexID)
	const toHex = model.getHexByID(toHexID)
	// City moats are never crossed: a track has no bridge option
	if (fromHex.hexTerrainID === rf.CITY || toHex.hexTerrainID === rf.CITY) return false
	const fromHexSide = hd.getJoiningSide(fromHex.coord, toHex.coord)
	const toHexSide = (fromHexSide + 3) % 6
	const edgeData = store.mapData.edgeData[fromHex.edgeLookup[fromHexSide]]
	if (!edgeData) return false
	if (!edgeData.hasTrainTrack || edgeData.hasTrainTrack.length !== edgeData.hasRoad.length) edgeData.hasTrainTrack = util.makeArrayOfSizeWithFill(edgeData.hasRoad.length, false)

	// One lane: the only option. Otherwise the clicked buckets pick the bank. Both
	// are checked, because a sea tile is a single bucket and cannot tell the banks apart.
	let lane = 0
	if (edgeData.hasTrainTrack.length > 1) {
		const laneCount = edgeData.hasTrainTrack.length
		const inClickedBucket = (hex, node, bucketId) => node >= 0 && hex.bucketIdsInitial[hex.nodeBucketIds[node]] === bucketId
		lane = util
			.indexArray(laneCount)
			.find((k) => inClickedBucket(fromHex, getTrainTrackEntryNode(fromHex, fromHexSide, k, laneCount, edgeData), fromBucketId) && inClickedBucket(toHex, getTrainTrackEntryNode(toHex, toHexSide, k, laneCount, edgeData), toBucketId))
		if (lane === undefined) return false
	}
	if (edgeData.hasTrainTrack[lane]) return true

	edgeData.hasTrainTrack[lane] = true
	const laneCount = edgeData.hasTrainTrack.length
	updateHexInternalTrainTracks(fromHexID, [getTrainTrackEntryNode(fromHex, fromHexSide, lane, laneCount, edgeData)])
	updateHexInternalTrainTracks(toHexID, [getTrainTrackEntryNode(toHex, toHexSide, lane, laneCount, edgeData)])
	refreshUseTrainsFlag()
	return true
}

export function removeTrainTrackFromMap_core(edgeID, lane) {
	return removeEdgeLaneFromMap(edgeID, lane, "hasTrainTrack")
}

// Which tile areas can the chain continue to from this tile area?
export function allVertexBucketsWithoutTrainTracksAdjacentTo(hexID, bucketIds) {
	const store = useModelStore()
	const hex = model.getHexByID(hexID)
	function inBucket(nodeId) {
		return nodeId >= 0 && bucketIds.includes(hex.bucketIdsInitial[hex.nodeBucketIds[nodeId]])
	}
	let res = []
	for (const side of util.indexArray(6).filter((side) => hex.hexLookup[side] !== -1)) {
		const edge = store.mapData.edgeData[hex.edgeLookup[side]]
		const otherHexId = hex.hexLookup[side]
		const otherHex = model.getHexByID(otherHexId)
		const otherSide = (side + 3) % 6
		if (!rf.TERR_ANY.includes(hex.currentTerrain) || !rf.TERR_ANY.includes(otherHex.currentTerrain)) continue
		// Tracks never cross city moats, and have no bridge option
		if (hex.hexTerrainID === rf.CITY || otherHex.hexTerrainID === rf.CITY) continue
		if (!edge.hasTrainTrack || edge.hasTrainTrack.length !== edge.hasRoad.length) edge.hasTrainTrack = util.makeArrayOfSizeWithFill(edge.hasRoad.length, false)
		const laneCount = edge.hasTrainTrack.length
		// Same edge, same bank: a track on one side of a river carries on to the
		// same bank on the neighbour, so it never crosses the river.
		if (laneCount === 1) {
			if (edge.hasTrainTrack[0]) continue
			if (hex.sideNodeIds[side] === -1 || otherHex.sideNodeIds[otherSide] === -1) continue
			if (!inBucket(hex.sideNodeIds[side])) continue
			res.push([otherHexId, [otherHex.bucketIdsInitial[otherHex.nodeBucketIds[otherHex.sideNodeIds[otherSide]]]]])
		} else {
			const cornerSide = edge.edgeHexIDs[0] === hexID ? [0, 1] : [1, 0]
			const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
			for (const k of [0, 1].filter((k) => !edge.hasTrainTrack[k] && inBucket(hex.cornerNodeIds[side][cornerSide[k]]))) {
				const otherNodeId = otherHex.cornerNodeIds[otherSide][otherCornerSide[k]]
				if (otherNodeId === undefined || otherNodeId < 0) continue
				res.push([otherHexId, [otherHex.bucketIdsInitial[otherHex.nodeBucketIds[otherNodeId]]]])
			}
		}
	}
	return res
}

// Map storage format: [[x1, y1, x2, y2, lane], ...], one entry per active lane.
// Coordinates (not hex IDs) keep tracks attached to the same tiles when hexes
// are removed or reordered in the editor.
export function compressTrainTracksForMap() {
	const store = useModelStore()
	const res = []
	for (const edge of store.mapData.edgeData) {
		const lanes = edge.hasTrainTrack || []
		for (let lane = 0; lane < lanes.length; lane++) {
			if (!lanes[lane]) continue
			const hex1 = model.getHexByID(edge.edgeHexIDs[0])
			const hex2 = model.getHexByID(edge.edgeHexIDs[1])
			res.push([hex1.coord[0], hex1.coord[1], hex2.coord[0], hex2.coord[1], lane])
		}
	}
	return res
}

// Entry node for one track lane on one of the edge's hexes (same node roads use).
function getTrainTrackEntryNode(hex, side, lane, laneCount, edge) {
	if (laneCount === 1) return hex.sideNodeIds[side]
	const offset = hex.hexID === edge.edgeHexIDs[0] ? 0 : 1
	if (hex.hexTerrainID === rf.CITY) return cityBankNodeForEdgeSlot(hex, side, edge, lane)
	return hex.cornerNodeIds[side][(lane + offset) % 2]
}

export function applyTrainTracksFromMap(tnData) {
	const store = useModelStore()
	if (!tnData) return
	const entryNodesByHex = {}
	for (const [x1, y1, x2, y2, lane] of tnData) {
		const hex1 = store.mapData.hexData.find((h) => h.coord[0] === x1 && h.coord[1] === y1)
		const hex2 = store.mapData.hexData.find((h) => h.coord[0] === x2 && h.coord[1] === y2)
		if (!hex1 || !hex2) continue
		const edge = store.mapData.edgeData.find((e) => e.edgeHexIDs.includes(hex1.hexID) && e.edgeHexIDs.includes(hex2.hexID))
		if (!edge || lane >= edge.hasRoad.length) continue
		if (!edge.hasTrainTrack || edge.hasTrainTrack.length !== edge.hasRoad.length) edge.hasTrainTrack = util.makeArrayOfSizeWithFill(edge.hasRoad.length, false)
		edge.hasTrainTrack[lane] = true

		const laneCount = edge.hasRoad.length
		for (const hex of [hex1, hex2]) {
			const side = hex.hexID === edge.edgeHexIDs[0] ? edge.joiningSides[0] : edge.joiningSides[1]
			const node = getTrainTrackEntryNode(hex, side, lane, laneCount, edge)
			if (node < 0) continue
			if (!entryNodesByHex[hex.hexID]) entryNodesByHex[hex.hexID] = []
			entryNodesByHex[hex.hexID].push(node)
		}
	}
	for (const [hexID, nodes] of Object.entries(entryNodesByHex)) {
		updateHexInternalTrainTracks(Number(hexID), nodes)
	}
	refreshUseTrainsFlag()
}

export function clickedBridgeOption(entry) {
	const store = useModelStore()
	const hexID = entry[0]
	// CITY: the Road & Bridge pseudo-building - build the moat bridge and the road together
	if (store.context.action === rf.ACT_BUILD_ROAD_BRIDGE_SELECT) {
		addRoadBridgeToMap(hexID, entry[1])
		return
	}
	// CITY: Double Bridge - build both cities' moat bridges together
	if (store.context.action === rf.ACT_BUILD_DOUBLE_BRIDGE_SELECT) {
		addDoubleBridgeToMap(hexID, entry[1])
		return
	}
	// CITY: Double Bridge & Road - both moat bridges, then the road between the cities
	if (store.context.action === rf.ACT_BUILD_DOUBLE_BRIDGE_ROAD_SELECT) {
		addDoubleBridgeRoadToMap(hexID, entry[1])
		return
	}
	// Add a bridge
	if (store.context.action === rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP) {
		addBridgeToMap(hexID, entry[1], true)
		highlight.updateAllHighlightsForTransporterMode()
	} else {
		// CHEAT: no transporter or resources. Record it as a custom scenario item
		// so the bridge survives save, import and replay.
		addCheatBridge(hexID, entry[1])
		store.context.eligibleBridgesToBuild.splice(0)
	}
}

function addCheatBridge(hexID, bridgeArr) {
	addBridgeToMap_core(hexID, -1, bridgeArr, false)
	model.addHistory(rf.HIST_ADD_CUSTOM_SCENARIO_ELEMENTS, -1, 0, [[rf.CUSTOM_ADD_BRIDGE, hexID, [...bridgeArr]]])
	context.createUndoPoint()
}

// CITY: the two moat-bank nodes on the given side (25% and 75% along the side),
// aligned with the two banks of a river on the neighbouring hex. Derived from the
// inner gate id (1-6) so it stays correct after rotation.
export function cityBankNodesForSide(cityHex, side) {
	const gi = cityHex.cornerNodeIds[side][0] - 1 // unrotated side index of this side
	return [rf.CITY_BANK_NODE_BASE + 2 * gi, rf.CITY_BANK_NODE_BASE + 2 * gi + 1]
}

// CITY: which side of a city a bridge (centre or bank) belongs to
export function citySideOfBridge(cityHex, bridgeArr) {
	for (const side of util.indexArray(6)) {
		const innerGate = cityHex.cornerNodeIds[side][0]
		if (util.arraysEqual(cityHex.cornerNodeIds[side], bridgeArr)) return side
		for (const bankNode of cityBankNodesForSide(cityHex, side)) {
			if (util.arraysEqual(bridgeArr, [innerGate, bankNode])) return side
		}
	}
	return -1
}

// CITY: every bridge currently buildable on this city (1 stone each): the centre
// bridge on plain sides, one per river bank on sides joined to a river. Never on
// sides facing sea/void or another city (city-city needs Double Bridge), never the
// centre bridge on a river side.
export function getCityBridgeOptions(cityHexID) {
	const cityHex = model.getHexByID(cityHexID)
	if (cityHex.hexTerrainID !== rf.CITY) return []
	const res = []
	for (const side of util.indexArray(6)) {
		const neighbourID = cityHex.hexLookup[side]
		if (neighbourID === -1) continue
		const neighbour = model.getHexByID(neighbourID)
		if (neighbour.hexTerrainID === rf.TERR_VOID || neighbour.currentTerrain === rf.TERR_SEA) continue
		// CITY: city-city edges require both moat bridges together (Double Bridge), no half bridges.
		if (neighbour.hexTerrainID === rf.CITY) continue
		const innerGate = cityHex.cornerNodeIds[side][0]
		// CITY: an adjacent city is a single land edge (centre bridge on each city),
		// not a river split into banks - don't treat the neighbour's moat as a river.
		if (neighbour.hexTerrainID !== rf.CITY && neighbour.sideRiverVertexIds[(side + 3) % 6] >= 0) {
			for (const bankNode of cityBankNodesForSide(cityHex, side)) {
				const bridgeArr = [innerGate, bankNode]
				if (!util.includesArray(cityHex.builtBridges, bridgeArr)) res.push({ cityHexID, side, bridgeArr, isBankBridge: true })
			}
		} else {
			const bridgeArr = [...cityHex.cornerNodeIds[side]]
			if (bridgeArr[0] === -1) continue
			if (!util.includesArray(cityHex.builtBridges, bridgeArr)) res.push({ cityHexID, side, bridgeArr, isBankBridge: false })
		}
	}
	return res
}

// CITY: list of unbuilt city-moat bridges reachable from the given (neighbouring) hex.
// reachableBucketIds (optional) = the builder's reachable initial buckets; on river
// sides only the bank bridge aligned with the builder's bank is offered.
export function getEligibleCityNeighbourBridges(neighbourHexID, reachableBucketIds = null) {
	const store = useModelStore()
	const neighbourHex = model.getHexByID(neighbourHexID)
	// CITY: no bridge or road is built from sea into a city
	if (neighbourHex.currentTerrain === rf.TERR_SEA) return []
	// CITY: city-city crossings use Double Bridge / Double Bridge & Road, never Road & Bridge
	if (neighbourHex.hexTerrainID === rf.CITY) return []
	let res = []
	for (const side of util.indexArray(6)) {
		const cityHexID = neighbourHex.hexLookup[side]
		if (cityHexID === -1) continue
		const cityHex = model.getHexByID(cityHexID)
		if (cityHex.hexTerrainID !== rf.CITY) continue
		const citySide = (side + 3) % 6
		// Don't offer if this edge already has a road
		const edge = store.mapData.edgeData[neighbourHex.edgeLookup[side]]
		if (edge && (edge.hasRoad.length === 1 ? edge.hasRoad[0] : edge.hasRoad.some((r) => r))) continue
		// River side flowing into the moat: one bank bridge per river bank, aligned
		// with the bank the builder stands on (25% node pairs with river corner[1],
		// 75% node with corner[0]). An adjacent city is a plain land edge, not a river.
		if (neighbourHex.hexTerrainID !== rf.CITY && neighbourHex.sideRiverVertexIds[side] >= 0) {
			const bankNodes = cityBankNodesForSide(cityHex, citySide)
			for (const [bankIdx, bankNode] of bankNodes.entries()) {
				const bridgeArr = [cityHex.cornerNodeIds[citySide][0], bankNode]
				if (util.includesArray(cityHex.builtBridges, bridgeArr)) continue
				const corner = neighbourHex.cornerNodeIds[side][(bankIdx + 1) % 2]
				if (corner === -1) continue
				if (reachableBucketIds && !reachableBucketIds.includes(neighbourHex.bucketIdsInitial[neighbourHex.nodeBucketIds[corner]])) continue
				res.push({ neighborHexID: neighbourHexID, cityHexID, side, citySide, bridgeArr, bankIdx })
			}
			continue
		}
		// The road of a bridge+road enters at the neighbour's side node; river exit
		// sides have none (-1), so no bridge+road can be built from there
		if (neighbourHex.sideNodeIds[side] === -1) continue
		const bridgeArr = [...cityHex.cornerNodeIds[citySide]]
		if (util.includesArray(cityHex.builtBridges, bridgeArr)) continue
		res.push({ neighborHexID: neighbourHexID, cityHexID, side, citySide, bridgeArr, bankIdx: -1 })
	}
	return res
}

// CITY: list of unbuilt moat bridges on a city itself, for building a bridge+road
// FROM the city out to a neighbouring hex (mirror of getEligibleCityNeighbourBridges).
// River-neighbour sides return one option per bank (bankIdx 0/1); other sides one
// option with bankIdx -1. Sea neighbours are never offered. City-city edges use
// Double Bridge & Road instead, never Road & Bridge.
export function getEligibleCityExitBridges(cityHexID) {
	const store = useModelStore()
	const cityHex = model.getHexByID(cityHexID)
	if (cityHex.hexTerrainID !== rf.CITY) return []
	let res = []
	const cityBridgeOptions = getCityBridgeOptions(cityHexID)
	for (const citySide of util.indexArray(6)) {
		const neighbourHexID = cityHex.hexLookup[citySide]
		if (neighbourHexID === -1) continue
		const neighbourHex = model.getHexByID(neighbourHexID)
		if (neighbourHex.hexTerrainID === rf.TERR_VOID || neighbourHex.currentTerrain === rf.TERR_SEA) continue
		if (neighbourHex.hexTerrainID === rf.CITY) continue
		const edge = store.mapData.edgeData[cityHex.edgeLookup[citySide]]
		const neighbourSide = (citySide + 3) % 6
		for (const bridgeOption of cityBridgeOptions.filter((o) => o.side === citySide)) {
			if (bridgeOption.isBankBridge) {
				const bankIdx = bridgeOption.bridgeArr[1] === cityBankNodesForSide(cityHex, citySide)[0] ? 0 : 1
				const cityIdx = edge.edgeHexIDs[0] === cityHexID ? 0 : 1
				// this bank's road slot
				if (edge.hasRoad[(bankIdx + cityIdx) % 2]) continue
				// the bank node aligns with the river corner one index over
				const corner = neighbourHex.cornerNodeIds[neighbourSide][(bankIdx + 1) % 2]
				if (corner === -1) continue
				const toBucket = neighbourHex.bucketIdsInitial[neighbourHex.nodeBucketIds[corner]]
				res.push({ cityHexID, citySide, bridgeArr: [...bridgeOption.bridgeArr], bankIdx, toHexID: neighbourHexID, toBucketId: toBucket })
			} else {
				// Don't offer if this edge already has a road
				if (edge.hasRoad.length === 1 ? edge.hasRoad[0] : edge.hasRoad.some((r) => r)) continue
				const node = neighbourHex.sideNodeIds[neighbourSide]
				if (node === -1) continue
				const toBucket = neighbourHex.bucketIdsInitial[neighbourHex.nodeBucketIds[node]]
				res.push({ cityHexID, citySide, bridgeArr: [...bridgeOption.bridgeArr], bankIdx: -1, toHexID: neighbourHexID, toBucketId: toBucket })
			}
		}
	}
	return res
}

// CITY: city-city edges where both centre moat bridges are still unbuilt, for
// the combined Double Bridge action (both bridges together, 2 stone).
export function getEligibleCityDoubleBridges(cityHexID) {
	const store = useModelStore()
	const cityHex = model.getHexByID(cityHexID)
	if (cityHex.hexTerrainID !== rf.CITY) return []
	let res = []
	for (const citySide of util.indexArray(6)) {
		const neighbourHexID = cityHex.hexLookup[citySide]
		if (neighbourHexID === -1) continue
		const neighbourHex = model.getHexByID(neighbourHexID)
		if (neighbourHex.hexTerrainID !== rf.CITY) continue
		const edge = store.mapData.edgeData[cityHex.edgeLookup[citySide]]
		if (edge && (edge.hasRoad.length === 1 ? edge.hasRoad[0] : edge.hasRoad.some((r) => r))) continue
		const neighbourSide = (citySide + 3) % 6
		const bridgeArr = [...cityHex.cornerNodeIds[citySide]]
		const otherBridgeArr = [...neighbourHex.cornerNodeIds[neighbourSide]]
		if (bridgeArr[0] === -1 || otherBridgeArr[0] === -1) continue
		if (util.includesArray(cityHex.builtBridges, bridgeArr) || util.includesArray(neighbourHex.builtBridges, otherBridgeArr)) continue
		res.push({ cityHexID, citySide, bridgeArr, otherCityHexID: neighbourHexID, otherCitySide: neighbourSide, otherBridgeArr })
	}
	return res
}

// CITY: unbuilt moat bridges of adjacent city hexes, buildable (bridge only, 1 stone)
// from hexID. On river sides only the bank bridge aligned with the builder's bank
// is offered; on plain sides any touch on the facing side suffices. City-city
// edges are not offered here: Double Bridge builds both bridges together.
export function getCityBridgesBuildableFrom(hexID, bucketIds) {
	const hex = model.getHexByID(hexID)
	// CITY: no bridge or road is built from sea into a city
	if (hex.currentTerrain === rf.TERR_SEA) return []
	// CITY: no single half bridge between two cities
	if (hex.hexTerrainID === rf.CITY) return []
	let res = []
	for (const side of util.indexArray(6)) {
		const cityHexID = hex.hexLookup[side]
		if (cityHexID === -1) continue
		const cityHex = model.getHexByID(cityHexID)
		if (cityHex.hexTerrainID !== rf.CITY) continue
		const citySide = (side + 3) % 6
		// A river side flowing into the moat: align the bank bridge with the builder's
		// bank. An adjacent city is a plain land edge (centre bridge), not a river.
		if (hex.sideRiverVertexIds[side] >= 0) {
			const bankNodes = cityBankNodesForSide(cityHex, citySide)
			for (const [bankIdx, bankNode] of bankNodes.entries()) {
				const bridgeArr = [cityHex.cornerNodeIds[citySide][0], bankNode]
				if (util.includesArray(cityHex.builtBridges, bridgeArr)) continue
				const corner = hex.cornerNodeIds[side][(bankIdx + 1) % 2]
				if (corner === -1) continue
				if (!bucketIds.includes(hex.bucketIdsInitial[hex.nodeBucketIds[corner]])) continue
				res.push([cityHexID, [...bridgeArr]])
			}
			continue
		}
		const bridgeArr = cityHex.cornerNodeIds[citySide]
		if (!bridgeArr || bridgeArr[0] === -1) continue
		if (util.includesArray(cityHex.builtBridges, bridgeArr)) continue
		const sideNodes = [hex.sideNodeIds[side], ...hex.cornerNodeIds[side]]
		const touches = sideNodes.some((n) => n >= 0 && bucketIds.includes(hex.bucketIdsInitial[hex.nodeBucketIds[n]]))
		if (!touches) continue
		res.push([cityHexID, [...bridgeArr]])
	}
	return res
}

// CITY: a moat bridge may not be built on a side facing sea or void - there is
// nothing to bridge to
export function cityBridgeSideIsBuildable(cityHex, bridgeArr) {
	const citySide = citySideOfBridge(cityHex, bridgeArr)
	if (citySide === -1) return false
	const neighbourID = cityHex.hexLookup[citySide]
	if (neighbourID === -1) return false
	const neighbour = model.getHexByID(neighbourID)
	return neighbour.hexTerrainID !== rf.TERR_VOID && neighbour.currentTerrain !== rf.TERR_SEA
}

// CITY: the bank node (25%/75% along the side) that road/power-line slot k of the
// given city-river edge attaches to. Slot k's bank depends on the edge's hex order.
export function cityBankNodeForEdgeSlot(cityHex, citySide, edge, k) {
	const cityIdx = edge.edgeHexIDs[0] === cityHex.hexID ? 0 : 1
	const bankNodes = cityBankNodesForSide(cityHex, citySide)
	return bankNodes[(k + cityIdx) % 2]
}

// CITY: a wall on a city's edge may only be built on a side that already has a moat
// bridge across to it (the wall stands on a built-up gate, not on the water). Per the
// rules a bridge alone is a usable crossing, so the road is not required. A river side
// has only bank bridges (see getCityBridgeOptions), never a centre one. A city-sea
// edge can never have a bridge, so no wall can be built from the city towards the sea.
export function cityEdgeHasBridge(cityHexID, edge) {
	const cityHex = model.getHexByID(cityHexID)
	const sideIdx = edge.edgeHexIDs[0] === cityHexID ? 0 : 1
	const citySide = edge.joiningSides[sideIdx]
	const neighbourID = cityHex.hexLookup[citySide]
	if (neighbourID === -1) return false
	const neighbour = model.getHexByID(neighbourID)
	if (neighbour.hexTerrainID === rf.TERR_VOID || neighbour.currentTerrain === rf.TERR_SEA) return false
	const innerGate = cityHex.cornerNodeIds[citySide][0]
	const bankBridged = cityBankNodesForSide(cityHex, citySide).some((node) => util.includesArray(cityHex.builtBridges, [innerGate, node]))
	return bankBridged || util.includesArray(cityHex.builtBridges, cityHex.cornerNodeIds[citySide])
}

// CITY: on a city-city edge each city has its own centre moat bridge meeting at
// the tile edge; returns the matching bridge on the neighbouring city, or null.
export function getOtherCityBridge(cityHexID, bridgeArr) {
	const cityHex = model.getHexByID(cityHexID)
	if (cityHex.hexTerrainID !== rf.CITY) return null
	const citySide = citySideOfBridge(cityHex, bridgeArr)
	if (citySide === -1) return null
	if (!util.arraysEqual(cityHex.cornerNodeIds[citySide], bridgeArr)) return null
	const neighbourID = cityHex.hexLookup[citySide]
	if (neighbourID === -1) return null
	const neighbour = model.getHexByID(neighbourID)
	if (neighbour.hexTerrainID !== rf.CITY) return null
	const otherBridgeArr = neighbour.cornerNodeIds[(citySide + 3) % 6]
	if (!otherBridgeArr || otherBridgeArr[0] === -1) return null
	return { cityHexID: neighbourID, bridgeArr: [...otherBridgeArr] }
}

// CITY: build a bridge across a city moat plus the road into the city, for 2 stone.
// A bank bridge (25%/75%) roads to the aligned bank of a neighbouring river; the
// centre bridge roads to the neighbouring side node. On a city-city edge the other
// city's bridge must already be built (see getEligibleCityExitBridges).
export function addRoadBridgeToMap(cityHexID, bridgeArr) {
	const store = useModelStore()
	const transporterID = store.context.selectedTransporterIDforTM
	const transporterObj = model.getTransporterByID(transporterID)
	const cityHex = model.getHexByID(cityHexID)
	const citySide = citySideOfBridge(cityHex, bridgeArr)
	if (citySide === -1) {
		rf.doAdminAlrt("addRoadBridgeToMap: bridge not found on city")
		return
	}
	if (util.includesArray(cityHex.builtBridges, bridgeArr)) return
	const neighbourHexID = cityHex.hexLookup[citySide]
	if (neighbourHexID === -1) {
		rf.doAdminAlrt("addRoadBridgeToMap: no neighbouring tile to build the road onto")
		return
	}
	const neighbourHex = model.getHexByID(neighbourHexID)
	if (neighbourHex.hexTerrainID === rf.CITY) {
		rf.doAdminAlrt("addRoadBridgeToMap: city-city crossings use Double Bridge & Road")
		return
	}
	// The transporter must be on the neighbouring tile or on the city itself
	if (![neighbourHexID, cityHexID].includes(transporterObj.location[1])) return
	// Need 2 stone (1 for the bridge, 1 for the road)
	let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE, rf.RES_STONE], true)
	if (errorFlag !== 0) return
	model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE, rf.RES_STONE], false)

	let fromLocation
	let toLocation
	if (transporterObj.location[1] === cityHexID) {
		const bankNodes = cityBankNodesForSide(cityHex, citySide)
		const bankIdx = bridgeArr[1] === bankNodes[0] ? 0 : bridgeArr[1] === bankNodes[1] ? 1 : -1
		if (bankIdx >= 0) {
			// Bank bridge: the road runs to the aligned bank of the neighbouring river
			// (25% node pairs with river corner[1], 75% node with corner[0])
			const riverCornerIdx = (bankIdx + 1) % 2
			const corner = neighbourHex.cornerNodeIds[(citySide + 3) % 6][riverCornerIdx]
			if (corner === -1) {
				rf.doAdminAlrt("addRoadBridgeToMap: no river bank node on the neighbouring side")
				return
			}
			const toBucket = neighbourHex.bucketIdsInitial[neighbourHex.nodeBucketIds[corner]]
			fromLocation = [rf.LOCATION_BUCKET, cityHexID, 0]
			toLocation = [rf.LOCATION_BUCKET, neighbourHexID, toBucket]
		} else {
			// Centre bridge: the road runs from the city (bucket 0) out to the
			// neighbouring hex's side bucket
			const neighbourSide = (citySide + 3) % 6
			const neighbourNode = neighbourHex.sideNodeIds[neighbourSide]
			if (neighbourNode === -1) {
				rf.doAdminAlrt("addRoadBridgeToMap: neighbouring side has no road node")
				return
			}
			const toBucket = neighbourHex.bucketIdsInitial[neighbourHex.nodeBucketIds[neighbourNode]]
			fromLocation = [rf.LOCATION_BUCKET, cityHexID, 0]
			toLocation = [rf.LOCATION_BUCKET, neighbourHexID, toBucket]
		}
	} else {
		const fromBucket = loc.getBucketIDfromAnyHexIDandVertex(neighbourHexID, transporterObj.location[2])
		fromLocation = [rf.LOCATION_BUCKET, neighbourHexID, fromBucket]
		toLocation = [rf.LOCATION_BUCKET, cityHexID, 0]
	}

	// Build the bridge (no resource deduction - already done)
	addBridgeToMap_core(cityHexID, transporterID, bridgeArr, false)
	// Build the road (no resource deduction - already done)
	addRoadToMap_core([fromLocation[1], fromLocation[2]], [toLocation[1], toLocation[2]], transporterID, false)

	// Add to the stack
	const compressedFromLocation = stack.compressLocation(fromLocation)
	const compressedToLocation = stack.compressLocation(toLocation)
	let stackAction = [rf.STACK_BUILD_ROAD_BRIDGE, stack.getTransIDtoUse(transporterObj), cityHexID, [...bridgeArr], [...compressedFromLocation], [...compressedToLocation]]
	stack.addItemToStack({
		action: rf.STACK_BUILD_ROAD_BRIDGE,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})

	// Reset the context
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

// CITY: build both cities' centre moat bridges together on a city-city edge
// (2 stone, no road). The road itself can then be built as usual (1 stone).
export function addDoubleBridgeToMap(cityHexID, bridgeArr) {
	if (!buildDoubleBridge(cityHexID, bridgeArr, 2)) return
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

// CITY: Double Bridge & Road - both centre moat bridges plus the road between the
// two cities, for 3 stone. Recorded as the usual bridge and road stack actions.
export function addDoubleBridgeRoadToMap(cityHexID, bridgeArr) {
	const store = useModelStore()
	const transporterHexID = model.getTransporterByID(store.context.selectedTransporterIDforTM).location[1]
	const otherCityBridge = getOtherCityBridge(cityHexID, bridgeArr)
	if (!buildDoubleBridge(cityHexID, bridgeArr, 3)) return
	// A city's land is a single bucket (0); the road runs from the transporter's city
	const otherHexID = transporterHexID === cityHexID ? otherCityBridge.cityHexID : cityHexID
	addRoadToMap([transporterHexID, 0], [otherHexID, 0], true)
}

// Builds both centre bridges of a city-city edge (2 stone) once stoneNeeded stone is
// reachable, and records them. Returns false, changing nothing, if it can't.
// stoneNeeded only gates the check; 2 stone are deducted here and the caller deducts the rest.
function buildDoubleBridge(cityHexID, bridgeArr, stoneNeeded) {
	const store = useModelStore()
	const transporterID = store.context.selectedTransporterIDforTM
	const transporterObj = model.getTransporterByID(transporterID)
	const cityHex = model.getHexByID(cityHexID)
	const otherCityBridge = getOtherCityBridge(cityHexID, bridgeArr)
	if (!otherCityBridge) {
		rf.doAdminAlrt("addDoubleBridgeToMap: not a city-city centre bridge")
		return false
	}
	const otherCityHex = model.getHexByID(otherCityBridge.cityHexID)
	if (![cityHexID, otherCityBridge.cityHexID].includes(transporterObj.location[1])) return false
	if (util.includesArray(cityHex.builtBridges, bridgeArr) || util.includesArray(otherCityHex.builtBridges, otherCityBridge.bridgeArr)) return false
	let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, Array(stoneNeeded).fill(rf.RES_STONE), true)
	if (errorFlag !== 0) return false
	// Deduct 2 stone (one bridge for each city)
	model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE, rf.RES_STONE], false)

	const bridges = [
		[cityHexID, bridgeArr],
		[otherCityBridge.cityHexID, otherCityBridge.bridgeArr],
	]
	for (const [hexID, arr] of bridges) addBridgeToMap_core(hexID, transporterID, arr, false)
	// Record one STACK_BUILD_BRIDGE per bridge so existing replay/verify handles each
	const transUID = stack.getTransIDtoUse(transporterObj)
	for (const [hexID, arr] of bridges) {
		const hex = model.getHexByID(hexID)
		const bridgeIdx = hex.bridges.findIndex((b) => util.arraysEqual(b, arr))
		let stackAction = bridgeIdx <= 0 ? [rf.STACK_BUILD_BRIDGE, transUID, hexID] : [rf.STACK_BUILD_BRIDGE, transUID, hexID, bridgeIdx]
		stack.addItemToStack({
			action: rf.STACK_BUILD_BRIDGE,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
	}
	return true
}

export function clickedBombOption(buildingID) {
	const store = useModelStore()
	const transporterID = store.context.selectedTransporterIDforTM
	const transporterObj = model.getTransporterByID(transporterID)
	const buildingObj = model.getBuildingByID(buildingID)
	if (!buildingObj || buildingObj.strengthened) return
	const hexID = buildingObj.location[1]
	const bucketID = buildingObj.location[2]
	// Target must be on the transporter's hex
	if (transporterObj.location[1] !== hexID) return
	// The bomb must be accessible, not necessarily carried
	let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_BOMB], true)
	if (errorFlag !== 0) return
	model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_BOMB], false)
	// A bomb destroys the targeted building; in a city it destroys both
	// unstrengthened buildings. Strengthened buildings survive.
	model.removeBombedBuildings(buildingObj.id)
	// Add to stack (the building identifier keeps city targets unambiguous on replay)
	let stackAction = [rf.STACK_BOMB_BUILDING, stack.getTransIDtoUse(transporterObj), buildingObj.type, hexID, bucketID, stack.getBldgIDtoUse(buildingObj)]
	stack.addItemToStack({
		action: rf.STACK_BOMB_BUILDING,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})
	store.context.eligibleBuildingsToBomb.splice(0)
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function clickedStrengthenOption(buildingID) {
	const store = useModelStore()
	const transporterID = store.context.selectedTransporterIDforTM
	const transporterObj = model.getTransporterByID(transporterID)
	const buildingObj = model.getBuildingByID(buildingID)
	if (!buildingObj || buildingObj.strengthened) return
	// Deduct the stone
	let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE], true)
	if (errorFlag !== 0) return
	// Remove the stone for real
	model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE], false)
	// Strengthen the building
	buildingObj.strengthened = true
	// Add to stack
	let stackAction = [rf.STACK_STRENGTHEN_BUILDING, stack.getTransIDtoUse(transporterObj), buildingObj.type, buildingObj.location[1], buildingObj.location[2]]
	stack.addItemToStack({
		action: rf.STACK_STRENGTHEN_BUILDING,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})
	store.context.eligibleBuildingsToStrengthen.splice(0)
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

// Adds a bridge to the hex, and recalculates the nodeBucketIdsCurrent according to all bridges
export function addBridgeToMap(hexID, bridgeArr, deductResources) {
	const store = useModelStore()
	const cityHex = model.getHexByID(hexID)
	if (cityHex && cityHex.hexTerrainID === rf.CITY && getOtherCityBridge(hexID, bridgeArr)) {
		rf.doAdminAlrt("City-city bridges must be built together with Double Bridge")
		return
	}
	addBridgeToMap_core(hexID, store.context.selectedTransporterIDforTM, bridgeArr, deductResources)

	// Add to the stack
	const hex = model.getHexByID(hexID)
	const transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	if (hex.bridges.length === 1 || util.arraysEqual(bridgeArr, hex.bridges[0])) {
		let stackAction = [rf.STACK_BUILD_BRIDGE, stack.getTransIDtoUse(transporterObj), hexID]
		stack.addItemToStack({
			action: rf.STACK_BUILD_BRIDGE,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
	} else {
		let bridgeIdx = hex.bridges.findIndex((b) => util.arraysEqual(b, bridgeArr))
		let stackAction = [rf.STACK_BUILD_BRIDGE, stack.getTransIDtoUse(transporterObj), hexID, bridgeIdx]
		stack.addItemToStack({
			action: rf.STACK_BUILD_BRIDGE,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
	}

	context.createUndoPoint()
}

export function addBridgeToMap_core(hexID, transporterID, bridgeArr, deductResources) {
	const store = useModelStore()
	const hex = model.getHexByID(hexID)
	// CITY: games from before Dec 2026 hold a bank bridge on a city-city side (the
	// neighbouring moat counted as a river). That side's bridge is now the centre one.
	if (hex.hexTerrainID === rf.CITY) {
		const side = citySideOfBridge(hex, bridgeArr)
		const isBankBridge = side !== -1 && !util.arraysEqual(hex.cornerNodeIds[side], bridgeArr)
		if (isBankBridge && hex.hexLookup[side] !== -1 && model.getHexByID(hex.hexLookup[side]).hexTerrainID === rf.CITY) {
			bridgeArr = [...hex.cornerNodeIds[side]]
			// Old games could hold both bank bridges on that side: keep one centre bridge
			if (util.includesArray(hex.builtBridges, bridgeArr)) return
		}
	}
	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, [rf.RES_STONE], false)
		if (errorFlag === 1) {
			// Alrt is ok as this should never happen - if not enough res then it shouldn't allow highlight
			rf.doAdminAlrt("You don't have enough resources to build a bridge")
			return
		}
	}

	hex.nodeEdges.push(bridgeArr)
	hex.edgeHasRoad.push(false)
	hex.edgeHasPowerLine.push(false)
	hex.edgeHasTrainTrack.push(false)
	hex.builtBridges.push(bridgeArr)
	let a = hex.bucketIdsCurrent[hex.nodeBucketIds[bridgeArr[0]]]
	let b = hex.bucketIdsCurrent[hex.nodeBucketIds[bridgeArr[1]]]

	const minVal = Math.min(a, b)
	const maxVal = Math.max(a, b)

	// Set ALL max val to min vals, to cope with multi-bridge hexes
	hex.bucketIdsCurrent = hex.bucketIdsCurrent.map((id) => (id === maxVal ? minVal : id))

	// Now update the resources
	const allResInBucket = model.getAllInGameResources().filter((r) => loc.isSpecificHexLocation(r.location, hexID) && loc.isBucketLocation(r.location) && r.location[2] === maxVal)
	allResInBucket.forEach((r) => {
		r.location[2] = minVal
	})

	// And update any buildings
	const allBldgsInBucket = model.getAllInGameBuildings().filter((b) => loc.isSpecificHexLocation(b.location, hexID) && loc.isBucketLocation(b.location) && b.location[2] === maxVal)
	allBldgsInBucket.forEach((b) => {
		b.location[2] = minVal
	})

	// And update any home markers
	const allHomeMarkersInBucket = store.ALL_HOME_MARKERS.filter((hm) => loc.isSpecificHexLocation(hm.location, hexID) && loc.isBucketLocation(hm.location) && hm.location[2] === maxVal)
	allHomeMarkersInBucket.forEach((hm) => {
		hm.location[2] = minVal
	})

	const isEntryPoint = existingEntryPoints(hexID)
	updateHexInternalRoads(hexID, util.boolFilter(util.indexArray(isEntryPoint.length), isEntryPoint))
	// Re-draw internal power line segments too - bridges are power line entry points
	const isPowerLineEntryPoint = existingPowerLineEntryPoints(hexID)
	updateHexInternalPowerLines(hexID, util.boolFilter(util.indexArray(isPowerLineEntryPoint.length), isPowerLineEntryPoint))
}

export function removeBridgeFromMap_core(hexID, bridgeArr) {
	const hex = model.getHexByID(hexID)
	if (!hex) return false
	const builtIndex = hex.builtBridges.findIndex((bridge) => util.arraysEqual(bridge, bridgeArr))
	if (builtIndex === -1) return false
	hex.builtBridges.splice(builtIndex, 1)

	// Bridge edges are appended to nodeEdges when built; remove the last matching one.
	for (let i = hex.nodeEdges.length - 1; i >= 0; i--) {
		if (!util.arraysEqual(hex.nodeEdges[i], bridgeArr)) continue
		hex.nodeEdges.splice(i, 1)
		break
	}

	// Rebuild the remaining bucket merges from the initial buckets.
	hex.bucketIdsCurrent = [...hex.bucketIdsInitial]
	for (const bridge of hex.builtBridges) {
		const a = hex.bucketIdsCurrent[hex.nodeBucketIds[bridge[0]]]
		const b = hex.bucketIdsCurrent[hex.nodeBucketIds[bridge[1]]]
		const minVal = Math.min(a, b)
		const maxVal = Math.max(a, b)
		if (minVal === maxVal) continue
		hex.bucketIdsCurrent = hex.bucketIdsCurrent.map((id) => (id === maxVal ? minVal : id))
	}
	recomputeHexInternalPaths(hexID)
	return true
}

export function checkAddingBuildingToMap(bldgNum) {
	const store = useModelStore()
	// Find the transporter
	let transporterID = store.context.selectedTransporterIDforTM
	if (transporterID < 0) {
		rf.doAdminAlrt("No transporter selected")
		return
	}
	let transporterObj = model.getTransporterByID(transporterID)
	const transporterLocation = transporterObj.location
	if (transporterLocation[0] === rf.LOCATION_TRANSPORTER) {
		return
	}
	const reachable = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(transporterLocation, true, "cabtm")
	let vertexBuckets = model.getVertexBucketsFromLocations(reachable)
	if (vertexBuckets.length === 1) {
		addBuildingToMap(bldgNum, reachable[0], true)
		highlight.updateAllHighlightsForTransporterMode()
		return
	} else {
		context.clearAllHighlights()
		store.context.action = rf.ACT_TM_CHOOSE_BUILDING_SEGMENT
		store.context.selectedBuildingToBuild = bldgNum
		context.setHexPiecesToHighlight(vertexBuckets.map(model.withInitialBuckets))
	}
}

export function reshaftMine(deductResources) {
	const store = useModelStore()
	// Find the transporter
	let transporterID = store.context.selectedTransporterIDforTM
	if (transporterID < 0) {
		rf.doAdminAlrt("No transporter selected")
		return
	}
	let transporterObj = model.getTransporterByID(transporterID)
	const transporterLocation = transporterObj.location
	if (transporterLocation[0] === rf.LOCATION_TRANSPORTER) {
		return
	}

	// Find the mine
	const hexID = transporterLocation[1]
	const buildingsOnTile = model.getAllInGameBuildings().filter((b) => loc.isSpecificHexLocation(b.location, hexID))
	const mineObj = buildingsOnTile.find((b) => b.type === rf.BLDG_MINE)
	if (!mineObj) {
		rf.doAdminAlrt("Mine not founf M.RS")
		return
	}

	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		let requiredResources = [rf.RES_FUEL, rf.RES_IRON]
		let errorFlag = model.removeResourcesFromGameUsingTransporter(store.context.selectedTransporterIDforTM, requiredResources, true)
		if (errorFlag === 1) {
			rf.doAdminAlrt("You don't have enough resources to build that building")
			return
		}
		// Removed in _core
	}

	reshaftMine_core(store.context.selectedTransporterIDforTM, mineObj.id, store.context.mineSelectionType, deductResources)

	// Add it to the stack
	let compressedLocation = stack.compressLocation(mineObj.location)
	let stackAction = [rf.STACK_RESHAFT_MINE, stack.getTransIDtoUse(transporterObj), stack.getBldgIDtoUse(mineObj), [...compressedLocation]]
	if (store.context.mineSelectionType !== 0) stackAction.push(store.context.mineSelectionType)
	stack.addItemToStack({
		action: rf.STACK_RESHAFT_MINE,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})

	// Reset the context
	context.resetContextAndHighlights()
	store.context.selectedTransporterIDforTM = transporterID
	// You can only build a bldg if you're in build phase and TM. So set the action directly
	store.context.action = rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function reshaftMine_core(transporterID, buildingID, mineSelectionType, deductResources) {
	if (deductResources) {
		let requiredResources = [rf.RES_FUEL, rf.RES_IRON]
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, requiredResources, false)
		if (errorFlag === 1) {
			rf.doAdminAlrt("ERROR: No resources for building mine reshaft - but this should already have been checked or proven")
			return
		}
	}

	const mineObj = model.getBuildingByID(buildingID)

	let newContent = [3, 3]
	if (mineSelectionType === rf.MINE_IRON) {
		// Iron spec
		newContent = [0, 4]
	} else if (mineSelectionType === rf.MINE_GOLD) {
		// Gold spec
		newContent = [4, 0]
	} else if (mineSelectionType === rf.MINE_BIG) {
		// big spec
		newContent = [5, 5]
	}

	mineObj.remainingMineContent[0] += newContent[0]
	mineObj.remainingMineContent[1] += newContent[1]
}

export function addBuildingToMap(buildingType, newLocation, deductResources) {
	const store = useModelStore()

	let bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)

	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		let requiredResources = JSON.parse(JSON.stringify(bldgStats.cost))
		let errorFlag = model.removeResourcesFromGameUsingTransporter(store.context.selectedTransporterIDforTM, requiredResources, true)
		if (errorFlag === 1) {
			rf.doAdminAlrt("You don't have enough resources to build that building")
			return
		}
		// Actual deduction done in _core
	}

	// So there are enough resources, so add the building
	addBuildingToMap_core(buildingType, newLocation, deductResources, store.context.selectedTransporterIDforTM, store.context.mineSelectionType, controller.currentPlayerIndex())

	// Add to the stack - can assume it's a land location UNLESS oil rig
	const compressedBldgLocation = stack.compressLocation(newLocation)
	const transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	let stackAction = [rf.STACK_BUILD_BUILDING, stack.getTransIDtoUse(transporterObj), buildingType, [...compressedBldgLocation]]
	if (buildingType === rf.BLDG_MINE) stackAction = [rf.STACK_BUILD_BUILDING, stack.getTransIDtoUse(transporterObj), buildingType, [...compressedBldgLocation], store.context.mineSelectionType]
	stack.addItemToStack({
		action: rf.STACK_BUILD_BUILDING,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})

	// Reset the context
	let transporterID = store.context.selectedTransporterIDforTM
	context.resetContextAndHighlights()
	store.context.selectedTransporterIDforTM = transporterID
	// You can only build a bldg if you're in build phase and TM. So set the action directly
	store.context.action = rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function addBuildingToMap_core(buildingType, inputLocation, deductResources, transporterID, mineSelectionType, playerIndex, turnForUniqueID) {
	const store = useModelStore()
	if (!turnForUniqueID) turnForUniqueID = store.gameflow.turn
	let bldgStats = rf.BUILDING_STATS.find((b) => b.building === buildingType)

	if (deductResources) {
		let requiredResources = JSON.parse(JSON.stringify(bldgStats.cost))
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, requiredResources, false)
		if (errorFlag === 1) {
			rf.doAdminAlrt("ERROR: No resources for building main building - but this should already have been checked or proven")
			return 9
		}
	}
	let newLocation = loc.convertLocationToBucket(inputLocation)

	let nextID = store.ALL_BUILDINGS.length

	let nextUniqueID = 0
	let finalUniqueIDString = ""
	let isUnique = false

	// Loop until we find an ID string that doesn't exist yet
	while (!isUnique) {
		finalUniqueIDString = `${String(playerIndex)}${String(buildingType).padStart(2, "0")}${String(turnForUniqueID).padStart(2, "0")}${String(newLocation[1]).padStart(3, "0")}${String(nextUniqueID).padStart(2, "0")}`

		// Check if any building already has this uniqueID
		const collision = store.ALL_BUILDINGS.some((b) => b.uniqueID === finalUniqueIDString)

		if (!collision) {
			isUnique = true
		} else {
			nextUniqueID++
		}
	}

	if (buildingType === rf.BLDG_MINE) {
		let remainingMineContent = [3, 3]
		if (mineSelectionType === rf.MINE_IRON) {
			// Iron spec
			remainingMineContent = [0, 4]
		} else if (mineSelectionType === rf.MINE_GOLD) {
			// Gold spec
			remainingMineContent = [4, 0]
		} else if (mineSelectionType === rf.MINE_BIG) {
			// big spec
			remainingMineContent = [5, 5]
		}
		store.ALL_BUILDINGS.push({
			id: nextID,
			type: buildingType,
			gfx: "bldg_" + String(buildingType),
			location: [...newLocation],
			remainingConversions: bldgStats.maxConversions,
			rawXY: [0, 0],
			remainingMineContent: [...remainingMineContent],
			uniqueID: finalUniqueIDString,
			strengthened: false,
		})
	} else
		store.ALL_BUILDINGS.push({
			id: nextID,
			type: buildingType,
			gfx: "bldg_" + String(buildingType),
			location: [...newLocation],
			remainingConversions: bldgStats.maxConversions,
			rawXY: [0, 0],
			uniqueID: finalUniqueIDString,
			strengthened: false,
		})
}

export function hasOilRigOnHexID(hexID) {
	return model.getAllInGameBuildings().some((b) => b.type === rf.BLDG_OILRIG && b.location[1] === hexID)
}

export function clickedWallOption(entry) {
	const store = useModelStore()
	if (store.context.action === rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP) {
		// Check if it's a build or a demolish - done in addWallToMap_core function
		addWallToMap(entry[0], entry[1], controller.currentPlayerIndex(), true)
		highlight.updateAllHighlightsForTransporterMode()
	}
	// if you don't have a transporter selected, assume it's a "cheat" wall build
	else addWallToMap(entry[0], entry[1], controller.currentPlayerIndex(), false)
}

export function addWallToMap(hex1ID, hex2ID, playerIndex, deductResources) {
	const store = useModelStore()
	const wallActionArr = addWallToMap_core(store.context.selectedTransporterIDforTM, hex1ID, hex2ID, playerIndex, deductResources)
	const wallAction = wallActionArr[0]
	const shiftedBoatIDs = wallActionArr[1]
	// Add to stack
	let [id1, id2] = hex1ID < hex2ID ? [hex1ID, hex2ID] : [hex2ID, hex1ID]
	let edgeEntry = model.getEdgeDataFromHexID(id1, id2)
	let currentLevel = edgeEntry.wall[0]
	// NB the level has ALREADY been increased above
	const newLevel = currentLevel
	// When adding stack, want to have the hexID the transporter is on first, if possible
	let stackAction = []
	const transporterObj = deductResources ? model.getTransporterByID(store.context.selectedTransporterIDforTM) : {}
	const transporterHexID = deductResources ? (loc.isAnyHexLocation(transporterObj.location) ? transporterObj.location[1] : -1) : -1

	// Add build wall to stack
	if (wallAction === 1) {
		stackAction = [rf.STACK_BUILD_WALL, stack.getTransIDtoUse(transporterObj), hex1ID, hex2ID, newLevel]
		if (transporterHexID !== -1 && transporterHexID === hex2ID) {
			stackAction = [rf.STACK_BUILD_WALL, stack.getTransIDtoUse(transporterObj), hex2ID, hex1ID, newLevel]
		}
		if (shiftedBoatIDs.length > 0) {
			stackAction.push([...shiftedBoatIDs])
		}
		stack.addItemToStack({
			action: rf.STACK_BUILD_WALL,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
	}
	// Add demolish wall to stack
	else if (wallAction === -1) {
		stackAction = [rf.STACK_DEMOLISH_WALL, stack.getTransIDtoUse(transporterObj), hex1ID, hex2ID, currentLevel]
		if (transporterHexID !== -1 && transporterHexID === hex2ID) {
			stackAction = [rf.STACK_DEMOLISH_WALL, stack.getTransIDtoUse(transporterObj), hex2ID, hex1ID, currentLevel]
		}
		stack.addItemToStack({
			action: rf.STACK_DEMOLISH_WALL,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
	}

	context.createUndoPoint()
}

export function addWallToMap_core(transporterID, hex1ID, hex2ID, playerIndex, deductResources, forceBuild) {
	let [id1, id2] = hex1ID < hex2ID ? [hex1ID, hex2ID] : [hex2ID, hex1ID]
	let edgeEntry = model.getEdgeDataFromHexID(id1, id2)
	let currentLevel = edgeEntry.wall[0]
	let currentOwner = edgeEntry.wall[1]
	// First make sure you can deduct the resources. This flag can be set false for map creation / debug
	if (deductResources) {
		const transporterObj = model.getTransporterByID(transporterID)
		const transporterLocation = transporterObj.location
		let resIncreaseDueBuildingFromWater = 0
		if (loc.isWaterVertexLocation(transporterLocation)) resIncreaseDueBuildingFromWater = 2
		let requiredResources = []
		let stoneUsed = true
		const sameWallTeam = teams.wallAllowsPlayer(currentOwner, playerIndex)
		// At level 0, you are building the first wall
		if (currentLevel === 0) {
			requiredResources = [rf.RES_STONE]
			for (let i = 0; i < resIncreaseDueBuildingFromWater; i++) requiredResources.push(rf.RES_STONE)
		}
		// Else if you own it (or your teammate does), OR are building up a demolished wall, need lvl+1 stone
		else if (sameWallTeam) {
			for (let i = 0; i <= currentLevel; i++) requiredResources.push(rf.RES_STONE)
			for (let i = 0; i < resIncreaseDueBuildingFromWater; i++) requiredResources.push(rf.RES_STONE)
		}
		// Otherwise to demolish it, need boards + level
		else {
			requiredResources.splice(0)
			stoneUsed = false
			for (let i = 0; i <= currentLevel; i++) requiredResources.push(rf.RES_BOARDS)
			for (let i = 0; i < resIncreaseDueBuildingFromWater; i++) requiredResources.push(rf.RES_BOARDS)
		}
		let errorFlag = model.removeResourcesFromGameUsingTransporter(transporterID, requiredResources)
		if (errorFlag === 1) {
			rf.doAdminAlrt(`You don't have enough resources to do a wall. Stone used? ${stoneUsed}, TransporterID: ${transporterID} requiredResources: ${JSON.stringify(requiredResources)}, currentLevel: ${currentLevel}, currentOwner: ${currentOwner}, forceBuild: ${forceBuild}`)
			return
		}
	}
	// If it is level 0, or you/your teammate own it, OR FORCE BUILD (eg map editor) add a level
	if (currentLevel === 0 || teams.wallAllowsPlayer(currentOwner, playerIndex) || forceBuild === true) {
		// Keep the first builder's colour when a teammate adds a level to the shared wall.
		if (currentLevel === 0 || currentOwner === -1 || !teams.isSameTeam(currentOwner, playerIndex)) edgeEntry.wall[1] = playerIndex
		else if (!teams.isTeamGame()) edgeEntry.wall[1] = playerIndex
		edgeEntry.wall[0]++
		let shiftedBoatIDs = []
		// Now check for docked boats on that edge (during resource deduction, ie live builds SHOULD move shift)
		if (deductResources) {
			const hex1 = model.getHexByID(id1)
			const hex2 = model.getHexByID(id2)
			const hex1isWater = rf.TERR_ACTS_LIKE_WATER.includes(hex1.currentTerrain)
			const hex2isWater = rf.TERR_ACTS_LIKE_WATER.includes(hex2.currentTerrain)
			// XOR logic: Only run if exactly one hex acts like water (land-water border, including wet polders)
			if (hex1isWater !== hex2isWater) {
				const landIdx = hex1isWater ? 1 : 0
				const landHexID = edgeEntry.edgeHexIDs[landIdx]
				const joiningSide = edgeEntry.joiningSides[landIdx]
				const dockedBoats = model.getAllInGameTransporters().filter((t) => loc.isDockedLocation(t.location) && t.location[1] === landHexID && t.location[2] === joiningSide)

				if (dockedBoats.length > 0) {
					const waterHexID = hex1isWater ? id1 : id2
					const waterBucketLocation = loc.setBucketLocation(waterHexID, 0)
					// For each boat, if it isn't the currentPlayerIndex, move them out to see
					dockedBoats.forEach((boat) => {
						if (boat.ownerIndex !== playerIndex) {
							// Pick a distinct sea vertex near where the boat enters the sea hex, avoiding vertices other boats already occupy
							const newSeaLocation = loc.getVisualLocationFromBucketLocation(waterBucketLocation, boat.location, boat.type)
							boat.location = newSeaLocation
							shiftedBoatIDs.push(boat.id)
							// Keep the boat's visual position in sync and move any carried transporters too
							const boatStats = rf.getTransporterStats(boat.type)
							const newPos = getTransporterPositionFromLocation(newSeaLocation, boatStats, boat.id)
							boat.rawTransporterXY = newPos
							model.transportersOnTransporter(boat.id).forEach((carried) => {
								const carriedStats = rf.getTransporterStats(carried.type)
								carried.rawTransporterXY = getTransporterPositionFromLocation(carried.location, carriedStats, carried.id)
							})
						}
					})
				}
			}
		}
		return [1, [...shiftedBoatIDs]]
	}
	// Otherwise, demolish it by setting owner to -1
	else {
		edgeEntry.wall[1] = -1
		return [-1, []]
	}
}

export function allLandVertexBucketsWithoutRoadsAdjacentTo(hexID, bucketIds) {
	const store = useModelStore()
	const hex = model.getHexByID(hexID)
	function inBucket(nodeId) {
		return nodeId >= 0 && bucketIds.includes(hex.bucketIdsInitial[hex.nodeBucketIds[nodeId]])
	}
	let res = []
	for (const side of util.indexArray(6).filter((side) => hex.hexLookup[side] !== -1)) {
		const edge = store.mapData.edgeData[hex.edgeLookup[side]]
		const otherHexId = hex.hexLookup[side]
		const otherHex = model.getHexByID(otherHexId)
		const otherSide = (side + 3) % 6
		// CITY: a city side joined to a river side is gated per bank (each road slot
		// needs that bank's moat bridge); other city sides need the centre bridge.
		// A city-city edge is a single land edge, not a river.
		const cityRiverEdge =
			(hex.hexTerrainID === rf.CITY && otherHex.hexTerrainID !== rf.CITY && otherHex.sideRiverVertexIds[otherSide] >= 0) ||
			(otherHex.hexTerrainID === rf.CITY && hex.hexTerrainID !== rf.CITY && hex.sideRiverVertexIds[side] >= 0)
		if (!cityRiverEdge) {
			if (hex.hexTerrainID === rf.CITY && !util.includesArray(hex.builtBridges, hex.cornerNodeIds[side])) continue
			if (otherHex.hexTerrainID === rf.CITY && !util.includesArray(otherHex.builtBridges, otherHex.cornerNodeIds[otherSide])) continue
		}
		if (rf.TERR_ANY_LAND.includes(hex.currentTerrain) && rf.TERR_ANY_LAND.includes(otherHex.currentTerrain)) {
			function addRes(nodeId) {
				// Skip invalid nodes - polders have no corner nodes and river sides have no side node
				if (nodeId < 0) return
				const otherBucketId = otherHex.bucketIdsInitial[otherHex.nodeBucketIds[nodeId]]
				res.push([otherHexId, [otherBucketId]])
			}
			if (cityRiverEdge && edge.hasRoad.length === 2) {
				// CITY: one road option per river bank, each gated on that bank's bridge
				const cornerSide = edge.edgeHexIDs[0] === hexID ? [0, 1] : [1, 0]
				const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
				const cityHexObj = hex.hexTerrainID === rf.CITY ? hex : otherHex
				const citySide = hex.hexTerrainID === rf.CITY ? side : otherSide
				for (const k of [0, 1].filter((k) => !edge.hasRoad[k])) {
					const bankNode = cityBankNodeForEdgeSlot(cityHexObj, citySide, edge, k)
					if (!util.includesArray(cityHexObj.builtBridges, [cityHexObj.cornerNodeIds[citySide][0], bankNode])) continue
					const touches = hex.hexTerrainID === rf.CITY ? inBucket(hex.sideNodeIds[side]) : inBucket(hex.cornerNodeIds[side][cornerSide[k]])
					if (touches) addRes(otherHex.cornerNodeIds[otherSide][otherCornerSide[k]])
				}
			} else if (hex.sideNodeIds[side] !== -1 && !edge.hasRoad[0]) {
				if (inBucket(hex.sideNodeIds[side])) {
					addRes(otherHex.sideNodeIds[otherSide])
				}
			} else {
				const cornerSide = edge.edgeHexIDs[0] === hexID ? [0, 1] : [1, 0]
				const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
				for (const k of [0, 1].filter((k) => inBucket(hex.cornerNodeIds[side][cornerSide[k]]) && !edge.hasRoad[k])) {
					addRes(otherHex.cornerNodeIds[otherSide][otherCornerSide[k]])
				}
			}
		}
	}
	return res
}

// Power lines function like roads, but can be built on land, sea or polders.
// A river edge has one lane per bank; building on a bank does not cross the
// river. The bucket-level network in RNBelectricity decides whether the two
// banks connect, so a bridge is required only for the power to cross.
export function allVertexBucketsWithoutPowerLinesAdjacentTo(hexID, bucketIds) {
	const store = useModelStore()
	const hex = model.getHexByID(hexID)
	function inBucket(nodeId) {
		return nodeId >= 0 && bucketIds.includes(hex.bucketIdsInitial[hex.nodeBucketIds[nodeId]])
	}
	let res = []
	for (const side of util.indexArray(6).filter((side) => hex.hexLookup[side] !== -1)) {
		const edge = store.mapData.edgeData[hex.edgeLookup[side]]
		const otherHexId = hex.hexLookup[side]
		const otherHex = model.getHexByID(otherHexId)
		// Both hexes must be buildable (land, sea or polder - never void)
		if (!rf.TERR_ANY.includes(hex.currentTerrain) || !rf.TERR_ANY.includes(otherHex.currentTerrain)) continue
		const otherSide = (side + 3) % 6
		// CITY: a city side joined to a river side is gated per bank (each power line
		// slot needs that bank's moat bridge); other city sides need the centre bridge.
		// A city-city edge is a single land edge, not a river.
		const cityRiverEdge =
			(hex.hexTerrainID === rf.CITY && otherHex.hexTerrainID !== rf.CITY && otherHex.sideRiverVertexIds[otherSide] >= 0) ||
			(otherHex.hexTerrainID === rf.CITY && hex.hexTerrainID !== rf.CITY && hex.sideRiverVertexIds[side] >= 0)
		if (!cityRiverEdge) {
			if (hex.hexTerrainID === rf.CITY && !util.includesArray(hex.builtBridges, hex.cornerNodeIds[side])) continue
			if (otherHex.hexTerrainID === rf.CITY && !util.includesArray(otherHex.builtBridges, otherHex.cornerNodeIds[otherSide])) continue
		}
		function addRes(nodeId) {
			// Skip invalid nodes - polders have no corner nodes and river sides have no side node
			if (nodeId < 0) return
			const otherBucketId = otherHex.bucketIdsInitial[otherHex.nodeBucketIds[nodeId]]
			res.push([otherHexId, [otherBucketId]])
		}
		if (cityRiverEdge && edge.hasPowerLine.length === 2) {
			// CITY: one power line option per river bank, each gated on that bank's bridge
			const cornerSide = edge.edgeHexIDs[0] === hexID ? [0, 1] : [1, 0]
			const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
			const cityHexObj = hex.hexTerrainID === rf.CITY ? hex : otherHex
			const citySide = hex.hexTerrainID === rf.CITY ? side : otherSide
			for (const k of [0, 1].filter((k) => !edge.hasPowerLine[k])) {
				const bankNode = cityBankNodeForEdgeSlot(cityHexObj, citySide, edge, k)
				if (!util.includesArray(cityHexObj.builtBridges, [cityHexObj.cornerNodeIds[citySide][0], bankNode])) continue
				const touches = hex.hexTerrainID === rf.CITY ? inBucket(hex.sideNodeIds[side]) : inBucket(hex.cornerNodeIds[side][cornerSide[k]])
				if (touches) addRes(otherHex.cornerNodeIds[otherSide][otherCornerSide[k]])
			}
		} else if (hex.sideNodeIds[side] !== -1 && !edge.hasPowerLine[0]) {
			if (inBucket(hex.sideNodeIds[side])) {
				addRes(otherHex.sideNodeIds[otherSide])
			}
		} else {
			const cornerSide = edge.edgeHexIDs[0] === hexID ? [0, 1] : [1, 0]
			const otherCornerSide = cornerSide.map((i) => (i + 1) % 2)
			for (const k of [0, 1].filter((k) => inBucket(hex.cornerNodeIds[side][cornerSide[k]]) && !edge.hasPowerLine[k])) {
				addRes(otherHex.cornerNodeIds[otherSide][otherCornerSide[k]])
			}
		}
	}
	return res
}

export function clickedRes(event, _hexID, resID) {
	const store = useModelStore()
	if (store.context.action === rf.ACT_CONFIRM_END_TURN) return
	if (resID < 0) return

	// Find the resource
	let resObj = model.getResByID(resID)
	let showPopup = false

	rf.doAdminConsolLg(`resID: ${resObj.id} UID: ${resObj.uniqueID} stack.getResIDtoUse:  ${stack.getResIDtoUse(resObj)} loc: ${JSON.stringify(resObj.location)}`)

	// Exit if it's not highlighted
	if (!store.context.resourceIDsToHighlight.includes(resID)) return
	// Trains: picking which good pays for the ride. Nothing moves until the
	// destination is clicked, so backing out here leaves the good where it was.
	if (store.context.action === rf.ACT_TM_SELECT_TRAIN_FARE) {
		train.selectTrainFare(resID)
		return
	}
	if (store.context.action === rf.ACT_TM_SELECT_PICKUP_DROP_MOVE || store.context.action === rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP) {
		let transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
		// Planes & Aeroports: a plane may only load goods/geese at the start of the movement phase
		if (!model.canPlanePickUpNow(transporterObj)) return
		// First check if it is a goose
		// Only allow goose follows during MOVEMENT phase
		let isGoose = resObj.type === rf.RES_GOOSE && rf.PHASE_MOVEMENTS.includes(store.gameflow.phase)
		// Only allow goose follows with remaining moves
		if (transporterObj && isGoose) {
			if (transporterObj.remainingMoves <= 0) {
				isGoose = false
			}
		}
		// Don't allow goose actions if the goose has already moved with a DIFFERENT transporter
		if (resObj.movedTransporterID >= 0 && resObj.movedTransporterID !== store.context.selectedTransporterIDforTM) isGoose = false
		// Don't allow following if the transporter cannot move
		if (model.doesTransporterHaveAlreadyMovedTransporter(transporterObj.id)) isGoose = false
		if (model.doesTransporterHaveAlreadyMovedResource(transporterObj.id)) isGoose = false

		let spaceToLoadGoose = true
		// Find out how much stuff is on the transport already.
		// If there's already a transporter, you can't carry anything else
		if (model.transporterCarriesTransporter(transporterObj.id)) {
			let clientX = event.clientX
			let clientY = event.clientY
			let htmlMessage = i18n.global.t("action.transporterFull")
			model.showPopup("error", clientX, clientY, htmlMessage)
			if (isGoose) spaceToLoadGoose = false
			else {
				const buckets = getPossibleDropBucketsForResourceOnTransporter(resID)
				if (buckets.length === 1) {
					// Assume it's a resource
					// Do nothing - leave it where it is
					return
				} else {
					context.clearAllHighlights()
					store.context.action = rf.ACT_TM_ANY_PHASE_DROP_RES_OR_TRANSPORT
					context.setHexPieceToHighlightUnderTransporters(buckets.map(model.withInitialBuckets))
					store.context.resIDbeingMoved = resID
					return
				}
			}
		}
		let resourcesOnTransporter = model.resourcesOnTransport(transporterObj.id)
		let transporterStats = rf.getTransporterStats(transporterObj.type)
		if (resourcesOnTransporter.length >= transporterStats.maxCapacity) {
			showPopup = true
			if (isGoose) spaceToLoadGoose = false
			else {
				let clientX = event.clientX
				let clientY = event.clientY
				let htmlMessage = i18n.global.t("action.transporterFullCapacity", { capacity: transporterStats.maxCapacity })
				if (showPopup) model.showPopup("error", clientX, clientY, htmlMessage)
				// Now set up for a possible ferry
				const buckets = getPossibleDropBucketsForResourceOnTransporter(resID)
				if (buckets.length === 1) {
					// Assume it's a resource
					// Do nothing - leave it where it is
					return
				} else {
					context.clearAllHighlights()
					store.context.action = rf.ACT_TM_ANY_PHASE_DROP_RES_OR_TRANSPORT
					context.setHexPieceToHighlightUnderTransporters(buckets.map(model.withInitialBuckets))
					store.context.resIDbeingMoved = resID
					return
				}
			}
		}
		// If it is a goose and the transporter is full, then the goose must be a follower
		if (isGoose && !spaceToLoadGoose) {
			resObj.location = loc.setFollowerLocation(transporterObj.id)
			let clientX = event.clientX
			let clientY = event.clientY
			let htmlMessage = i18n.global.t("action.transporterFullCapacity", { capacity: transporterStats.maxCapacity })
			if (showPopup) model.showPopup("info", clientX, clientY, htmlMessage)
			// create the stack
			const compressedTransporterLocation = stack.compressLocation(transporterObj.location)
			let stackAction = [rf.STACK_PICKUP_RES_TO_FOLLOW, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedTransporterLocation]]
			stack.addItemToStack({
				action: rf.STACK_PICKUP_RES_TO_FOLLOW,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})

			context.createUndoPoint()
			return
		}
		if (isGoose && spaceToLoadGoose) {
			let transporterID = store.context.selectedTransporterIDforTM
			context.resetContextAndHighlights()
			store.context.selectedTransporterIDforTM = transporterID
			store.context.action = rf.ACT_TM_CHOOSE_GOOSE_LOCATION
			store.context.gooseID = resObj.id
			context.addTransporterToHighlight(transporterID)
			return
		}
		// Load the resource onto the transporter
		const compressedOldResLocationUsed = stack.compressLocation(resObj.location)
		// Art & The Atelier: caravans may only carry artwork, one of each type
		if (transporterObj.type === rf.EXHIBITION_TRANSPORTER && !atelier.canCaravanCarry(transporterObj, resObj.type)) {
			let clientX = event.clientX
			let clientY = event.clientY
			let htmlMessage = i18n.global.t("action.exhibitionCaravanArtwork")
			model.showPopup("error", clientX, clientY, htmlMessage)
			return
		}
		pickupRes_core(transporterObj.id, resID)
		// create the stack
		// Resources must be in a hexID and bucket. So use that for the location
		//const resLocation = []
		let stackAction = [rf.STACK_STRICT_PICKUP_RES, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedOldResLocationUsed]]
		stack.addItemToStack({
			action: rf.STACK_STRICT_PICKUP_RES,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
		highlight.updateAllHighlightsForTransporterMode()
		context.createUndoPoint()
		return
	}
}

export function pickupRes_core(transporterID, resID) {
	const store = useModelStore()
	// Find the resource
	let resObj = model.getResByID(resID)
	if (!resObj /*&& typeof resID === "string" && resID.substring(1, 3) !== "28"*/) {
		rf.doAdminAlrt(`PICKUP RES CORE: Resource not found: ID: ${resID} T-ID: ${transporterID} Turn: ${store.gameflow.turn} Phase-${store.gameflow.phase}`)
		const tObj = model.getTransporterByID(transporterID)
		rf.doAdminAlrt(JSON.stringify(tObj))
		return 9
	}
	// Find the transporter
	let transporterObj = model.getTransporterByID(transporterID)
	// Art & The Atelier: exhibition caravans may only carry artwork, one of each type
	if (transporterObj.type === rf.EXHIBITION_TRANSPORTER) {
		if (!rf.ALL_ARTWORK_RES.includes(resObj.type)) return 9
		if (model.resourcesOnTransport(transporterID).some((r) => r.type === resObj.type)) return 9
	}
	// Load the resource onto the transporter
	resObj.location = loc.setTransporterLocation(transporterObj.id)
	return 0
}

export function clickedBuilding(buildingID, forcedInputGoods = []) {
	const store = useModelStore()

	rf.doAdminConsolLg(`bldgID: ${buildingID}    Obj: ${JSON.stringify(model.getBuildingByID(buildingID))}`)
	// Exit if building is not highlighted
	if (!store.context.buildingIDsToHighlight.includes(buildingID) && forcedInputGoods.length === 0) return
	if (store.context.action === rf.ACT_CONFIRM_END_TURN) return
	if (productionSetup.isSetupMode()) {
		productionSetup.clickedSetupBuilding(buildingID)
		return
	}

	// Handle bomb pseudo-building
	if (store.context.eligibleBuildingsToBomb.includes(buildingID)) {
		clickedBombOption(buildingID)
		return
	}
	// Handle strengthen pseudo-building
	if (store.context.eligibleBuildingsToStrengthen.includes(buildingID)) {
		clickedStrengthenOption(buildingID)
		return
	}

	const building = model.getBuildingByID(buildingID)
	const bldgStats = model.getBuildingStatsFromBuildingID(building.id)

	if (store.context.action === rf.ACT_CHOOSE_BUILDING_TO_UPGRADE) {
		let newBuildingType = -1
		if (store.context.researchIndexForBuildingUpgrades === rf.RND_ROWBOAT_IDX) newBuildingType = rf.BLDG_ROWBOAT_FACTORY
		else if (store.context.researchIndexForBuildingUpgrades === rf.RND_STEAMER_IDX) newBuildingType = rf.BLDG_STEAMER_FACTORY
		else if (store.context.researchIndexForBuildingUpgrades === rf.RND_TRUCK_IDX) newBuildingType = rf.BLDG_TRUCK_FACTORY
		const oldLocation = [...building.location]

		if (building.type === rf.BLDG_RAFT_FACTORY || building.type === rf.BLDG_ROWBOAT_FACTORY) {
			// Remove the old building
			model.removeBuildingByID(buildingID)
			addBuildingToMap_core(newBuildingType, oldLocation, false, -1, -1, controller.currentPlayerIndex())
		} else if (building.type === rf.BLDG_WAGON_FACTORY) {
			// Remove the old building
			model.removeBuildingByID(buildingID)
			addBuildingToMap_core(newBuildingType, oldLocation, false, -1, -1, controller.currentPlayerIndex())
		}
		// Add to the stack
		const compressedOldLocation = stack.compressLocation(oldLocation)
		let stackAction = [rf.STACK_UPGRADE_BUILDING, stack.getBldgIDtoUse(building), newBuildingType, [...compressedOldLocation]]
		stack.addItemToStack({
			action: rf.STACK_UPGRADE_BUILDING,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})

		// Reset vars
		const RND_IDX = store.context.researchIndexForBuildingUpgrades
		context.resetContextAndHighlights()
		// Check for transporter production upgrade possibilities
		const eligibleBuildingIDs = produce.getEligibleBuildingIDsToUpgrade(RND_IDX)
		if (eligibleBuildingIDs.length > 0) {
			store.context.buildingIDsToHighlight = [...eligibleBuildingIDs]
			store.context.action = rf.ACT_CHOOSE_BUILDING_TO_UPGRADE
			store.context.researchIndexForBuildingUpgrades = RND_IDX
		}
		return
	}

	// EMERGENCY CHECK - make sure it's a sec, ie requires input goods
	if (bldgStats.inputRes[0].length === 0) {
		rf.doAdminAlrt("EMERGENCY CHECK - make sure it's a sec, ie requires input goods")
		return
	}

	let inputResources = bldgStats.inputRes[0]

	// Determine transporter ID based on mode (TM or non-TM) - use LOWEST if there's a choice
	const transporterID = store.context.selectedTransporterIDforTM >= 0 ? store.context.selectedTransporterIDforTM : Math.min(...model.getTransportersByPlayerIndexAndHexID(controller.currentPlayerIndex(), building.location[1]).map((t) => t.id))

	// Art & The Atelier: pick the feasible recipe. Its output is remembered so the
	// generic production machinery produces the right artwork / caravan. If several
	// recipes are feasible, defer to the recipe bubble choice.
	if (building.type === rf.BLDG_ATELIER) {
		const feasibleRecipes = atelier.findFeasibleRecipeIndices(transporterID)
		if (feasibleRecipes.length === 0) return
		if (feasibleRecipes.length === 1) {
			const recipeIdx = feasibleRecipes[0]
			inputResources = [...bldgStats.inputRes[recipeIdx]]
			store.context.atelierRecipeOutput = atelier.getRecipeOutput(recipeIdx)
		} else {
			// Multiple recipes possible - show the recipe bubble UI to pick one
			store.context.atelierRecipeOptions = [...feasibleRecipes]
			store.context.atelierBuildingID = buildingID
			store.context.atelierTransporterID = transporterID
			store.context.action = rf.ACT_SELECT_ATELIER_RECIPE
			store.context.researchHexIDpossibilities.splice(0)
			context.clearAllHighlights()
			return
		}
	}

	// If it is a multi-option input building, detect if options exist, and if so, go to option selection
	if (building.type !== rf.BLDG_ATELIER && bldgStats.inputRes.length > 1 && forcedInputGoods.length === 0) {
		// First, check if you actually have a choice. This will only happen if you have >1 trunk AND >1 boards
		const reachableResources = loc.getAllResourcesAccessibleToTransporter(transporterID, true)
		const resourceOnHex = model.resourceCountByType(reachableResources.map((res) => res.type))

		const trunksOnHex = resourceOnHex[rf.RES_TRUNKS]
		const boardsOnHex = resourceOnHex[rf.RES_BOARDS]

		// For there to be a choice, you need at least one of each, and at least 3 totoal
		if (trunksOnHex >= 1 && boardsOnHex >= 1 && trunksOnHex + boardsOnHex >= 3) {
			store.context.action = rf.ACT_SELECT_INPUT_RESOURCES_FOR_SEC_PRODUCTION
			for (let i = 0; i < trunksOnHex; i++) store.context.chosenInputGoods[0].push(rf.RES_TRUNKS)
			for (let i = 0; i < boardsOnHex; i++) store.context.chosenInputGoods[0].push(rf.RES_BOARDS)
			store.context.chosenInputGoods[2] = buildingID
			highlight.updateAllHighlightsForTransporterMode()
			return
		}
		// So now there's no real choice
		if (trunksOnHex >= 2 && boardsOnHex === 0) inputResources = [rf.RES_TRUNKS, rf.RES_TRUNKS]
		else if (trunksOnHex === 0 && boardsOnHex >= 2) inputResources = [rf.RES_BOARDS, rf.RES_BOARDS]
		else if (trunksOnHex >= 1 && boardsOnHex >= 1) inputResources = [rf.RES_TRUNKS, rf.RES_BOARDS]
	} else if (building.type !== rf.BLDG_ATELIER && bldgStats.inputRes.length > 1 && forcedInputGoods.length !== 0) {
		inputResources = [...forcedInputGoods]
		if (inputResources.includes(rf.RES_BOARDS) && inputResources.includes(rf.RES_TRUNKS)) inputResources = [rf.RES_TRUNKS, rf.RES_BOARDS]
	}

	// Process building production - this removes resources, and adds transporters ONLY at this stage - sets up new water trans action if needed
	completeManualProduction(building, transporterID, inputResources)
	context.createUndoPoint()
}

// Shared tail of manual secondary production: removes inputs via processBuildingProduction,
// produces the output, records the stack action, and re-highlights.
function completeManualProduction(building, transporterID, inputResources) {
	const store = useModelStore()
	const bldgStats = model.getBuildingStatsFromBuildingID(building.id)
	const buildingProductionRet = processBuildingProduction(transporterID, building, bldgStats, inputResources)
	const buildingProductionRetError = buildingProductionRet[0]
	const buildingProductionRetRemovedTransporterID = buildingProductionRet[1]
	let buildingProductionRetNewTransporterWaterLocation = buildingProductionRet[2]
	if (!rf.ALL_WATER_TRANSPORTER_BUILDINGS.includes(building.type)) buildingProductionRetNewTransporterWaterLocation = []

	if (buildingProductionRetError === -1) {
		rf.doAdminAlrt("Unable to process building")
		return
	}

	// Finalize production (you can safely pass in transporters as they will be ignored)
	prod.addBuildingOutputResourcesToGame_core(building.id, -1, controller.currentPlayerIndex())

	// If you selected resources different from first option, record it here
	let resSetIdx = 0
	if (!util.arraysEqual(inputResources, bldgStats.inputRes[0])) {
		for (let r = 1; r < bldgStats.inputRes.length; r++) {
			if (util.arraysEqual(inputResources, bldgStats.inputRes[r])) {
				resSetIdx = r
				break
			}
		}
		if (resSetIdx === 0) rf.doAdminAlrt("ERROR: Unrecognized input resource set for building production history")
	}

	// If you are pending water placement, don't reset now, and don't add to the stack yet
	if (store.context.action === rf.ACT_SELECT_WATER_FOR_NEW_TRANSPORTER) return

	// create the stack
	const compressedLocation = stack.compressLocation(building.location)
	const transporterObj = model.getTransporterByID(transporterID)
	let stackAction = [rf.STACK_MANUAL_PRODUCTION, stack.getBldgIDtoUse(building), stack.getTransIDtoUse(transporterObj), [...compressedLocation]]
	if (buildingProductionRetNewTransporterWaterLocation.length > 0) stackAction.push([...stack.compressWaterLocation(buildingProductionRetNewTransporterWaterLocation)])
	if (buildingProductionRetRemovedTransporterID !== -1) stackAction.push(buildingProductionRetRemovedTransporterID)
	if (resSetIdx > 0) stackAction.push(resSetIdx)
	// If it's a water trans production, we require the location it was placed at
	// (in case later there are multiple options)
	//if (rf.ALL_WATER_TRANSPORTER_BUILDINGS.includes(building.type) && locationIfTransportProduced[0] !== -99) stackAction.push([...locationIfTransportProduced])
	stack.addItemToStack({
		action: rf.STACK_MANUAL_PRODUCTION,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})
	// Art & The Atelier: clear the per-production recipe output
	store.context.atelierRecipeOutput = -1
	building.remainingConversions--
	// A transporter swapped in place (donkey -> caravan) skipped the limit check; run it now the output exists
	if (buildingProductionRetRemovedTransporterID !== -1) model.startExcessTransporterRemovalIfNeeded(controller.currentPlayerIndex())
	if (![rf.ACT_REMOVE_EXCESS_TRANSPORTERS, rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY].includes(store.context.action)) {
		context.resetContextAndHighlights()
		highlight.updateAllHighlightsForTransporterMode()
	}
}

// Art & The Atelier: called from the recipe bubble UI when the player picks a recipe.
export function produceAtelierRecipe(recipeIdx) {
	const store = useModelStore()
	const buildingID = store.context.atelierBuildingID
	const transporterID = store.context.atelierTransporterID
	store.context.atelierRecipeOptions.splice(0)
	store.context.atelierBuildingID = -1
	store.context.atelierTransporterID = -1
	store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
	const building = model.getBuildingByID(buildingID)
	const bldgStats = model.getBuildingStatsFromBuildingID(buildingID)
	store.context.atelierRecipeOutput = atelier.getRecipeOutput(recipeIdx)
	completeManualProduction(building, transporterID, [...bldgStats.inputRes[recipeIdx]])
	context.createUndoPoint()
}

/**
 * Processes building production, including resource removal and transporter handling.
 * Returns location of new trans, or [-1] if failed, o [0] if successful
 */
function processBuildingProduction(transporterID, building, bldgStats, inputResources) {
	const store = useModelStore()
	let removedTransporterID = -1
	// Planes & Aeroports: plane production. The 3-plane-per-player cap and the global
	// 8-transporter total are enforced AFTER the plane is created (addTransporterToGame ->
	// excessTransporterCheck), which routes to the "remove excess transporters" flow just
	// like any other transporter. Do NOT block here.
	// Attempt to remove required resources
	if (model.removeResourcesFromGameUsingTransporter(transporterID, inputResources, true) !== 0) {
		return [-1, removedTransporterID, []]
	}

	model.removeResourcesFromGameUsingTransporter(transporterID, inputResources, false)

	// Art & The Atelier: the output depends on the chosen recipe (caravan vs artwork)
	const atelierOutput = store.context.atelierRecipeOutput
	const outputRes = building.type === rf.BLDG_ATELIER ? atelierOutput : bldgStats.outputRes.length === 1 ? bldgStats.outputRes[0] : -1

	// Handle transporter input if required. The selected transporter is normally the
	// input transporter. For the atelier, the donkey chosen by findFeasibleRecipeIndices
	// is ALWAYS the input, whether or not it was explicitly selected first.
	let transporterAlreadyAdded = false
	const useTransporterAsInput = store.context.selectedTransporterIDforTM >= 0 || building.type === rf.BLDG_ATELIER
	if (useTransporterAsInput && inputResources.some((res) => res > rf.RES_UPPER_LIMIT)) {
		const transporterTypeNeeded = inputResources.find((res) => res > rf.RES_UPPER_LIMIT)
		const transporterObj = model.getTransporterByID(transporterID)
		if (transporterObj.type === transporterTypeNeeded) {
			if (outputRes > rf.RES_UPPER_LIMIT) {
				// Art & The Atelier: caravans can only carry artwork, so drop anything
				// else the donkey was hauling onto its tile before converting it.
				if (building.type === rf.BLDG_ATELIER) {
					const donkeyCargo = model.resourcesOnTransport(transporterID)
					const dropBucket = [rf.LOCATION_BUCKET, transporterObj.location[1], loc.getBucketIDfromAnyHexIDandVertex(transporterObj.location[1], transporterObj.location[2])]
					for (const res of donkeyCargo) {
						if (!rf.ALL_ARTWORK_RES.includes(res.type)) res.location = [...dropBucket]
					}
				}
				model.removeAndAddTransporterFromGameUsingID(transporterID, outputRes)
				removedTransporterID = transporterID
				transporterAlreadyAdded = true
			} else {
				model.removeTransporterIDfromGame(transporterID)
				removedTransporterID = transporterID
			}
		}
	}

	// Add output transporter if needed
	if (outputRes > rf.RES_UPPER_LIMIT && !transporterAlreadyAdded) {
		return [0, removedTransporterID, addTransporterProductionToGame(outputRes, building.id)]
	}

	return [0, removedTransporterID, []]
}

/**
 * Adds a transporter to the game based on type and location.
 * Returns true if successful, false if location selection is needed for water transporters.
 */
function addTransporterProductionToGame(transporterType, buildingID) {
	const store = useModelStore()
	const building = model.getBuildingByID(buildingID)

	// Planes & Aeroports: a plane is placed on the aeroport's tile (land), like other
	// land transporters. It is excluded from LAND_TRANSPORTERS so it bypasses the 5-land cap.
	// Art & The Atelier: exhibition caravans move on land but are not in LAND_TRANSPORTERS
	// (so they don't count toward the 5-land limit). Treat them as land for placement.
	if (rf.LAND_TRANSPORTERS.includes(transporterType) || transporterType === rf.EXHIBITION_TRANSPORTER || transporterType === rf.PLANE) {
		model.addTransporterToGame(controller.currentPlayerIndex(), transporterType, building.location, false)
		return building.location
	}

	// Handle water transporters
	const possibleLocations = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(building.location, false, "atptg").filter((x) => loc.isAnyWaterLocation(x))
	let possibleBucketLocations = []
	for (const possibleLoc of possibleLocations) {
		const bucketLoc = loc.getBucketLocationFromVertexLocation(possibleLoc)
		if (!util.includesArray(possibleBucketLocations, bucketLoc)) possibleBucketLocations.push([...bucketLoc])
	}

	if (possibleBucketLocations.length === 1) {
		const finalLocation = model.addTransporterToGame(controller.currentPlayerIndex(), transporterType, possibleBucketLocations[0], false)
		return finalLocation
	}

	context.clearAllHighlights()
	highlight.highlightLocations(possibleLocations)
	store.context.action = rf.ACT_SELECT_WATER_FOR_NEW_TRANSPORTER
	///  building.id, transporterID, building.location.slice(1)
	const transporterID = store.context.selectedTransporterIDforTM >= 0 ? store.context.selectedTransporterIDforTM : model.getTransportersByPlayerIndexAndHexID(controller.currentPlayerIndex(), building.location[1])[0].id
	store.context.pendingTransporterTypeForLocationSelectionData = [transporterType, buildingID, transporterID, building.location.slice(1)]
	return [-99]
}

export function getPossibleDropBucketsForResourceOnTransporter(resID) {
	const store = useModelStore()
	let resObj = model.getResByID(resID)
	let transporterObj
	// If the res is NOT on a transporter, it must be an auto-drop from a full transporter
	if (loc.getLocationType(resObj.location) !== rf.LOCATION_TRANSPORTER) {
		transporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	} else transporterObj = model.getTransporterByID(resObj.location[1])
	// Planes & Aeroports: a plane in FLIGHT can airdrop resources onto ANY land tile.
	// Build the land-vertex locations of every land hex and let getVertexBucketsFromLocations
	// collapse them into one entry per bucket, in the [hexID, bucketID, location] shape the
	// drop UI expects. Wet polders/sea/void are excluded.
	if (transporterObj.type === rf.PLANE && store.context.planeInFlight) {
		const landLocations = []
		for (const hex of store.mapData.hexData) {
			if (rf.TERR_ACTS_LIKE_WATER.includes(hex.currentTerrain) || hex.currentTerrain === rf.TERR_VOID) continue
			for (let v = 0; v < hex.nodeBucketIds.length; v++) landLocations.push([rf.LOCATION_LAND_VERTEX, hex.hexID, v])
		}
		return model.getVertexBucketsFromLocations(landLocations)
	}
	const reachable = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation(transporterObj.location, false, "gpdbfrot")
	const buckets = model.getVertexBucketsFromLocations(reachable)
	return buckets
}

export function clickedResOnTransporter(transporterID, resourceID) {
	const store = useModelStore()
	if (store.context.action === rf.ACT_CONFIRM_END_TURN) return
	if (productionSetup.isSetupMode()) {
		productionSetup.clickedSetupResource(transporterID, resourceID)
		return
	}

	// Trains: a good carried aboard may pay too
	if (store.context.action === rf.ACT_TM_SELECT_TRAIN_FARE) {
		if (!store.context.resourceIDsToHighlight.includes(resourceID)) return
		train.selectTrainFare(resourceID)
		return
	}

	if (store.context.action === rf.ACT_TM_SELECT_PICKUP_DROP_MOVE || store.context.action === rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP) {
		// If you are clicking a resource on another transporter, then try to steal it
		if (transporterID !== store.context.selectedTransporterIDforTM) {
			// Exit if it's not highlighted
			if (!store.context.resourceIDsToHighlight.includes(resourceID)) return
			let selectedTransporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
			// Planes & Aeroports: stealing is a pickup - only at the start of the movement phase
			if (!model.canPlanePickUpNow(selectedTransporterObj)) return
			if (model.transporterCarriesTransporter(selectedTransporterObj.id)) {
				let clientX = event.clientX
				let clientY = event.clientY
				let htmlMessage = i18n.global.t("action.transporterFull")
				model.showPopup("error", clientX, clientY, htmlMessage)
				return
			}
			let resourcesOnTransporter = model.resourcesOnTransport(selectedTransporterObj.id)
			let transporterStats = rf.getTransporterStats(selectedTransporterObj.type)
			if (resourcesOnTransporter.length >= transporterStats.maxCapacity) {
				let clientX = event.clientX
				let clientY = event.clientY
				let htmlMessage = i18n.global.t("action.transporterFullCapacity", { capacity: transporterStats.maxCapacity })
				model.showPopup("error", clientX, clientY, htmlMessage)
				return
			}
			// Art & The Atelier: caravans may only carry artwork, one of each type
			const stolenResObj = model.getResByID(resourceID)
			if (selectedTransporterObj.type === rf.EXHIBITION_TRANSPORTER && !atelier.canCaravanCarry(selectedTransporterObj, stolenResObj.type)) {
				let clientX = event.clientX
				let clientY = event.clientY
				let htmlMessage = i18n.global.t("action.exhibitionCaravanArtwork")
				model.showPopup("error", clientX, clientY, htmlMessage)
				return
			}
			// Load the resource onto the transporter
			pickupRes_core(selectedTransporterObj.id, resourceID)
			// create the stack
			const compressedLocation = stack.compressLocation(selectedTransporterObj.location)
			const resObj = model.getResByID(resourceID)
			const otherTransObj = model.getTransporterByID(transporterID)
			let stackAction = [rf.STACK_STEAL_RES, stack.getTransIDtoUse(selectedTransporterObj), stack.getTransIDtoUse(otherTransObj), [stack.getResIDtoUse(resObj)], [...compressedLocation]]
			stack.addItemToStack({
				action: rf.STACK_STEAL_RES,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})
			highlight.updateAllHighlightsForTransporterMode()
			context.createUndoPoint()
			return
		}

		const buckets = getPossibleDropBucketsForResourceOnTransporter(resourceID)
		if (buckets.length === 1) {
			// Assume it's a resource
			// create the stack
			/*const dropHexID = buckets[0][2][1]
			const dropBucketID = buckets[0][2][2]
			let dropLocation = [dropHexID]
			if (dropBucketID !== 0) {
				dropLocation.push(dropBucketID)
			}*/
			const compressedDropLocationUsed = stack.compressLocation(buckets[0][2])
			const resObj = model.getResByID(resourceID)
			const transObj = model.getTransporterByID(transporterID)
			let stackAction = [rf.STACK_STRICT_DROP_RES, stack.getTransIDtoUse(transObj), [stack.getResIDtoUse(resObj)], [...compressedDropLocationUsed]]
			stack.addItemToStack({
				action: rf.STACK_STRICT_DROP_RES,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})

			dropResOnLocation_core(resourceID, buckets[0][2])
			context.createUndoPoint()
			return
		} else {
			context.clearAllHighlights()
			store.context.action = rf.ACT_TM_ANY_PHASE_STRICT_DROP_RES_OR_TRANSPORT
			context.setHexPieceToHighlightUnderTransporters(buckets.map(model.withInitialBuckets))
			store.context.resIDbeingMoved = resourceID
			return
		}
	}
}

export function clickedResFollowingTransporter(resourceID) {
	const store = useModelStore()

	if (!store.context.resourceIDsToHighlight.includes(resourceID)) return

	// Trains: a following goose may pay the fare as a shortcut
	if (store.context.action === rf.ACT_TM_SELECT_TRAIN_FARE) {
		train.selectTrainFare(resourceID)
		return
	}

	// CHECK THIS
	const transporterID = store.context.selectedTransporterIDforTM

	if (store.context.action === rf.ACT_TM_CHOOSE_GOOSE_LOCATION) return
	const buckets = getPossibleDropBucketsForResourceOnTransporter(resourceID)
	if (buckets.length === 1) {
		// Assume it's a resource
		// create the stack
		const compressedDropLocationUsed = stack.compressLocation(buckets[0][2])
		const resObj = model.getResByID(resourceID)
		const transObj = model.getTransporterByID(transporterID)
		let stackAction = [rf.STACK_DROP_RES_FOLLOWING, stack.getTransIDtoUse(transObj), [stack.getResIDtoUse(resObj)], [...compressedDropLocationUsed]]
		stack.addItemToStack({
			action: rf.STACK_DROP_RES_FOLLOWING,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})
		dropResOnLocation_core(resourceID, buckets[0][2])
		context.createUndoPoint()
		return
	} else {
		context.clearAllHighlights()
		store.context.action = rf.ACT_TM_CHOOSE_GOOSE_DEPOSIT_LOCATION
		context.setHexPieceToHighlightUnderTransporters(buckets.map(model.withInitialBuckets))
		store.context.resIDbeingMoved = resourceID
		return
	}
}

export function executePickupTransporter(transporterID) {
	const store = useModelStore()
	const selectedTransporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
	// Planes & Aeroports: a plane may never carry another transporter
	// Art & The Atelier: a caravan may only carry artwork
	if (selectedTransporterObj.type === rf.PLANE || selectedTransporterObj.type === rf.EXHIBITION_TRANSPORTER) return
	// create the stack
	const pickerUpLocation = selectedTransporterObj.location
	const compressedPickedUpLocation = stack.compressLocation(pickerUpLocation)
	const carriedTransObj = model.getTransporterByID(transporterID)
	let stackAction = [rf.STACK_PICKUP_TRANSPORTER, stack.getTransIDtoUse(selectedTransporterObj), stack.getTransIDtoUse(carriedTransObj), [...compressedPickedUpLocation]]
	stack.addItemToStack({
		action: rf.STACK_PICKUP_TRANSPORTER,
		historyEntry: stackAction,
		playerIndex: controller.currentPlayerIndex(),
	})

	// Make sure the just clicked transporter has correct rawXY
	// Make sure the transporter has the correct OLD xy location now
	const beingLoadedTransporterObj = model.getTransporterByID(transporterID)
	const transporterStats = rf.getTransporterStats(beingLoadedTransporterObj.type)
	let rawTransporterXY = getTransporterPositionFromLocation(beingLoadedTransporterObj.location, transporterStats, transporterID)
	beingLoadedTransporterObj.rawTransporterXY = rawTransporterXY

	loadTransporterOntoTransporter_core(store.context.selectedTransporterIDforTM, transporterID)

	// Reset the decision state
	store.context.selectedTransporterIDforPickupOrSelection = -1
	store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE

	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

// Planes & Aeroports: land the plane where it is. Landing ends its movement, so a
// takeoff followed by an immediate land can never be turned into a taxi move.
function landPlane(transporterObj) {
	const store = useModelStore()
	transporterObj.remainingMoves = 0
	store.context.planeInFlight = false
	store.context.selectedPlaneMode = rf.MOVE_TAXI
	context.resetContextAndHighlights()
	store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
	store.context.selectedTransporterIDforTM = transporterObj.id
	highlight.updateAllHighlightsForTransporterMode()
	context.createUndoPoint()
}

export function clickedTransporter(transporterID) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.clearMessages()

	if (1 == 1 || rf.DEBUG_USERS.includes(personal.name)) {
		rf.doAdminConsolLg(`id: ${transporterID} - loc: ${model.getTransporterByID(transporterID).location} UID: ${model.getTransporterByID(transporterID).uniqueID}`)
		const tempAllresOn = model.resourcesOnTransport(transporterID)
		rf.doAdminConsolLg(`resON: ${JSON.stringify(tempAllresOn.map((r) => r.id))}`)
		const tempAllresFollow = model.resourcesFollowingTransporter(transporterID)
		rf.doAdminConsolLg(`resFollow: ${JSON.stringify(tempAllresFollow.map((r) => r.id))}`)

		rf.doAdminConsolLg(`t: ${JSON.stringify(model.getTransporterByID(transporterID))}`)
	}

	if (!personal.canPlay()) return
	if (store.context.action === rf.ACT_CONFIRM_END_TURN) return
	// Production setup: transporters carrying a choice are clickable
	if (productionSetup.isSetupMode()) {
		productionSetup.clickedSetupTransporter(transporterID)
		return
	}

	// If you are placing a new water transporter, ignore clicks on other transporters
	if (store.context.action === rf.ACT_SELECT_WATER_FOR_NEW_TRANSPORTER) return

	// If you have illegal geese, return
	if (store.context.errorUnableToDropGeeseAtSea === true) {
		context.resetContextAndHighlights()
		return
	}

	// If it is NOT your transporter, return
	if (model.getTransporterByID(transporterID).ownerIndex !== controller.currentPlayerIndex()) return

	// If it is not highlighted, return UNDER CERTAIN ACTIONS
	if (!store.context.transporterIDsToHighlight.includes(transporterID)) {
		if ([rf.ACT_REMOVE_EXCESS_TRANSPORTERS, rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY].includes(store.context.action)) return
	}
	stack.resetStackControlData()

	// If you are removing transporters, do that first
	if ([rf.ACT_REMOVE_EXCESS_TRANSPORTERS, rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY].includes(store.context.action)) {
		// Remove the transporter from the game
		const oldHexID = model.getTransporterByID(transporterID).location[1]
		const transObj = model.getTransporterByID(transporterID)
		const oldLocation = [...transObj.location]
		model.removeTransporterIDfromGame(transporterID)
		if (store.context.action === rf.ACT_REMOVE_EXCESS_TRANSPORTERS) {
			// Add the stack
			let stackAction = [rf.STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY, stack.getTransIDtoUse(transObj), oldHexID]
			stack.addItemToStack({
				action: rf.STACK_REMOVE_EXCESS_TRANSPORTER_AT_FACTORY,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})
		} else if (store.context.action === rf.ACT_REMOVE_EXCESS_TRANSPORTERS_FOR_DONKEY) {
			store.context.possibleDonkeyReproductionData[store.context.selectedDonkeyIdxToStoreTransporterRemoveal][2] = stack.getTransIDtoUse(transObj)
			store.context.possibleDonkeyReproductionData[store.context.selectedDonkeyIdxToStoreTransporterRemoveal][3] = [...oldLocation]

			store.context.selectedDonkeyIdxToStoreTransporterRemoveal = -1
		}
		context.resetContextAndHighlights()
		highlight.updateAllHighlightsForTransporterMode()
		return
	}
	let transporterObj = model.getTransporterByID(transporterID)
	if (loc.isAnyHexLocation(transporterObj.location)) store.mapData.zoomData.hexID = transporterObj.location[1]

	// Planes & Aeroports: clicking the plane in flight lands it where it is
	if (transporterObj.type === rf.PLANE && store.context.planeInFlight) {
		landPlane(transporterObj)
		return
	}

	// Firstly, if the current transporter is NOT highlighted,
	// ASSUME you want to select it for TM. So reset store.context.selectedTransporterIDforTM to -1
	if (!store.context.transporterIDsToHighlight.includes(transporterID)) {
		store.context.selectedTransporterIDforTM = -1
	}

	// If there is no transporter selected, select a transport
	if (store.context.selectedTransporterIDforTM === -1) {
		context.resetContextAndHighlights()
		store.context.selectedTransporterIDforTM = transporterID
		store.context.planeModeSelectionActive = false
		store.context.planeInFlight = false
		highlight.updateAllHighlightsForTransporterMode()
		return
	}

	// If a non-plane transporter is clicked while plane bubbles are showing, reset plane state
	if (transporterObj.type !== rf.PLANE && store.context.planeModeSelectionActive) {
		store.context.planeModeSelectionActive = false
		store.context.planeInFlight = false
		store.context.selectedPlaneMode = -1
	}

	// So now we know we are in TM with a selected transporter already
	// If another transporter is selected, that is on a hex, then it must be a loading action
	if (loc.isAnyHexLocation(transporterObj.location) && [rf.ACT_TM_SELECT_PICKUP_DROP_MOVE, rf.ACT_TM_BUILD_SELECT_BRIDGE_ROAD_WALL_BUILDING_RES_PICKUP_DROP].includes(store.context.action)) {
		store.context.action = rf.ACT_TM_DECIDE_ON_TRANSPORTER_PICKUP_OR_SELECT
		store.context.selectedTransporterIDforPickupOrSelection = transporterID
		return
	}

	// If another transporter is selected, that is on a transporter, then it must be an unloading action
	if (loc.getLocationType(transporterObj.location) === rf.LOCATION_TRANSPORTER && store.context.action === rf.ACT_TM_SELECT_PICKUP_DROP_MOVE) {
		// If this has just been picked up, just drop it in it's old location
		if (transporterObj.justPickedUpFromLocation.length > 0) {
			// Don't store the stack - this is basically a shortcut undo
			// For consistency, create the stack, but it will always trigger a cancel out
			const compressedPickedUpLocation = stack.compressLocation(transporterObj.justPickedUpFromLocation)
			const mainTransObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
			const carriedTransObj = model.getTransporterByID(transporterID)
			let stackAction = [rf.STACK_DROP_TRANSPORTER_JUST_PICKED_UP, stack.getTransIDtoUse(mainTransObj), stack.getTransIDtoUse(carriedTransObj), [...compressedPickedUpLocation]]
			stack.addItemToStack({
				action: rf.STACK_DROP_TRANSPORTER_JUST_PICKED_UP,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})

			transporterObj.location = [...transporterObj.justPickedUpFromLocation]
			transporterObj.justPickedUpFromLocation.splice(0)
			//sortTransporters(transporterObj.id)
			highlight.updateAllHighlightsForTransporterMode()
			return
		}

		let carryingTransporterObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
		let carriedTransporterObj = transporterObj

		// Where can the carried transporter go from the carrier's current location?
		// Planes get land buckets only (from a river/dock carrier this is the shores, so the
		// player picks a shore; a fully bridged hex has one merged bucket and no choice).
		const validDropBucketLocations = getValidDropLocationsForCarriedTransporter(carryingTransporterObj, carriedTransporterObj)
		if (validDropBucketLocations.length === 0) return

		if (validDropBucketLocations.length === 1) {
			const hexID = validDropBucketLocations[0][1]

			let finalDropLocationFull = []
			if (rf.LAND_TRANSPORTERS.includes(carriedTransporterObj.type) || carriedTransporterObj.type === rf.EXHIBITION_TRANSPORTER || carriedTransporterObj.type === rf.PLANE) {
				// A plane dropped from a sea carrier goes onto a sea stop, otherwise onto land
				const dropHexObj = model.getHexByID(hexID)
				if (carriedTransporterObj.type === rf.PLANE && rf.TERR_ACTS_LIKE_WATER.includes(dropHexObj.currentTerrain)) {
					const vertex = loc.getSeaVertexForNewTransporterFromHexIDandBucketID(hexID, validDropBucketLocations[0][2])
					finalDropLocationFull = [rf.LOCATION_SEA_VERTEX, hexID, vertex]
				} else {
					const vertex = loc.getLandVertexForNewTransporterFromHexIDandBucketID(hexID, validDropBucketLocations[0][2])
					finalDropLocationFull = [rf.LOCATION_LAND_VERTEX, hexID, vertex]
				}
			} else {
				// Dropping on sea hex
				if (loc.isBucketLocation(validDropBucketLocations[0])) {
					const vertex = loc.getSeaVertexForNewTransporterFromHexIDandBucketID(hexID, validDropBucketLocations[0][2])
					finalDropLocationFull = [rf.LOCATION_SEA_VERTEX, hexID, vertex]
				}
				// Drop on river
				else if (loc.isRiverBucketLocation(validDropBucketLocations[0])) {
					const vertex = loc.getRiverVertexForNewTransporterFromHexIDandBucketID(hexID, validDropBucketLocations[0][2])

					finalDropLocationFull = [rf.LOCATION_RIVER_VERTEX, hexID, vertex]
				}
				// Drop on dock
				else if (loc.isDockedLocation(validDropBucketLocations[0])) {
					finalDropLocationFull = loc.getVisualLocationFromBucketLocation(validDropBucketLocations[0])
				}
			}
			// create the stack
			const compressedDropLocation = stack.compressLocation(finalDropLocationFull)
			const mainTransObj = model.getTransporterByID(store.context.selectedTransporterIDforTM)
			const carriedTransObj = model.getTransporterByID(transporterID)
			let stackAction = [rf.STACK_DROP_TRANSPORTER, stack.getTransIDtoUse(mainTransObj), stack.getTransIDtoUse(carriedTransObj), [...compressedDropLocation]]
			stack.addItemToStack({
				action: rf.STACK_DROP_TRANSPORTER,
				historyEntry: stackAction,
				playerIndex: controller.currentPlayerIndex(),
			})

			dropTransporterOnLocation_core(transporterObj.id, finalDropLocationFull)
			triggerExhibitionOnDrop(transporterObj)

			highlight.updateAllHighlightsForTransporterMode()
			return
		} else {
			store.context.action = rf.ACT_TM_ANY_PHASE_DROP_RES_OR_TRANSPORT
			store.context.transporterIDbeingDropped = transporterObj.id
			// If there are multiple
			highlight.highlightLocations(validDropBucketLocations)
			return
		}
	}

	// Check if this is a goodse load/folllow decision
	if (store.context.action === rf.ACT_TM_CHOOSE_GOOSE_LOCATION && store.context.selectedTransporterIDforTM === transporterObj.id) {
		// Load the resource onto the transporter
		let resID = store.context.gooseID
		// Load the resource onto the transporter
		const resObj = model.getResByID(resID)
		const compressedOldResLocationUsed = stack.compressLocation(resObj.location)
		pickupRes_core(transporterObj.id, resID)
		// create the stack
		let stackAction = [rf.STACK_STRICT_PICKUP_RES, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedOldResLocationUsed]]
		stack.addItemToStack({
			action: rf.STACK_STRICT_PICKUP_RES,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})

		context.resetContextAndHighlights()
		store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
		store.context.selectedTransporterIDforTM = transporterObj.id
		highlight.updateAllHighlightsForTransporterMode()
		context.createUndoPoint()
		return
	}
}

export function loadTransporterOntoTransporter_core(mainTransporterID, transporterToLoadID) {
	const transporterToLoadObj = model.getTransporterByID(transporterToLoadID)
	transporterToLoadObj.justPickedUpFromLocation = [...transporterToLoadObj.location]
	transporterToLoadObj.location = loc.setTransporterLocation(mainTransporterID)
}

export function clickedGooseArea(transporterID, gooseID) {
	const store = useModelStore()
	if (store.context.action === rf.ACT_TM_CHOOSE_GOOSE_LOCATION) {
		let transporterObj = model.getTransporterByID(transporterID)
		let resObj = model.getResByID(gooseID)
		resObj.location = loc.setFollowerLocation(transporterObj.id)

		// create the stack
		const compressedTransporterLocation = stack.compressLocation(transporterObj.location)

		let stackAction = [rf.STACK_PICKUP_RES_TO_FOLLOW, stack.getTransIDtoUse(transporterObj), [stack.getResIDtoUse(resObj)], [...compressedTransporterLocation]]
		stack.addItemToStack({
			action: rf.STACK_PICKUP_RES_TO_FOLLOW,
			historyEntry: stackAction,
			playerIndex: controller.currentPlayerIndex(),
		})

		context.resetContextAndHighlights()
		store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
		store.context.selectedTransporterIDforTM = transporterID
		highlight.updateAllHighlightsForTransporterMode()
		context.createUndoPoint()
		return
	}
}

export function doesBucketHaveAccessToResources(hexID, bucketID, resArr, returnIDs) {
	//const hex = model.getHexByID(hexID)
	//const locations = util
	//	.indexArray(hex.nodeVertexDefinitions.length)
	//	.filter((i) => hex.bucketIdsCurrent[hex.nodeBucketIds[i]] === bucketID)
	//	.map((i) => loc.setLandVertexLocation(hexID, i))
	if (!bucketID && bucketID !== 0) rf.doAdminAlrt(`dbhatr error: h-${hexID} b-${bucketID} rArr-${resArr} retI=${returnIDs}`)
	const locations = loc.getEligibleLocationsForInteractionWithinHexFromSingleLocation([rf.LOCATION_BUCKET, hexID, bucketID], false, "dbhatr")
	const allResources = model.getAllInGameResources().sort((a, b) => a.id - b.id)
	let foundResIDs = []
	for (let i = 0; i < resArr.length; i++) {
		let resFound = false
		for (let j = 0; j < allResources.length; j++) {
			let resObj = allResources[j]
			if (!foundResIDs.includes(resObj.id) && util.includesArray(locations, resObj.location) && resObj.type === resArr[i]) {
				foundResIDs.push(resObj.id)
				resFound = true
				break
			}
		}
		if (!resFound) {
			if (returnIDs) return foundResIDs
			else return false
		}
	}

	if (returnIDs) return foundResIDs
	return true
}

// THIS IS ALLOWED TO USE store.RATIO AS IT GETS A FINAL XY POSITION
// transporterID is optional - if provided, used to determine unique offset when multiple transporters share a docked location
export function getTransporterPositionFromLocation(inputLocation, transporterStats, transporterID) {
	const store = useModelStore()
	const locationType = loc.getLocationType(inputLocation)

	if (locationType === rf.LOCATION_TRANSPORTER) {
		const holdingTransporterObj = model.getTransporterByID(inputLocation[1])
		//if (util.arraysEqual(holdingTransporterObj.rawTransporterXY, [0, 0])) rf.doAdminAlrt("Zero array found")
		//return holdingTransporterObj.rawTransporterXY
		const transporterStats2 = rf.getTransporterStats(holdingTransporterObj.type)
		return getTransporterPositionFromLocation(holdingTransporterObj.location, transporterStats2, transporterID)
	}

	const hexId = inputLocation[1]
	const hexObj = model.getHexByID(hexId, "Map")
	const imgWidth = transporterStats.width * store.RATIO
	const imgHeight = transporterStats.height * store.RATIO

	let pt = [0, 0]
	if (loc.isRiverVertexLocation(inputLocation)) {
		const vertex = inputLocation[2]
		pt = vec.scaleBy(store.RATIO, hexObj.riverVertices[vertex])
	}
	if (loc.isNonRiverVertexLocation(inputLocation)) {
		const vertex = inputLocation[2]
		// Polder hexes use uniformPlains (7 vertices 0-6); sea vertices 7-12 map to side nodes 1-6
		if (hexObj.vertices && hexObj.vertices[vertex]) {
			pt = vec.scaleBy(store.RATIO, hexObj.vertices[vertex])
		} else if (hexObj.vertices && hexObj.vertices[vertex - 6]) {
			pt = vec.scaleBy(store.RATIO, hexObj.vertices[vertex - 6])
		} else {
			pt = vec.scaleBy(store.RATIO, [0, 0])
		}
	} else if (locationType === rf.LOCATION_DOCKED) {
		// Check for multiple transporters at same docked location and offset them
		// Calculate position based on offset stored in location[4]
		const side = inputLocation[2]
		const bank = inputLocation[3]
		const dockedOffset = inputLocation[4] ?? rf.DOCKED_OFFSET_NONE
		const midPoint = store.MID_POINTS_POINTY[side]
		const offset = bank === rf.BANK_NONE ? midPoint : bank === rf.BANK_LEFT ? store.VERTICES_POINTY_EXT[side] : store.VERTICES_POINTY_EXT[(side + 1) % 6]
		const centerPt = vec.scaleBy(0.5 * store.RATIO, vec.sum(midPoint, offset))

		// Apply offset if specified
		if (dockedOffset !== rf.DOCKED_OFFSET_NONE) {
			const leftVertex = store.VERTICES_POINTY_EXT[side]
			const rightVertex = store.VERTICES_POINTY_EXT[(side + 1) % 6]
			const sideDirection = vec.subtract(rightVertex, leftVertex)
			// Use larger offset when no bank
			const offsetMultiplier = bank === rf.BANK_NONE ? store.RATIO / 3 : store.RATIO / 6
			const sideOffset = vec.scaleBy(offsetMultiplier, sideDirection)

			if (dockedOffset === rf.DOCKED_OFFSET_CW) {
				pt = vec.sum(centerPt, sideOffset)
			} else if (dockedOffset === rf.DOCKED_OFFSET_ACW) {
				pt = vec.subtract(centerPt, sideOffset)
			} else {
				pt = centerPt
			}
		} else {
			pt = centerPt
		}
	}
	// Now it is the correct local point. So before moving over the whole map, rotate it relative to local 0,0 if in flat
	if (store.hexStyle === rf.FLAT) {
		const angle = Math.PI / 6 // 30 degrees in radians
		const cosA = Math.cos(angle)
		const sinA = Math.sin(angle)

		const [x, y] = pt
		pt = [x * cosA - y * sinA, x * sinA + y * cosA]
	}

	let temp = vec.subtract(vec.sum(hexObj.rawXY, pt), vec.scaleBy(0.5, [imgWidth, imgHeight]))

	return temp
}

// KEEP THIS FUNCTOIN - it moves the transporter to the top, ie paints it FIRST if something was loaded on to it
/*function sortTransporters(transporterID) {
    if (!transporterID && transporterID !== 0) return // Avoid mutations for invalid IDs
    const index = store.ALL_TRANSPORTERS.findIndex((t) => t.id === transporterID)
    if (index === -1 || index === store.ALL_TRANSPORTERS.length - 1) return // No action if not found or already last
    // AVOID THIS? MIGHT CAUSE SNAP POSITIONING. INSTEAD, MAYBE COMPUTE TRANS DISPLAY?
    store.ALL_TRANSPORTERS.push(store.ALL_TRANSPORTERS.splice(index, 1)[0])
}*/
