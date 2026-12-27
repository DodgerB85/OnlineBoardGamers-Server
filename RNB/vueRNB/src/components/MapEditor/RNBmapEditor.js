/**MAP CODES:
 * ST: 1 - Set style to FLAT top
 * HM: Home marker locations
 * EH: Solo exhibition home locations
 * CR: Custom Rules
 * TN: [x1, y1, x2, y2, lane] - train track lanes
 * RS: [res idx's already researched]
 * RX: [res on map]
 * BX: [bldgs on map]
 * TX: [transp on map]
 * BR: [[hexID, nodeA, nodeB]] - pre-built bridges
 * RD: [[[fromHex, fromBucket?], [toHex, toBucket?]]] - pre-built roads
 * PL: same as RD - pre-built power lines
 * TL: Solo custom turn limit
 *
 */

import { useModelStore } from "../../stores/RNBstore.js"
import * as rf from "../../js/RNBreference.js"
import * as context from "../../js/RNBcontext.js"
import * as util from "../../js/RNButil.js"
import * as model from "../../js/RNBmodel.js"
import * as map from "../../js/RNBmap.js"
import * as loc from "../../js/RNBlocation.js"
import * as stack from "../../js/RNBstack.js"
import * as funcs from "../../js/RNBfuncs.js"
import { computedHexes } from "../../js/RNBcomputes.js"
import i18n from "../../i18n"

export function clickedHighlight(entry) {
	const store = useModelStore()
	if (store.context.action === rf.ACT_MAP_EDITOR_EDIT_TRAIN_TRACKS) {
		clickedTrainTrackArea(entry)
		return
	}
	if (store.context.action === rf.ACT_ADMIN_ADD_RES) {
		addScenarioResource(entry)
		return
	}
	if (store.context.action === rf.ACT_ADMIN_ADD_BLDG) {
		addScenarioBuilding(entry)
		return
	}
	if (store.context.action === rf.ACT_ADMIN_ADD_TRANSPORTER) {
		addScenarioTransporter(entry)
		return
	}
	if (store.context.action === rf.ACT_BUILD_ROAD) {
		clickedScenarioRoadOrPowerLine(entry, "RD", map.allLandVertexBucketsWithoutRoadsAdjacentTo, map.addRoadToMap_core)
		return
	}
	if (store.context.action === rf.ACT_ADMIN_ADD_POWER_LINE) {
		clickedScenarioRoadOrPowerLine(entry, "PL", map.allVertexBucketsWithoutPowerLinesAdjacentTo, map.addPowerLineToMap_core)
		return
	}
	const hexID = entry[0]
	const bucketIds = entry[1]
	if (store.context.action === rf.ACT_MAP_EDITOR_ADD_EXHIBITION_HOME) {
		model.addExhibitionHomeMarker([rf.LOCATION_BUCKET, hexID, bucketIds[0]])
		context.resetContextAndHighlights()
		return
	}
	if (store.context.action === rf.ACT_MAP_EDITOR_ADD_HOME_MARKER) {
		let bucketID = bucketIds[0]
		// We need any vertex in this bucketID
		const homeLoc = [rf.LOCATION_BUCKET, hexID, bucketID]
		store.ALL_HOME_MARKERS.push({
			ownerIndex: -1,
			colour: rf.GREEN,
			location: [...homeLoc],
		})
		context.resetContextAndHighlights()
		return
	}

	if (store.context.action === rf.ACT_MAP_EDITOR_REMOVE_HOME_MARKER) {
		const hexID = entry[0]
		const bucketId = entry[1][0]

		// Find and remove the home marker at this location
		const markerIndex = store.ALL_HOME_MARKERS.findIndex((marker) => marker.location[1] === hexID && marker.location[2] === bucketId)

		if (markerIndex !== -1) {
			store.ALL_HOME_MARKERS.splice(markerIndex, 1)
			context.resetContextAndHighlights()
			store.context.action = rf.ACT_NONE
		}
	}
}

export function setupAddHomeMarker(forExhibition = false) {
	const store = useModelStore()
	const action = forExhibition ? rf.ACT_MAP_EDITOR_ADD_EXHIBITION_HOME : rf.ACT_MAP_EDITOR_ADD_HOME_MARKER
	if (store.context.action === action) {
		context.resetContextAndHighlights()
		store.context.action = rf.ACT_NONE
		return
	}

	context.resetContextAndHighlights()

	for (let i = 0; i < store.mapData.hexData.length; i++) {
		const hex = store.mapData.hexData[i]
		const hexID = hex.hexID
		if (store.ALL_HOME_MARKERS.some((marker) => marker.location[1] === hexID)) continue
		if (hex.baseTerrain === rf.TERR_VOID) continue
		if (forExhibition && hex.baseTerrain === rf.TERR_SEA) continue

		for (const bucketId of util.uniqueOnly(hex.bucketIdsCurrent)) {
			context.addHexPieceToHighlight([hexID, model.hexCurrentBucketToInitial(hexID, bucketId)])
		}
	}
	store.context.action = action
}

export function setupRemoveHomeMarker() {
	const store = useModelStore()
	if (store.context.action === rf.ACT_MAP_EDITOR_REMOVE_HOME_MARKER) {
		context.resetContextAndHighlights()
		store.context.action = rf.ACT_NONE
		return
	}

	context.resetContextAndHighlights()

	// Highlight areas that have home markers
	for (let i = 0; i < store.ALL_HOME_MARKERS.length; i++) {
		const marker = store.ALL_HOME_MARKERS[i]
		const hexID = marker.location[1]
		const bucketId = marker.location[2]

		// Add the hex piece to highlight for each home marker location
		context.addHexPieceToHighlight([hexID, [bucketId]])
	}
	store.context.action = rf.ACT_MAP_EDITOR_REMOVE_HOME_MARKER
}

export function setupTrainTrackEditing() {
	const store = useModelStore()
	if (store.context.action === rf.ACT_MAP_EDITOR_EDIT_TRAIN_TRACKS) {
		context.resetContextAndHighlights()
		return
	}

	context.resetContextAndHighlights()

	// First click picks the FROM area; each following click extends the chain
	store.context.action = rf.ACT_MAP_EDITOR_EDIT_TRAIN_TRACKS
	for (const hex of store.mapData.hexData) {
		if (!rf.TERR_ANY.includes(hex.currentTerrain)) continue
		for (const bucketId of hex.bucketIdsInitial) {
			context.addHexPieceToHighlight([hex.hexID, [bucketId]])
		}
	}
}

export function clickedTrainTrackArea(entry) {
	const store = useModelStore()
	if (store.context.action !== rf.ACT_MAP_EDITOR_EDIT_TRAIN_TRACKS) return
	const chain = store.context.newTrainTrackInfo
	if (chain.length === 0) {
		chain.push([entry[0], [...entry[1]]])
	} else {
		const from = chain[0]
		const built = map.addTrainTrackToMap_core([from[0], from[1][0]], [entry[0], entry[1][0]])
		if (!built) return
		// The clicked area becomes the FROM for the next segment
		chain.splice(0)
		chain.push([entry[0], [...entry[1]]])
	}
	context.clearAllHighlights()
	context.setHexPiecesToHighlight(map.allVertexBucketsWithoutTrainTracksAdjacentTo(entry[0], entry[1]))
}

/*** SCENARIO ELEMENTS (goods, buildings, transporters, bridges, roads, power lines) */

function scenarioSetupArray(key) {
	const store = useModelStore()
	if (!Array.isArray(store.mapData.setupData[key])) store.mapData.setupData[key] = []
	return store.mapData.setupData[key]
}

function highlightAllScenarioBuckets(forRoadsOnly) {
	const store = useModelStore()
	for (const hex of store.mapData.hexData) {
		if (forRoadsOnly && !rf.TERR_ANY_LAND.includes(hex.currentTerrain)) continue
		for (const bucketId of hex.bucketIdsInitial) context.addHexPieceToHighlight([hex.hexID, [bucketId]])
	}
}

function toggleScenarioTool(action) {
	const store = useModelStore()
	if (store.context.action === action) {
		context.resetContextAndHighlights()
		store.context.action = rf.ACT_NONE
		return
	}
	context.resetContextAndHighlights()
	store.context.action = action
}

function addScenarioResource(entry) {
	const store = useModelStore()
	const bucketLocation = [rf.LOCATION_BUCKET, entry[0], entry[1][0]]
	model.addResourceToGame_core(store.adminCheatMoveData.selectedRes, bucketLocation, 9)
	scenarioSetupArray("RX").push([store.adminCheatMoveData.selectedRes, stack.compressLocation(bucketLocation)])
}

function addScenarioBuilding(entry) {
	const store = useModelStore()
	const bucketLocation = [rf.LOCATION_BUCKET, entry[0], entry[1][0]]
	map.addBuildingToMap_core(store.adminCheatMoveData.selectedBldg, bucketLocation, false, -1, -1, 9)
	scenarioSetupArray("BX").push([store.adminCheatMoveData.selectedBldg, stack.compressLocation(bucketLocation)])
}

function addScenarioTransporter(entry) {
	const store = useModelStore()
	const playerIndex = store.adminCheatMoveData.selectedTransportPlayerIndex
	if (!store.players[playerIndex]) return
	const bucketLocation = [rf.LOCATION_BUCKET, entry[0], entry[1][0]]
	model.addTransporterToGame(playerIndex, store.adminCheatMoveData.selectedTransporter, bucketLocation, true)
	scenarioSetupArray("TX").push([playerIndex, store.adminCheatMoveData.selectedTransporter, stack.compressLocation(bucketLocation)])
}

function clickedScenarioRoadOrPowerLine(entry, key, getAdjacentBuckets, addFunction) {
	const store = useModelStore()
	if (store.context.newRoadInfo.length === 0) {
		store.context.newRoadInfo = [entry]
		context.setHexPiecesToHighlight(getAdjacentBuckets(entry[0], entry[1]))
		return
	}
	const fromEntry = store.context.newRoadInfo[0]
	const fromBucket = fromEntry[1][0]
	const toBucket = entry[1][0]
	if (fromEntry[0] === entry[0] && fromBucket === toBucket) return
	addFunction([fromEntry[0], fromBucket], [entry[0], toBucket], -1, false)
	scenarioSetupArray(key).push([[fromEntry[0], fromBucket], [entry[0], toBucket]].map(([hexID, bucketId]) => stack.compressLocation([rf.LOCATION_BUCKET, hexID, bucketId])))
	// Ready to draw the next segment
	store.context.newRoadInfo = []
	context.clearAllHighlights()
	highlightAllScenarioBuckets(key === "RD")
}

function fillScenarioBridgeOptions() {
	const store = useModelStore()
	const eligibleBridges = []
	for (const hex of store.mapData.hexData) {
		for (const bridge of hex.bridges) {
			if (!util.includesArray(hex.builtBridges, bridge)) eligibleBridges.push([hex.hexID, [...bridge]])
		}
	}
	store.context.eligibleBridgesToBuild = eligibleBridges
}

export function setupAddScenarioResource() {
	const store = useModelStore()
	toggleScenarioTool(rf.ACT_ADMIN_ADD_RES)
	if (store.context.action === rf.ACT_ADMIN_ADD_RES) highlightAllScenarioBuckets(false)
}

export function setupAddScenarioBuilding() {
	const store = useModelStore()
	toggleScenarioTool(rf.ACT_ADMIN_ADD_BLDG)
	if (store.context.action === rf.ACT_ADMIN_ADD_BLDG) highlightAllScenarioBuckets(false)
}

export function setupAddScenarioTransporter() {
	const store = useModelStore()
	toggleScenarioTool(rf.ACT_ADMIN_ADD_TRANSPORTER)
	if (store.context.action === rf.ACT_ADMIN_ADD_TRANSPORTER) highlightAllScenarioBuckets(false)
}

export function setupAddScenarioRoad() {
	toggleScenarioTool(rf.ACT_BUILD_ROAD)
	const store = useModelStore()
	if (store.context.action === rf.ACT_BUILD_ROAD) {
		store.context.newRoadInfo = []
		highlightAllScenarioBuckets(true)
	}
}

export function setupAddScenarioPowerLine() {
	toggleScenarioTool(rf.ACT_ADMIN_ADD_POWER_LINE)
	const store = useModelStore()
	if (store.context.action === rf.ACT_ADMIN_ADD_POWER_LINE) {
		store.context.newRoadInfo = []
		highlightAllScenarioBuckets(false)
	}
}

export function setupAddScenarioBridge() {
	const store = useModelStore()
	if (store.context.action === rf.ACT_BUILD_BRIDGE) {
		context.resetContextAndHighlights()
		store.context.action = rf.ACT_NONE
		store.context.eligibleBridgesToBuild.splice(0)
		return
	}
	context.resetContextAndHighlights()
	store.context.action = rf.ACT_BUILD_BRIDGE
	fillScenarioBridgeOptions()
}

export function clickedScenarioBridge(entry) {
	const store = useModelStore()
	if (store.context.action !== rf.ACT_BUILD_BRIDGE) return
	map.addBridgeToMap_core(entry[0], -1, entry[1], false)
	scenarioSetupArray("BR").push([entry[0], entry[1][0], entry[1][1]])
	// Ready to draw the next bridge
	fillScenarioBridgeOptions()
}

/*** ERASE SCENARIO ELEMENTS */

function isErasing(type) {
	const store = useModelStore()
	return store.context.action === rf.ACT_MAP_EDITOR_ERASE && store.context.mapEditorEraseType === type
}

function removeSetupEntry(key, predicate, fallbackPredicate = null) {
	const store = useModelStore()
	const entries = store.mapData.setupData[key]
	if (!Array.isArray(entries)) return
	let index = entries.findIndex(predicate)
	if (index === -1 && fallbackPredicate) index = entries.findIndex(fallbackPredicate)
	if (index !== -1) entries.splice(index, 1)
	if (entries.length === 0) delete store.mapData.setupData[key]
}

function bucketKeyForLocation(location) {
	if (loc.isBucketLocation(location)) return [location[1], location[2]]
	if (loc.isLandVertexLocation(location) || loc.isSeaVertexLocation(location)) {
		const bucketLocation = loc.getBucketLocationFromVertexLocation(location)
		return [bucketLocation[1], bucketLocation[2]]
	}
	return [location[1], null]
}

function sameBucketLocation(a, b) {
	const ka = bucketKeyForLocation(a)
	const kb = bucketKeyForLocation(b)
	return ka[0] === kb[0] && (ka[1] === null || kb[1] === null || ka[1] === kb[1])
}

function endpointMatchesLocation(decodedLocation, endpoint) {
	return decodedLocation[1] === endpoint[0] && decodedLocation[2] === endpoint[1]
}

function edgeLaneBucketPair(edge, lane, key) {
	if (!edge[key] || !edge[key][lane]) return null
	const laneCount = edge[key].length
	const pair = []
	for (let j = 0; j < 2; j++) {
		const hex = model.getHexByID(edge.edgeHexIDs[j])
		if (!hex) return null
		const side = edge.joiningSides[j]
		let node
		if (laneCount === 1) node = hex.sideNodeIds[side]
		else if (hex.hexTerrainID === rf.CITY) node = map.cityBankNodeForEdgeSlot(hex, side, edge, lane)
		else node = hex.cornerNodeIds[side][(lane + j) % 2]
		if (node === undefined || node < 0) return null
		pair.push([hex.hexID, hex.bucketIdsInitial[hex.nodeBucketIds[node]]])
	}
	return pair
}

export function refreshEraseHighlights() {
	const store = useModelStore()
	if (store.context.action !== rf.ACT_MAP_EDITOR_ERASE) return
	context.clearAllHighlights()
	const type = store.context.mapEditorEraseType
	if (type === "goods") store.context.resourceIDsToHighlight.push(...model.getAllInGameResources().map((r) => r.id))
	else if (type === "buildings") store.context.buildingIDsToHighlight.push(...model.getAllInGameBuildings().map((b) => b.id))
	else if (type === "transporters") store.context.transporterIDsToHighlight.push(...model.getAllInGameTransporters().map((t) => t.id))
}

export function setupEraseScenarioElement() {
	const store = useModelStore()
	if (store.context.action === rf.ACT_MAP_EDITOR_ERASE) {
		context.resetContextAndHighlights()
		return
	}
	context.resetContextAndHighlights()
	store.context.action = rf.ACT_MAP_EDITOR_ERASE
	refreshEraseHighlights()
}

export function eraseResource(resID) {
	if (!isErasing("goods")) return
	const store = useModelStore()
	const resObj = model.getResByID(resID)
	if (!resObj || resObj.location[0] === rf.LOCATION_OOB) return
	const oldLocation = [...resObj.location]
	const oldType = resObj.type
	resObj.location = loc.setOOBlocation()
	removeSetupEntry(
		"RX",
		(entry) => entry[0] === oldType && sameBucketLocation(stack.decompressLocation(entry[1]), oldLocation),
		(entry) => entry[0] === oldType && stack.decompressLocation(entry[1])[1] === oldLocation[1]
	)
	refreshEraseHighlights()
}

export function eraseBuilding(buildingID) {
	if (!isErasing("buildings")) return
	const building = model.getBuildingByID(buildingID)
	if (!building || building.location[0] === rf.LOCATION_OOB) return
	const oldLocation = [...building.location]
	const oldType = building.type
	model.removeBuildingByID(buildingID)
	removeSetupEntry(
		"BX",
		(entry) => entry[0] === oldType && sameBucketLocation(stack.decompressLocation(entry[1]), oldLocation),
		(entry) => entry[0] === oldType && stack.decompressLocation(entry[1])[1] === oldLocation[1]
	)
	refreshEraseHighlights()
}

export function eraseTransporter(transporterID) {
	if (!isErasing("transporters")) return
	const transporterObj = model.getTransporterByID(transporterID)
	if (!transporterObj || transporterObj.location[0] === rf.LOCATION_OOB) return
	const oldLocation = [...transporterObj.location]
	const oldType = transporterObj.type
	const oldOwner = transporterObj.ownerIndex
	model.removeTransporterIDfromGame(transporterID)
	removeSetupEntry(
		"TX",
		(entry) => entry[0] === oldOwner && entry[1] === oldType && sameBucketLocation(stack.decompressLocation(entry[2]), oldLocation),
		(entry) => entry[0] === oldOwner && entry[1] === oldType && stack.decompressLocation(entry[2])[1] === oldLocation[1]
	)
	refreshEraseHighlights()
}

export function eraseBridge(hexID, bridgeArr) {
	if (!isErasing("bridges")) return
	if (!map.removeBridgeFromMap_core(hexID, bridgeArr)) return
	removeSetupEntry("BR", (entry) => entry[0] === hexID && util.arraysEqual([entry[1], entry[2]], bridgeArr))
}

export function eraseEdgeLane(edgeID, lane) {
	const store = useModelStore()
	const type = store.context.action === rf.ACT_MAP_EDITOR_ERASE ? store.context.mapEditorEraseType : null
	const config = {
		roads: { key: "hasRoad", setupKey: "RD", remove: map.removeRoadFromMap_core },
		powerLines: { key: "hasPowerLine", setupKey: "PL", remove: map.removePowerLineFromMap_core },
		trainTracks: { key: "hasTrainTrack", setupKey: null, remove: map.removeTrainTrackFromMap_core },
	}[type]
	if (!config) return
	const edge = store.mapData.edgeData[edgeID]
	if (!edge) return
	const pair = config.setupKey ? edgeLaneBucketPair(edge, lane, config.key) : null
	const hexIDs = [...edge.edgeHexIDs]
	if (!config.remove(edgeID, lane)) return
	if (pair) {
		removeSetupEntry(config.setupKey, (entry) => {
			const from = stack.decompressLocation(entry[0])
			const to = stack.decompressLocation(entry[1])
			return (endpointMatchesLocation(from, pair[0]) && endpointMatchesLocation(to, pair[1])) || (endpointMatchesLocation(from, pair[1]) && endpointMatchesLocation(to, pair[0]))
		})
	} else if (config.setupKey) {
		removeSetupEntry(config.setupKey, (entry) => {
			const fromHex = stack.decompressLocation(entry[0])[1]
			const toHex = stack.decompressLocation(entry[1])[1]
			return (fromHex === hexIDs[0] && toHex === hexIDs[1]) || (fromHex === hexIDs[1] && toHex === hexIDs[0])
		})
	}
}

// Hex IDs shift when the editor rebuilds the map. Re-point every stored scenario
// location at the rebuilt hex list, dropping items on hexes that no longer exist.
export function remapScenarioSetupToHexData(hexCoordByOldID, newHexData) {
	const store = useModelStore()
	const setup = store.mapData.setupData
	const newHexByCoord = new Map(newHexData.map((hex) => [hex.coord.join(","), hex]))

	function remapLocation(compressedLocation) {
		const decoded = stack.decompressLocation(compressedLocation)
		const oldCoord = hexCoordByOldID[decoded[1]]
		const newHex = oldCoord ? newHexByCoord.get(oldCoord.join(",")) : null
		if (!newHex) return null
		return stack.compressLocation([rf.LOCATION_BUCKET, newHex.hexID, decoded[2]])
	}
	function remapEntries(key, mapEntry) {
		if (!Array.isArray(setup[key])) return
		const remapped = setup[key].map(mapEntry).filter(Boolean)
		if (remapped.length > 0) setup[key] = remapped
		else delete setup[key]
	}

	remapEntries("RX", (entry) => {
		const location = remapLocation(entry[1])
		return location && [entry[0], location]
	})
	remapEntries("BX", (entry) => {
		const location = remapLocation(entry[1])
		return location && [entry[0], location, ...entry.slice(2)]
	})
	remapEntries("TX", (entry) => {
		const location = remapLocation(entry[2])
		return location && [entry[0], entry[1], location]
	})
	remapEntries("BR", (entry) => {
		const oldCoord = hexCoordByOldID[entry[0]]
		const newHex = oldCoord ? newHexByCoord.get(oldCoord.join(",")) : null
		return newHex && [newHex.hexID, entry[1], entry[2]]
	})
	for (const key of ["RD", "PL"]) {
		remapEntries(key, (entry) => {
			const from = remapLocation(entry[0])
			const to = remapLocation(entry[1])
			return from && to && [from, to]
		})
	}
}

export function compressMapForDB(playerCount) {
	const store = useModelStore()
	let res = []

	// First, get map Data
	for (let i = 0; i < store.mapData.hexData.length; i++) {
		const hex = store.mapData.hexData[i]
		if (hex.hexID !== i) rf.doAdminAlrt("Mismatch in indices\nAny other items relying on hexID will not work properly.")

		if (hex.rotation === 0) {
			res.push([hex.coord[0], hex.coord[1], hex.hexTerrainID])
		} else {
			res.push([hex.coord[0], hex.coord[1], hex.hexTerrainID, hex.rotation])
		}
	}

	// Next, define optional components as a single Object
	let additionalData = {}

	for (const marker of store.ALL_HOME_MARKERS) {
		const key = marker.ownerIndex < -1 ? "EH" : "HM"
		additionalData[key] ??= []
		additionalData[key].push(stack.compressLocation(marker.location))
	}

	// Custom Rules
	if (store.CUSTOM_RULES.length > 0) {
		additionalData.CR = [...store.CUSTOM_RULES]
	}

	// Scenario elements (compact location keys)
	for (const key of ["RX", "BX", "TX", "BR", "RD", "PL"]) {
		let entries = store.mapData.setupData[key]
		if (!entries?.length) continue
		// A transporter cannot belong to a seat the map does not have
		if (key === "TX") entries = entries.filter((entry) => entry[0] < playerCount)
		if (entries.length) additionalData[key] = JSON.parse(JSON.stringify(entries))
	}

	// Solo scenarios may set a custom turn limit (multiplayer games keep the normal end triggers)
	if (playerCount === 1 && store.mapData.setupData.TL > 0) additionalData.TL = store.mapData.setupData.TL

	// Add default style if flat
	if (store.hexStyle === rf.FLAT) {
		additionalData.ST = 1
	}

	// Train tracks
	const trainTracks = map.compressTrainTracksForMap()
	if (trainTracks.length > 0) {
		additionalData.TN = trainTracks
		// The editor's drawn track geometry, so map previews can draw it 1:1 without the routing code.
		// Per hex: [q, r, [x1, y1, x2, y2, ...]] in hex-local pointy units, circumradius = 1.
		const R = store.VERTICES_POINTY_EXT[0][1] * -1
		const r2 = (n) => Math.round((n / R) * 100) / 100
		additionalData.TP = computedHexes.value.filter((h) => h.trainTrackSegments.length).map((h) => [h.coord[0], h.coord[1], h.trainTrackSegments.flat(2).map(r2)])
	}

	// Scenario setup: recommended modules and &c Jumpstart piles
	if (store.mapData.setupData.RM?.length) additionalData.RM = [...store.mapData.setupData.RM]
	if (store.mapData.setupData.JS?.length) additionalData.JS = JSON.parse(JSON.stringify(store.mapData.setupData.JS))

	res.push(additionalData)

	return res
}

export async function replaceMapInDB(mapId, mapName, mapDescription, playerCount, isVerified) {
	const store = useModelStore()
	const mapData = compressMapForDB(playerCount)

	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		action: "replaceMap",
		mapId: mapId,
		mapData: mapData,
		mapName: mapName,
		mapDescription: mapDescription,
		playerCount: playerCount,
		isVerified: isVerified,
	}

	try {
		const response = await fetch("/RNB/replaceRNBmap/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			return false
		}
		const data = await response.json()
		store.viewSettings.showLoader = false
		if (data.success) return true

		return false
	} catch (error) {
		console.error("Error replacing map:", error)
		store.gameMessages.errorText = i18n.global.t("mapEditor.mapReplaceError")
		return false
	}
}

export async function updateMapDetailsInDB(mapId, mapName, mapDescription) {
	const store = useModelStore()
	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		mapId: mapId,
		mapName: mapName,
		mapDescription: mapDescription,
	}

	try {
		const response = await fetch("/RNB/updateRNBmapDetails/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		store.viewSettings.showLoader = false
		if (!response.ok) return false
		const data = await response.json()
		return !!data.success
	} catch (error) {
		store.viewSettings.showLoader = false
		console.error("Error updating map details:", error)
		store.gameMessages.errorText = i18n.global.t("mapEditor.mapDetailsSaveError")
		return false
	}
}

export async function saveMapToDB(mapName, mapDescription, playerCount, isVerified) {
	const store = useModelStore()
	const mapData = compressMapForDB(playerCount)

	store.viewSettings.showLoader = true

	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		action: "saveMap",

		mapData: mapData,
		mapName: mapName,
		mapDescription: mapDescription,
		playerCount: playerCount,
		isVerified: isVerified,
	}

	try {
		const response = await fetch("/RNB/saveRNBmap/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			//const errorData = await response.json() // Assuming the server returns JSON error data
			//const errorMessage = errorData.error || "Network response was not ok"
			return false
		}
		const data = await response.json()
		store.viewSettings.showLoader = false
		if (data.success) return true

		return false
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.saveError")
		return false
	}
}

export async function deleteMapFromDB(mapId) {
	let csrftoken = funcs.getCookie("csrftoken")

	let postData = {
		mapId: mapId,
	}

	try {
		const response = await fetch("/RNB/deleteRNBmap/", {
			method: "POST",
			body: JSON.stringify(postData),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			return false
		}
		const data = await response.json()
		if (data.success) return true

		return false
	} catch (error) {
		console.error("Error deleting map:", error)
		return false
	}
}
