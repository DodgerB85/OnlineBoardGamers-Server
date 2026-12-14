import * as rf from "./FCMreference"
import * as phone from "./FCMphone"
import * as map from "./FCMmap"
import * as model from "./FCMmodel"
import * as context from "./FCMcontext"
import * as controller from "./FCMcontroller"
import * as view from "./FCMview"

import { useModelStore } from "../stores/FCMstore.js"
import { usePersonalStore } from "../stores/FCMpersonal"
import i18n from "../i18n"

export const shuffle = (array) => {
	for (let i = array.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1))
		;[array[i], array[j]] = [array[j], array[i]]
	}
	return array
}

/**
 * Keep the client's seat names in step with the server. Seat index is the stable
 * identity: store.players[i] always belongs to GamePlayer seat i.
 */
export function syncSeatPlayerNames(seatPlayerNames, myName) {
	const store = useModelStore()
	const personal = usePersonalStore()
	if (Array.isArray(seatPlayerNames) && seatPlayerNames.length === store.players.length) {
		for (let i = 0; i < store.players.length; i++) {
			const newName = seatPlayerNames[i]
			if (!newName) continue
			const player = store.players[i]
			const oldName = player.name
			if (!oldName || oldName === newName) continue
			player.name = newName
			if (!player.displayName || player.displayName === oldName) player.displayName = newName
		}
	}
	if (myName) personal.name = myName
}

/** Move rows are seat-indexed; make their cached name match the current seat name. */
export function alignMoveDataNames(data) {
	const store = useModelStore()
	if (!Array.isArray(data)) return data
	for (let i = 0; i < data.length && i < store.players.length; i++) {
		if (Array.isArray(data[i]) && data[i].length > 0) data[i][0] = store.players[i].name
	}
	return data
}

export function booleanToInt(b) {
	if (b === true) {
		return 1
	} else {
		return 0
	}
}

export function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms))
}

export function decompressObjectFromDB(str) {
	let step1
	let step2
	try {
		step1 = Uint8Array.from(atob(str), (c) => c.charCodeAt(0))
		// eslint-disable-next-line no-undef
		let decompressedData = pako.ungzip(step1, { to: "string" })
		step2 = JSON.parse(decompressedData)
	} catch {
		alert(i18n.global.t("alerts.loadDecompressError"))
		return -9999
	}

	return step2

}

export function compressData(data) {
	let step1 = JSON.stringify(data)
	// eslint-disable-next-line no-undef
	let step2 = pako.gzip(step1)
	let base64Data = btoa(String.fromCharCode(...new Uint8Array(step2)))

	return base64Data
}

export function decompressData(input) {
	let compressedData = Uint8Array.from(atob(input), (c) => c.charCodeAt(0))
	// eslint-disable-next-line no-undef
	let decompressedData = pako.ungzip(compressedData, { to: "string" })
	return JSON.parse(decompressedData)
}

// get CSRF for javascript
export function getCookie(name) {
	var cookieValue = null
	if (document.cookie && document.cookie !== "") {
		var cookies = document.cookie.split(";")
		for (var i = 0; i < cookies.length; i++) {
			var cookie = cookies[i].trim()
			// Does this cookie string begin with the name we want?
			if (cookie.substring(0, name.length + 1) === name + "=") {
				cookieValue = decodeURIComponent(cookie.substring(name.length + 1))
				break
			}
		}
	}
	return cookieValue
}

export function removeItemAll(arr, value) {
	var i = 0
	while (i < arr.length) {
		if (arr[i] === value) {
			arr.splice(i, 1)
		} else {
			++i
		}
	}
	return arr
}

export function htmlEscape(str) {
	return (
		String(str)
			.replace(/&/g, "&amp;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
	)
}

export function htmlUnescape(value) {
	return String(value)
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/ZQ/g, "\n") // fix the previous notes
}

export function decompressChatData(data) {
	// NB personal.gameCreationTimestamp must already be loaded
	const personal = usePersonalStore()
	if (data.length > 0) {
		var chatArray = decompressData(data)
	} else chatArray = []
	// Update all the timings
	let currentFullTime = personal.gameCreationTimestamp
	for (let i = chatArray.length - 1; i >= 0; i--) {
		currentFullTime += chatArray[i][1]
		chatArray[i][1] = currentFullTime
	}

	chatArray.push(["WelcomeBot", personal.gameCreationTimestamp, i18n.global.t("welcome.welcomeBot")])

	return chatArray
}

export function timestampToString(timestamp) {
	var d = new Date(timestamp * 1000)
	var res = ""
	if (d.getDate() < 10) res += "0" + d.getDate() + "/"
	else res += d.getDate() + "/"
	if (d.getMonth() < 9) res += "0" + (d.getMonth() + 1) + "/"
	else res += d.getMonth() + 1 + "/"
	res += d.getFullYear() + " "
	if (d.getHours() < 10) res += "0" + d.getHours() + ":"
	else res += d.getHours() + ":"
	if (d.getMinutes() < 10) res += "0" + d.getMinutes() + ":"
	else res += d.getMinutes() + ":"
	if (d.getSeconds() < 10) res += "0" + d.getSeconds()
	else res += d.getSeconds()

	return res
}

export function simpleExportWholeFCMmodel(raw = false) {
	const store = useModelStore()
	let temp = []

	// 0 tiles
	temp.push([[...store.mapData.tiles], [...store.mapData.coords]])

	// 1 players
	temp.push(JSON.parse(JSON.stringify(store.players)))

	// 2
	temp.push(JSON.parse(JSON.stringify(store.availableMarketingCampaigns)))

	// 3
	temp.push(JSON.parse(JSON.stringify(store.availableEmployees)))

	// 4
	temp.push(JSON.parse(JSON.stringify(store.availableMilestones)))

	// 5
	temp.push(store.bank)

	// 6
	temp.push(JSON.parse(JSON.stringify(store.gameflow)))
	// 7
	temp.push(JSON.parse(JSON.stringify(store.campaigns)))

	// 8
	temp.push(JSON.parse(JSON.stringify(store.gardens)))

	// 9
	temp.push(JSON.parse(JSON.stringify(store.houses)))

	// 10
	temp.push(store.ceoLevel)

	// 11
	temp.push(JSON.parse(JSON.stringify(store.needs)))

	// 12
	temp.push(store.bankBroken)

	// 13
	// Raw replay snapshots must not alias live history: restore clears it first.
	temp.push(JSON.parse(JSON.stringify(store.history)))

	// 14
	temp.push(JSON.parse(JSON.stringify(store.freeways)))

	// 15
	temp.push(JSON.parse(JSON.stringify(store.parks)))

	// 16
	temp.push(JSON.parse(JSON.stringify(store.newRoads)))

	// 17
	temp.push(JSON.parse(JSON.stringify(store.coffeeShopMSplayers)))

	// 18
	temp.push(JSON.parse(JSON.stringify(store.firstPizzas)))

	// 19
	temp.push(JSON.parse(JSON.stringify(store.reserveCards)))

	// 20 - context
	temp.push(JSON.parse(JSON.stringify(store.context)))

	// 21 - Stadium mod
	temp.push(JSON.parse(JSON.stringify(store.stadium)))
	// 22 - Labor Market mod (only when chosen)
	if (store.startingOptions.laborMarket) temp.push(exportLaborMarketSlot())

	// 23 - Second Bailout mod
	temp.push(JSON.parse(JSON.stringify(store.bailout)))

	// 24 - Media Line mod (only when chosen)
	if (store.startingOptions.mediaLine || phone.modern()) temp.push(JSON.parse(JSON.stringify(store.mediaLine)))

	if (raw) return temp
	return compressData(temp)
}

export function exportIndexes(indexes) {
	let res = []
	for (let i = 0; i < indexes.length; i++) {
		res.push(exportIndex(indexes[i]))
	}
	return res
}

function getMapWidthAndShift() {
	const store = useModelStore()
	let mapWidthSq = 15
	if (store.players.length === 3) mapWidthSq = 20
	if (store.players.length === 4) mapWidthSq = 20
	if (store.players.length === 5) mapWidthSq = 25
	if (store.players.length === 6) mapWidthSq = 30
	let xShift = 30
	let yShift = 30
	// The SBD tile reward expands the board without Lobbyists; follow the used
	// grid or a tile added left/top exports a negative x that wraps a row on load.
	if (store.startingOptions.lobbyists || store.startingOptions.seniorBusinessDeveloper) {
		let tileWidth = map.getUsedRowCol()[1].length
		mapWidthSq = tileWidth * 5
		let firstRow = -1
		let firstCol = 999
		for (let i = 0; i < store.mapData.tiles.length; i++) {
			if (store.mapData.tiles[i] !== -1) {
				if (firstRow === -1) firstRow = Math.floor(i / 2 / store.mapData.dimensions[0])
				let Col = (i / 2) % store.mapData.dimensions[0]
				if (Col < firstCol) firstCol = Col
			}
		}
		xShift = firstCol * 5
		yShift = firstRow * 5
	}
	return { mapWidthSq, xShift, yShift }
}

export function exportIndex(index) {
	if (index === -1) return -1
	const { mapWidthSq, xShift, yShift } = getMapWidthAndShift()

	// The top left sq is ALWAYS 2580, at co-ord 30,30
	// So get the co-ord of the index
	let indexCoord = map.giveCoord(index)
	// Shift it relative to 0,0
	indexCoord[0] -= xShift
	indexCoord[1] -= yShift
	// Convert back to an index
	let exportIndex = indexCoord[1] * mapWidthSq + indexCoord[0]

	return exportIndex
}

export function importIndexes(indexes) {
	let res = []
	for (let i = 0; i < indexes.length; i++) {
		res.push(importIndex(indexes[i]))
	}
	return res
}

export function importIndex(index) {
	if (index === -1) return -1
	const { mapWidthSq, xShift, yShift } = getMapWidthAndShift()

	// Find the x,y of the index relative to 0,0
	let indexCoord = [index % mapWidthSq, Math.floor(index / mapWidthSq)]
	let importIndex = 0

	// Shift it relative to 30,30
	indexCoord[0] += xShift
	indexCoord[1] += yShift
	// Convert back to an index
	importIndex = map.giveIndex(indexCoord[0], indexCoord[1])

	return importIndex
}

export function importPlayer(inputArr) {
	const store = useModelStore()
	const newPlayer = {
		name: inputArr[0][0],
		displayName: inputArr[0][1] || inputArr[0][0],
		colour: parseInt(inputArr[1]),
		restaurants: [],
		money: inputArr[3],
		bankrupt: inputArr[3] < 0,
		employees: [...inputArr[4]],
		beach: [...inputArr[5]],
		milestones: [...inputArr[6]],
		marketers: [],
		resources: [],
		additionalCampaignArrayIndex: -1,
		additionalMarketedGood: [],
		coffeeShops: [],
		ceo: 3,
		ceoAction: rf.CEO_ACTION_HIRE_1,
		OOBpreference: 0,
	}

	// 2. Restaurants
	newPlayer.restaurants = inputArr[2].map((r) => ({
		index: r[0],
		rotation: r[1],
		open: r.length <= 2, // If length > 2, it contains the "closed" flag (0)
	}))

	// 7. Marketers (Standardized while loop for flat array parsing)
	const mData = inputArr[7]
	let mIdx = 0
	while (mIdx < mData.length) {
		const type = mData[mIdx]
		const entry = {
			marketer: type,
			campaign: mData[mIdx + 1],
		}

		if (store.startingOptions.nightShift && type === rf.MARKETING_TRAINEE) {
			entry.nightShift = mData[mIdx + 2] === 1
			mIdx += 3
		} else {
			mIdx += 2
		}
		newPlayer.marketers.push(entry)
	}

	// 8. Resources (Reconstructing from counts; arrays are trimmed on export)
	const resourceCounts = padItemCounts(inputArr[8])
	resourceCounts.forEach((count, typeIndex) => {
		for (let j = 0; j < count; j++) {
			newPlayer.resources.push(typeIndex)
		}
	})

	// Dynamic Indexing for Optional Modules
	let nextIdx = 9

	if (store.startingOptions.newMilestones) {
		const amg = inputArr[nextIdx]
		if (amg.length === 1) newPlayer.additionalMarketedGood = [6, amg[0]]
		else if (amg.length === 2) newPlayer.additionalMarketedGood = [...amg]

		nextIdx++
		newPlayer.additionalCampaignArrayIndex = inputArr[nextIdx]
		nextIdx++
	}

	if (store.startingOptions.coffee && inputArr.length > nextIdx) {
		newPlayer.coffeeShops = [...inputArr[nextIdx]]
	}

	return newPlayer
}

export function exportPlayer(playerIndex) {
	const store = useModelStore()
	const playerObj = store.players[playerIndex]
	const res = []

	// 0 - Name / Display Name
	const names = [playerObj.name]
	if (playerObj.name !== playerObj.displayName) names.push(playerObj.displayName)
	res.push(names)

	// 1 - Colour
	res.push(playerObj.colour)

	// 2 - Restaurants
	res.push(
		playerObj.restaurants.map((resto) => {
			const entry = [exportIndex(resto.index), resto.rotation]
			if (!resto.open) entry.push(0)
			return entry
		})
	)

	// 3 - Money
	res.push(playerObj.money)

	// 4 - Employees
	res.push([...playerObj.employees])

	// 5 - Beach
	res.push([...playerObj.beach])

	// 6 - Milestones
	res.push([...playerObj.milestones])

	// 7 - Marketers
	res.push(
		playerObj.marketers.flatMap((m) => {
			if (store.startingOptions.nightShift && m.marketer === rf.MARKETING_TRAINEE) {
				return [m.marketer, m.campaign, m.nightShift ? 1 : 0]
			}
			return [m.marketer, m.campaign]
		})
	)

	// 8 - Resources (Optimized counter)
	const exportResources = Array(ITEM_COUNT_LEN).fill(0)
	playerObj.resources.forEach((type) => exportResources[type]++)
	res.push(trimTrailingZeros(exportResources))

	// New Milestones Logic
	if (store.startingOptions.newMilestones) {
		// 9 - Additional Marketed Goods
		if (playerObj.additionalMarketedGood.length > 0) {
			const goods = playerObj.additionalMarketedGood
			res.push(goods[0] === 6 ? [goods[1]] : [...goods])
		} else {
			res.push([])
		}

		// 10 - Additional Campaign Index
		res.push(playerObj.additionalCampaignArrayIndex)
	}

	// 11 - Coffee Shops
	if (store.startingOptions.coffee) {
		res.push(playerObj.coffeeShops.map((idx) => exportIndex(idx)))
	}

	return res
}

// Produce-count arrays (justProduced.added, EOD produce.produced, player resources)
// live at full item length (LEMONADE..FRIED_CHICKEN) with unused items as 0.
// Trim trailing zeros for storage; pad back to full length on import.
const ITEM_COUNT_LEN = rf.FRIED_CHICKEN + 1

function trimTrailingZeros(arr) {
	let last = arr.length
	while (last > 0 && arr[last - 1] === 0) last--
	return arr.slice(0, last)
}

function padItemCounts(arr) {
	if (!Array.isArray(arr)) return Array(ITEM_COUNT_LEN).fill(0)
	while (arr.length < ITEM_COUNT_LEN) arr.push(0)
	return arr
}

/**
			Wire slots (module-dependent slots are only pushed when chosen):
			0 - map tiles (lobbyists, or a game with the SBD tile-reward milestone)
			1 - players
			2 - bank
			3 - gameflow (omitted on game over)
			4 - active marketing campaigns
			5 - gardens
			6 - houses
			7 - CEO level
			8 - needs
			9 - history
			10 - history timestamps
			11 - freeways (rural marketers)
			12 - parks (lobbyists)
			13 - new roads (lobbyists)
			14 - coffeeShopMSplayers (mid-game)
			15 - first pizzas (mid-game)
			16 - reserve cards (mid-game)
			17 - context (mid-game + includeContext)
			18 - labor market (module chosen)
			19 - stadium (module chosen)
			20 - second bailout (module chosen, claim night open, mid-game)
			21 - media line (module chosen)
	 */

// Practice-game copy: export the current replay position without any private
// simultaneous move/context data. If copying during Restructuring, put every
// card back on the beach and start from the first player with an empty
// structure, so no player's half-made choices leak into the new game.
export function exportPracticeFCMmodel() {
	const store = useModelStore()
	// A replay copy must carry only the history up to the displayed step, or the
	// new game would infer a later turn from entries that never happened in it.
	let historyCutoff
	if (store.viewSettings.showReplay) {
		historyCutoff = 0
		for (let i = 0; i <= store.replayStep && i < store.computedHistory.length; i++) {
			if (store.computedHistory[i][0] !== rf.HIST_REMOVE_HC_MS) historyCutoff++
		}
	}
	const data = decompressData(exportFCMmodel(false, false, historyCutoff))
	// The optional added-tile block shifts the players/gameflow slots.
	const mapOffset = store.startingOptions.lobbyists || store.startingOptions.seniorBusinessDeveloper ? 1 : 0
	const players = data[mapOffset]
	const flow = data[mapOffset + 2]
	const phase = flow?.[1]

	if (phase === rf.PHASE_RESTRUCTURING) {
		for (let i = 0; i < players.length; i++) {
			const player = players[i]
			const cards = [...(player[4] || []).filter((employee) => employee !== rf.BLANK_EMPLOYEE_SPACE), ...(player[5] || [])]
			player[4] = Array(store.players[i].ceoSlots || 3).fill(rf.BLANK_EMPLOYEE_SPACE)
			player[5] = cards
		}
		flow[1] = rf.PHASE_RESTRUCTURING
	}

	// A practice game is turn-ordered, so phases that are simultaneous online
	// must start from the first player in the full turn order, not the source's
	// partial simul queue (which excludes players who already submitted/preset).
	if ([rf.PHASE_RESTRUCTURING, rf.PHASE_SETUP_RESERVE, rf.PHASE_PAYDAY, rf.PHASE_CLEAN_UP].includes(flow?.[1])) {
		flow[2] = [...flow[0]]
		if (flow.length > 3) flow.splice(3)
	}

	// Salaries are already paid in a copy taken at the payday summary step.
	const history = historyCutoff === undefined ? store.history : store.history.slice(0, historyCutoff)
	const lastAction = history.length > 0 ? history[history.length - 1][0] : undefined
	if (flow?.[1] === rf.PHASE_PAYDAY && lastAction === rf.HIST_SALARY) {
		flow[1] = rf.PHASE_CLEAN_UP
	}
	// Online cleanup clears food from players without a fridge at the payday ->
	// cleanup transition; mirror that so the turn-ordered cleanup is consistent.
	if (flow?.[1] === rf.PHASE_CLEAN_UP) {
		for (let i = 0; i < players.length; i++) {
			const milestones = players[i][6] || []
			if (!milestones.includes(rf.FIRST_THROW_AWAY) && !milestones.includes(rf.FIRST_COKE_SOLD)) players[i][8] = []
		}
	}

	return { data: compressData(data), turn: store.gameflow.turn, phase: flow?.[1] ?? store.gameflow.phase }
}

export function exportFCMmodel(forGameOver, includeContext, historyCutoff) {
	const store = useModelStore()
	const temp = []

	// 0: Map - Added Tiles. The SBD mod's First-SBD-Used milestone can add a
	// tile even when the Lobbyists module is off, so either option needs the slot.
	if (store.startingOptions.lobbyists || store.startingOptions.seniorBusinessDeveloper) {
		const tiles = map.getAddedTiles(false).map((tile) => {
			// Remove rotation (index 2) if it is 0
			if (tile[2] === 0) {
				const newTile = [...tile]
				newTile.splice(2, 1)
				return newTile
			}
			return tile
		})
		temp.push(tiles)
	}

	// 1: Players
	let tempPlayers = []
	for (let i = 0; i < store.players.length; i++) {
		tempPlayers.push(JSON.parse(JSON.stringify(exportPlayer(i))))
	}
	temp.push(JSON.parse(JSON.stringify(tempPlayers)))

	// 2: Bank
	temp.push(store.bank)

	// 3: Gameflow - omitted entirely on game over
	if (!forGameOver) {
		const gf = store.gameflow
		const flowData = [[...gf.fullTurnOrder], gf.phase, [...gf.turnOrder]]
		if (gf.newTurnOrder.length > 0) flowData.push([...gf.newTurnOrder])
		temp.push(flowData)
	}

	// 4: Active Marketing Campaigns
	temp.push(
		store.campaigns.map((c) => {
			const entry = [c.number]
			// Media Line mod phone tokens (30-41) are stored like standard ones;
			// TV channels have no token, so their chosen houses are stored
			// instead: [number, good, duration, ...houses]
			if (phone.isPhone(c.number) || c.number <= 16) {
				entry.push(exportIndex(c.index), c.good)
				if (c.duration !== 9) entry.push(c.duration)
				if (rf.ROTATABLE_CAMPAIGNS.includes(c.number) && c.rotated) entry.push(6)
			} else if (rf.TV_CAMPAIGNS.includes(c.number)) {
				entry.push(c.good, c.duration, ...(c.houses || []))
			} else {
				entry.push(c.good)
				if (c.duration !== 9) entry.push(c.duration)
			}
			return entry
		})
	)

	// 5: Gardens
	temp.push(
		store.gardens.map((g) => {
			const entry = [exportIndex(g.index), g.house]
			if (g.rotated) entry.push(1)
			return entry
		})
	)

	// 6: Houses
	temp.push(
		store.houses
			.filter((h) => h.index !== -1)
			.map((h) => {
				const entry = [h.number, exportIndex(h.index)]
				const rotation = h.rotated === true ? 1 : h.rotated || 0
				if (rotation !== 0) entry.push(rotation)
				return entry
			})
	)

	// 7: CEO Level
	temp.push(store.ceoLevel)

	// 8: Needs
	temp.push(
		store.needs
			.filter((h) => h.needs != null)
			.map((h) => {
				// A moved-out house is marked by negating its number. Game-over saves
				// flatten needs to bare good numbers, so an extra marker value would
				// collide with a good (e.g. COKE = 1); a negative house number cannot.
				const entry = [h.movedOut ? -h.number : h.number]
				// Marker 2 = pending move-out (the house still eats tonight), followed
				// by the turn it was evicted on (-1 for the FC flow, which has no turn).
				if (!h.movedOut && !forGameOver && h.pendingMoveOut) entry.push(2, h.sbdEvictedTurn === undefined ? -1 : h.sbdEvictedTurn)
				const needsData = forGameOver ? h.needs.map((n) => n[0]) : h.needs
				return entry.concat(needsData)
			})
	)

	// 9 & 10: History and Timestamps
	const history = historyCutoff === undefined ? store.history : store.history.slice(0, historyCutoff)
	if (history.length > 0) {
		let tRef = history[0][2]
		const histData = [tRef]
		const timestamps = []

		history.forEach((entry) => {
			histData.push([entry[1], entry[0], entry[3]])
			const diff = entry[2] - tRef
			timestamps.push(diff)
			tRef += diff
		})
		temp.push(histData, timestamps)
	} else {
		temp.push([], [])
	}

	// 11: Freeways
	if (store.startingOptions.ruralMarketers) {
		temp.push(
			store.freeways.map((f) => {
				const entry = [exportIndex(f.index), f.sides === true ? 1 : 0]
				if (f.rotated) entry.push(1)
				return entry
			})
		)
	} 

	// 12 & 13: Parks and New Roads
	if (store.startingOptions.lobbyists) {
		// Parks
		temp.push(
			store.parks.map((p) => {
				const entry = [exportIndex(p.index), p.variety]
				if (p.variety === 0 && p.rotation !== 0) entry.push(1)
				else if (p.variety === 1 && p.rotation !== 0) entry.push(p.rotation)
				else if (p.variety === 2) {
					entry.push(p.rotation)
					if (p.flipped) entry.push(1)
				}
				return entry
			})
		)
		// Roads
		temp.push(
			store.newRoads.map((r) => {
				const entry = [exportIndex(r.index), r.variety, r.rotation]
				if (!forGameOver) entry.push(r.turnAdded)
				return entry
			})
		)
	} 

	// 14-17: Volatile Context Data
	if (!forGameOver) {
		temp.push(JSON.parse(JSON.stringify(store.coffeeShopMSplayers)))
		temp.push(JSON.parse(JSON.stringify(store.firstPizzas)))
		temp.push(JSON.parse(JSON.stringify(store.reserveCards)))
		if (includeContext) {
			const contextCopy = JSON.parse(JSON.stringify(store.context))
			contextCopy.justProduced.added = trimTrailingZeros(contextCopy.justProduced.added)
			contextCopy.endOfDaySummaryData.produce.produced = trimTrailingZeros(contextCopy.endOfDaySummaryData.produce.produced)
			temp.push(JSON.stringify(contextCopy))
		}
	}

	// 18 - Labor Market mod: chosen-module games only. Mid-game saves carry the
	// full flow state; game-over saves only need the temporary campaign owners
	// (for the board's campaign display), so they are skipped when there are none.
	if (store.startingOptions.laborMarket && (!forGameOver || Object.keys(store.laborMarket.temporaryCampaignOwners).length > 0)) {
		temp.push(exportLaborMarketSlot(forGameOver))
	}

	// 19 - Stadium mod (only when the module was chosen; shape-detected on load)
	if (store.startingOptions.stadium) temp.push(exportStadiumSlot())

	// 20 - Second Bailout mod: only while a claim night is open, and never on
	// game-over saves. Stored as [order, pool pairs, claim pairs] - flat, compact,
	// and nothing is written when the mod is chosen but no night is running.
	if (!forGameOver && store.startingOptions.secondBailout && store.bailout.pending) {
		// Object.entries stringifies the numeric keys - map them back to numbers
		temp.push([[...store.bailout.order], Object.entries(store.bailout.pool).flat().map(Number), Object.entries(store.bailout.claims).flat().map(Number)])
	}

	// Media Line mod (only when the module was chosen; shape-detected on load).
	// The draft phase happens before the module is activated, so keep the
	// revision marker while drafting; otherwise a draft reload would default
	// the game to legacy phones.
	if (store.startingOptions.mediaLine || (phone.modern() && store.gameflow.phase === rf.PHASE_SETUP_MODULES)) temp.push(exportMediaLineSlot())

	return compressData(temp)
}

// Dumpling MS CEO actions are not saved on players; rebuild them from history
function applyDumplingCeoActions() {
	const store = useModelStore()
	if (store.startingOptions.dumplings) {
		for (let i = 0; i < store.history.length; i++) {
			if (store.history[i][0] === rf.HIST_CEO_BONUS_CHOSEN) {
				let pIdx = store.history[i][1]
				store.players[pIdx].ceoAction = store.history[i][3][0]
			}
		}
	}
}

export function importFCMmodel(inputB64, forGameOver, includeContext) {
	let step1
	let step2
	try {
		step1 = Uint8Array.from(atob(inputB64), (c) => c.charCodeAt(0))
		// eslint-disable-next-line no-undef
		let decompressedData = pako.ungzip(step1, { to: "string" })
		step2 = JSON.parse(decompressedData)
	} catch {
		alert(i18n.global.t("alerts.loadDecompressError"))
		return -9999
		//step1 = LZString.decompressFromEncodedURIComponent(str);
		//step2 = JSON.parse(step1);
	}

	const inputArr = step2
	let mediaRules
	try { mediaRules = validateMediaRules(inputArr, window.initData?.playerNames?.length) } catch { return -9999 }

	const store = useModelStore()
	let IMPORT_INDEX = 0
	// Now set up internal options -- THIS JUST SETS UP THE TRUE?FALSE FLAGS
	model.setInternalStartingOptions(window.initData.startingOptions)
	store.mediaLine.rulesVersion = mediaRules.version

	// 0 - map
	store.mapData.tiles = map.expandMapToFullGrid(window.initData.startingMap, window.initData.playerNames.length)
	map.initCoords()
	let lobbyistData = []
	// Lobbyists always writes the slot; the SBD tile-reward milestone can also
	// write one without the Lobbyists module. Shape-detect so an SBD game saved
	// before this gate existed still starts at the players slot.
	if ((store.startingOptions.lobbyists || store.startingOptions.seniorBusinessDeveloper) && isLobbyistTileSlot(inputArr[IMPORT_INDEX])) {
		lobbyistData = inputArr[IMPORT_INDEX]
		IMPORT_INDEX++
		// Add in rotation 0
		for (let i = 0; i < lobbyistData.length; i++) {
			if (lobbyistData[i].length === 2) lobbyistData[i].push(0)
		}
	}

	for (let i = 0; i < lobbyistData.length; i++) {
		let idx = lobbyistData[i][0] * 2
		let tile = lobbyistData[i][1]
		let rotation = lobbyistData[i][2]
		map.addTileToMap(tile, idx, rotation)
	}
	view.setMapDisplayTiles()

	// 1? - players
	// Using .map() is more efficient than .splice() followed by a loop of .push()
	store.players.splice(0)
	store.players = inputArr[IMPORT_INDEX].map((entry) => importPlayer(entry))
	if (!forGameOver) syncSeatPlayerNames(window.initData.seatPlayerNames || window.initData.playerNames, window.initData.name)

	IMPORT_INDEX++

	// 2? - bank
	store.bank = inputArr[IMPORT_INDEX]
	IMPORT_INDEX++

	// 3? gameflow
	store.gameflow.turn = 0
	store.gameflow.fullTurnOrder.splice(0)
	for (let i = 0; i < store.players.length; i++) store.gameflow.fullTurnOrder.push(i)

	// Detect game over: if forGameOver is set, or if the gameflow section is missing from the export
	// (the export omits the gameflow section entirely on game over, so what we find here is actually
	// the campaigns array — an array of arrays, not [fullTurnOrder, phase, turnOrder, ...])
	const gfCandidate = inputArr[IMPORT_INDEX]
	const isGameFlowSection = Array.isArray(gfCandidate) && gfCandidate.length >= 3 && Array.isArray(gfCandidate[0]) && typeof gfCandidate[1] === "number" && Array.isArray(gfCandidate[2])

	if (forGameOver || !isGameFlowSection) {
		// Game over: sort highest money first
		store.gameflow.fullTurnOrder.sort((a, b) => store.players[b].money - store.players[a].money)
		store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.subphase = rf.SUBPHASE_HIRING
		store.gameflow.newTurnOrder = []
	} else {
		store.gameflow.fullTurnOrder = [...inputArr[IMPORT_INDEX][0]]
		store.gameflow.phase = inputArr[IMPORT_INDEX][1]
		store.gameflow.subphase = rf.SUBPHASE_HIRING
		store.gameflow.turnOrder = [...inputArr[IMPORT_INDEX][2]]
		store.gameflow.newTurnOrder = []
		if (inputArr[IMPORT_INDEX].length > 3) store.gameflow.newTurnOrder = [...inputArr[IMPORT_INDEX][3]]
		IMPORT_INDEX++
	}

	// Now if you aren't drafting modules, set up the rest of the player info
	// Now convert the resto / coffeeShop indices to internal indices
	// This needs to be AFTER all players have been imported, so store.players.length is correct
	if (store.gameflow.phase === rf.PHASE_SETUP_MODULES) {
		for (let i = 0; i < store.players.length; i++) store.players[i].coffeeShops.splice(0)
	}

	if (store.gameflow.phase !== rf.PHASE_SETUP_MODULES) {
		for (let i = 0; i < store.players.length; i++) {
			for (let j = 0; j < store.players[i].restaurants.length; j++) {
				store.players[i].restaurants[j].index = importIndex(store.players[i].restaurants[j].index)
			}
			for (let j = 0; j < store.players[i].coffeeShops.length; j++) {
				store.players[i].coffeeShops[j] = importIndex(store.players[i].coffeeShops[j])
			}
		}
		// Now add the player elements
		for (let i = 0; i < store.players.length; i++) {
			for (let j = 0; j < store.players[i].restaurants.length; j++) {
				map.addElement(rf.TYPE_RESTAURANT, store.players[i].colour, store.players[i].restaurants[j].index, false)
			}
			for (let j = 0; j < store.players[i].coffeeShops.length; j++) {
				map.addElement(rf.TYPE_COFFEE_SHOP, store.players[i].colour, store.players[i].coffeeShops[j], false)
			}
		}
	}

	// 4? - campaigns
	store.campaigns.splice(0)
	store.campaigns = inputArr[IMPORT_INDEX].map((c) => {
		const num = c[0]
		// Media Line mod: phone tokens use the standard layout; TV channels
		// carry [number, good, duration, ...houses] instead
		const isStandard = num <= 16 || phone.isPhone(num)
		const isTV = rf.TV_CAMPAIGNS.includes(num)

		// Create base object
		const campaign = {
			number: num,
			index: isStandard ? importIndex(c[1]) : -1,
			good: isStandard ? c[2] : c[1],
			duration: 9,
			rotated: false,
			houses: [],
		}

		if (isTV) {
			campaign.duration = c[2]
			campaign.houses = c.slice(3)
		} else if (isStandard) {
			// Handle Duration
			if (c.length > 3 && c[3] <= 5) campaign.duration = c[3]

			// Handle Rotation logic (checks index 3 or 4 for the rotation flag 6)
			if (rf.ROTATABLE_CAMPAIGNS.includes(num)) {
				campaign.rotated = c[3] === 6 || (c.length > 4 && c[4] === 6)
			}
		} else {
			// Handle Gourmet/Rural campaign duration
			if (c.length > 2) campaign.duration = c[2]
		}

		return campaign
	})

	// Update the Map UI
	for (const camp of store.campaigns) {
		if ((camp.number >= 1 && camp.number <= 16) || phone.isPhone(camp.number)) {
			map.addElement(rf.TYPE_CAMPAIGN, camp.number, camp.index, camp.rotated)
		}
	}

	IMPORT_INDEX++

	// 5? - gardens
	store.gardens.splice(0)
	store.gardens = inputArr[IMPORT_INDEX].map((garden) => {
		return {
			index: importIndex(garden[0]),
			house: garden[1],
			rotated: garden.length === 3 ? garden[2] === 1 : false,
		}
	})

	// Update the Map UI
	for (const g of store.gardens) {
		map.addElement(rf.TYPE_GARDEN, -1, g.index, g.rotated)
	}

	IMPORT_INDEX++

	// 6? - houses
	store.houses.splice(0)
	store.houses = inputArr[IMPORT_INDEX].filter((house) => house[1] !== -1) // Remove invalid indices first
		.map((house) => {
			return {
				number: house[0],
				index: importIndex(house[1]),
				rotated: house.length === 3 ? house[2] : 0,
			}
		})

	// Update the Map UI
	for (const h of store.houses) {
		map.addElement(rf.TYPE_HOUSE, h.number, h.index, h.rotated)
	}

	IMPORT_INDEX++

	// 7? - ceoLevel
	const ceoLevel = inputArr[IMPORT_INDEX]
	
	store.ceoLevel = ceoLevel
	store.players.forEach((player) => {
		player.ceoSlots = player.milestones?.includes(rf.FIRST_BURGER_SOLD) ? 4 : ceoLevel
	})

	IMPORT_INDEX++

	// 8? - needs
	store.needs = inputArr[IMPORT_INDEX].map((house) => {
		// A negative house number marks a moved-out house (current saves).
		let movedOut = house[0] < 0
		const number = movedOut ? -house[0] : house[0]
		let pendingMoveOut = false
		let sbdEvictedTurn
		let sliceStart = 1
		// Legacy mid-game saves used a bare `1` marker. It is only readable
		// mid-game: game-over saves flatten needs to bare good numbers and a
		// leading 1 is a COKE demand, not the marker.
		// Marker 2 = pending move-out, followed by the turn
		// (or -1 for the Fried Chicken pending flow, which has no turn).
		if (!movedOut && house.length > 1 && store.gameflow.phase !== rf.PHASE_GAME_OVER) {
			if (house[1] === 1) {
				movedOut = true
				sliceStart = 2
			} else if (house[1] === 2) {
				pendingMoveOut = true
				if (house.length > 2 && house[2] !== -1) sbdEvictedTurn = house[2]
				sliceStart = 3
			}
		}
		let needs = []

	if (store.gameflow.phase !== rf.PHASE_GAME_OVER) {
			// Standard Import: Extract all needs data directly
			needs = house.slice(sliceStart)
		} else {
			// Game Over Import: Convert flat goods list to [good, -1] format
			needs = house.slice(sliceStart).map((good) => [good, -1])
		}

		return {
			number,
			needs,
			...(movedOut ? { movedOut: true } : {}),
			...(pendingMoveOut ? { pendingMoveOut: true, ...(sbdEvictedTurn !== undefined ? { sbdEvictedTurn } : {}) } : {}),
		}
	})

	IMPORT_INDEX++

	// 9 & 10: History and Timestamps
	// 13[0] = refTS, 13 = hist, 14 = Relative TS
	//download(JSON.stringify(inputArr[18], null, 4), 'file.txt', 'txt') // file is filename, and txt is type of file.
	const rawHistory_old = inputArr[IMPORT_INDEX]
	const rawTimestamps_old = inputArr[IMPORT_INDEX + 1]

	let tRef = 0
	let historyIdx = 0

	// 1. Reconstruct History Objects
	store.history.splice(0)
	let tempHistory = []
	for (let i = 0; i < rawHistory_old.length; i++) {
		const entry = rawHistory_old[i]
		if (i === 0) {
			tRef = entry // Set initial timestamp reference
		} else {
			const histObj = {
				player: entry[0],
				action: entry[1],
				param: Array.isArray(entry[2]) ? entry[2] : [entry[2]],
				timestamp: 0, // Placeholder
			}

			// 2. Map the Relative Timestamp (from the next index in inputArr)
			const relativeTS = rawTimestamps_old[historyIdx] || 0
			histObj.timestamp = tRef + relativeTS

			// Update tRef for the next calculation
			tRef += relativeTS

			tempHistory.push(histObj)
			historyIdx++
		}
	}
	for (const histEntry of tempHistory) {
		store.history.push([histEntry.action, histEntry.player, histEntry.timestamp, histEntry.param])
	}

	// Move the global index forward twice (one for History, one for Timestamps)
	IMPORT_INDEX += 2

	// 11?? - freeways
	// 11: Rural Marketers (Freeways)
	if (store.startingOptions.ruralMarketers) {
		store.freeways.splice(0)
		store.freeways = inputArr[IMPORT_INDEX].map((f) => ({
			index: importIndex(f[0]),
			sides: f[1] === 1,
			rotated: f.length === 3 ? f[2] === 1 : false,
		}))

		for (const f of store.freeways) {
			map.addFreeway(f.index, f.rotated, f.sides)
		}
		IMPORT_INDEX++
	}

	// 12? & 13? Lobbyists (Parks and Roads)
	store.parks.splice(0)
	store.newRoads.splice(0)

	if (store.startingOptions.lobbyists) {
		// 12: Parks
		store.parks = inputArr[IMPORT_INDEX].map((p) => ({
			index: importIndex(p[0]),
			variety: p[1],
			rotation: p.length >= 3 ? p[2] : 0,
			flipped: p.length >= 4 ? p[3] === 1 : false,
		}))

		for (const p of store.parks) {
			const parkModel = rf.getParkModel(p.variety, p.rotation, p.flipped)
			map.addPark(p.index, parkModel)
		}
		IMPORT_INDEX++

		// 13: New Roads
		store.newRoads = inputArr[IMPORT_INDEX].map((r) => ({
			index: importIndex(r[0]),
			variety: r[1],
			rotation: r[2],
			turnAdded: !forGameOver && r.length >= 4 ? r[3] : 0,
		}))

		// Logic Note: Roads are usually added to map later once turn context is set
		IMPORT_INDEX++
	}

	if (store.gameflow.phase !== rf.PHASE_GAME_OVER) {
		// 14?? - coffeeShopMSplayers
		store.coffeeShopMSplayers.splice(0)

		Object.assign(store.coffeeShopMSplayers, inputArr[IMPORT_INDEX])
		IMPORT_INDEX++

		// 15?? - firstPizzas
		store.firstPizzas.splice(0)

		Object.assign(store.firstPizzas, inputArr[IMPORT_INDEX])
		IMPORT_INDEX++

		// 16?? - reserveCards
		store.reserveCards.splice(0)
		store.reserveCards = JSON.parse(JSON.stringify(inputArr[IMPORT_INDEX]))
		IMPORT_INDEX++

		if (includeContext) {
			// 17?? - context
			const contextData = JSON.parse(inputArr[IMPORT_INDEX])
			// Produce-count arrays were trimmed for storage; pad back to full item length
			if (contextData.justProduced) contextData.justProduced.added = padItemCounts(contextData.justProduced.added)
			if (contextData.endOfDaySummaryData?.produce) contextData.endOfDaySummaryData.produce.produced = padItemCounts(contextData.endOfDaySummaryData.produce.produced)
			// Older contexts omit the new phone action. Do not merge a previous
			// game's pending action into them; retain explicit legacy second calls.
			Object.assign(store.context, { phoneGroupAction: null, mediaLineSecondCall: false }, contextData)
			IMPORT_INDEX++
		} else context.resetContext()
	} else {
		store.coffeeShopMSplayers.splice(0)
		store.firstPizzas.splice(0)
		// reserveCards aren't exported for game-over saves - rebuild from history
		store.reserveCards = Array.from({ length: store.players.length }, () => rf.RES_CARD_NOT_CHOSEN)
		for (const h of store.history) {
			if (h[0] === rf.HIST_CHOOSE_RESERVE_CARD && h[1] >= 0 && h[1] < store.reserveCards.length) store.reserveCards[h[1]] = h[3][0]
		}
		// Other unstored vars
	}

	if (!includeContext) context.resetContext()
	/*if (forReset) {
			m.context = inputArr[28]
			store.gameflow.subphase = inputArr[29]
		}*/

	// INFER m.bankBroken = inputArr[12]
	store.bankBroken = 0
	if (store.history.some((h) => h[0] === rf.HIST_DISPLAY_RESERVE)) store.bankBroken = 1
	if (store.history.some((h) => h[0] === rf.HIST_BANK_BAILOUT)) store.bankBroken = 2

	// 3 - availableEmployees
	//m.availableEmployees = inputArr[3]
	// INTERNAL OPTIONS NEED TO BE SET BEFORE THIS
	store.availableEmployees = [...rf.ORIGINAL_AVAILABLE_EMPLOYEES]
	store.availableMarketingCampaigns = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14]
	store.availableMilestones.splice(0)
	if (store.startingOptions.useMilestones !== false) {
		Object.assign(store.availableMilestones, rf.BASE_GAME_MILESTONES)
		if (store.startingOptions.noCeoMilestone === true) {
			store.availableMilestones.splice(store.availableMilestones.indexOf(rf.FIRST_100_DOL), 1)
		}
		if (store.startingOptions.noRadioMilestone === true) {
			store.availableMilestones.splice(store.availableMilestones.indexOf(rf.FIRST_RADIO_CAMPAIGN), 1)
		}
	}
	if (store.players.length > 2) store.availableMarketingCampaigns.push(12)
	if (store.players.length > 3) store.availableMarketingCampaigns.push(15)
	if (store.players.length > 4) store.availableMarketingCampaigns.push(16)
	// This needs to be BEFORE setupKetchupExpansion otherwise extra lux gets wiped
	if (store.players.length < 5) {
		let max = model.maxUnique(store.players.length)
		for (let i = 0; i < rf.BASE_UNIQUE_CARDS.length; i++) {
			store.availableEmployees[rf.BASE_UNIQUE_CARDS[i]] = max
		}
	}
	// This adds employees / MS / lux
	model.setupKetchupExpansion(store.players.length)

	// 2 - availableMarketingCampaigns
	//m.availableMarketingCampaigns = inputArr[2]
	// 4 - availableMilestones
	//m.availableMilestones = inputArr[4]
	for (let i = 0; i < store.players.length; i++) {
		// Remove employees from available. Blank slots (-1) are not cards.
		for (let j = 0; j < store.players[i].employees.length; j++) {
			const employee = store.players[i].employees[j]
			if (employee >= 0) store.availableEmployees[employee]--
		}
		// Remove Beach from available
		for (let j = 0; j < store.players[i].beach.length; j++) {
			const employee = store.players[i].beach[j]
			if (employee >= 0) store.availableEmployees[employee]--
		}
		for (let j = 0; j < store.players[i].marketers.length; j++) {
			const marketer = store.players[i].marketers[j]
			// Night-shift bindings share an employee; only the physical binding owns a card.
			if (!marketer.nightShift && marketer.marketer >= 0) store.availableEmployees[marketer.marketer]--
		}
		// Remove MS from available
		for (let j = 0; j < store.players[i].milestones.length; j++) {
			removeItemAll(store.availableMilestones, store.players[i].milestones[j])
		}
	}
	// Infer from history
	if (store.history.length > 1) {
		if (store.history[store.history.length - 1][0] === rf.HIST_NEW_TURN) store.gameflow.turn = store.history[store.history.length - 1][3][0]
		// Readd MS that were taken this turn
		else if (store.history[store.history.length - 1][0] !== rf.HIST_NEW_TURN) {
			let idx = store.history.length - 1
			while (idx >= 0 && store.history[idx][0] !== rf.HIST_NEW_TURN) {
				if (store.gameflow.turn === 0 && store.history[idx][0] === rf.HIST_CHOOSE_TURN_ORDER) store.gameflow.turn = 1
				if (store.history[idx][0] === rf.HIST_NEW_MILESTONE) {
					if (!store.availableMilestones.includes(store.history[idx][3][0])) store.availableMilestones.push(store.history[idx][3][0])
				}
				idx--
				if (idx >= 0 && store.history[idx][0] === rf.HIST_NEW_TURN) store.gameflow.turn = store.history[idx][3][0]
			}
		}
	}

	// Check move from turn 0 to turn 1
	if (store.gameflow.turn === 0) {
		for (let i = store.history.length - 1; i >= 0; i--) {
			if (store.history[i][0] === rf.HIST_CHOOSE_RESERVE_CARD && store.gameflow.phase === rf.PHASE_TURN_ORDER) {
				store.gameflow.turn = 1
				break
			}
		}
	}

	// If game is over, double check the winner (from history) is at front of turn order - this is just needed to re-create money ties correctly
	if (forGameOver) {
		let winnerIdx = store.history[store.history.length - 1][3][0]
		// Guard: older broken saves stored the winner NAME here instead of an index.
		// The money sort already ordered turnOrder correctly, so just skip in that case.
		if (typeof winnerIdx === "number" && winnerIdx > -1 && store.gameflow.fullTurnOrder[0] !== winnerIdx) {
			// Move winner to front
			let idxInOrder = store.gameflow.fullTurnOrder.indexOf(winnerIdx)
			store.gameflow.fullTurnOrder.splice(idxInOrder, 1)
			store.gameflow.fullTurnOrder.unshift(winnerIdx)
			store.gameflow.turnOrder = [...store.gameflow.fullTurnOrder]
		}
	}

	// Must do this AFTER inferring the turn
	for (let roadCount = 0; roadCount < store.newRoads.length; roadCount++) {
		map.addNewRoad(store.newRoads[roadCount].index, store.newRoads[roadCount].variety, store.newRoads[roadCount].rotation, store.newRoads[roadCount].turnAdded === store.gameflow.turn)
	}

	// Remmove Campaigns
	for (let i = 0; i < store.campaigns.length; i++) {
		store.availableMarketingCampaigns.splice(store.availableMarketingCampaigns.indexOf(store.campaigns[i].number), 1)
	}

	// Remove HC MS
	if (store.startingOptions.newMilestones && store.gameflow.turn >= 3) {
		removeItemAll(store.availableMilestones, rf.FIRST_MARKETEER_USED)
		removeItemAll(store.availableMilestones, rf.FIRST_TRAINER_USED)
		removeItemAll(store.availableMilestones, rf.FIRST_RECRUITING_GIRL_USED)
	}
	if (store.startingOptions.hardChoices && store.gameflow.turn >= 3) {
		removeItemAll(store.availableMilestones, rf.FIRST_TRAIN)
		removeItemAll(store.availableMilestones, rf.FIRST_BURGER_MARKETED)
		removeItemAll(store.availableMilestones, rf.FIRST_PIZZA_MARKETED)
		removeItemAll(store.availableMilestones, rf.FIRST_DRINK_MARKETED)
	}
	if (store.startingOptions.hardChoices && store.gameflow.turn >= 4) {
		removeItemAll(store.availableMilestones, rf.FIRST_HIRE_3)
	}

	applyDumplingCeoActions()

	// Labor Market mod: its slot sits right before the Stadium slot when present
	let moduleImportIndex = IMPORT_INDEX
	if (isLaborMarketSlot(inputArr[moduleImportIndex])) moduleImportIndex++
	restoreLaborMarketState(inputArr, IMPORT_INDEX)
	// Stadium mod (next slot when the module was chosen; falls back to history for older saves)
	restoreStadiumState(inputArr, moduleImportIndex)
	// Second Bailout mod (trails the stadium slot when that module is chosen)
	restoreBailoutState(inputArr, moduleImportIndex, forGameOver)
	// Media Line mod (trailing slot, shape-detected like the other module states)
	restoreMediaLineState(inputArr)

	// SBD mod: the used-token count is derived from history, not stored.
	model.syncSbdOutTokensFromHistory()

	// Online short game is the rulebook introductory variant: no milestones.
	if (store.startingOptions.shortGame) {
		store.startingOptions.useMilestones = false
		store.availableMilestones.length = 0
		for (const player of store.players) player.milestones.length = 0
	}
}

// Shape check for slot 0: the lobbyist/SBD added-tile list is
// [[tileIndex, tile, rotation?], ...]; the players slot starts with
// [[name, displayName?], colour, ...]. An empty list is a valid empty tile slot.
function isLobbyistTileSlot(el) {
	return Array.isArray(el) && (el.length === 0 || (Array.isArray(el[0]) && typeof el[0][0] === "number"))
}

// Shape check for both bailout slot formats: the older full object and the
// compact [order, poolPairs, claimPairs] array. Used to reject whatever slot
// actually sits at a given position.
function isBailoutSlot(el) {
	if (Array.isArray(el)) return el.length === 3 && Array.isArray(el[0]) && Array.isArray(el[1]) && Array.isArray(el[2])
	return Boolean(el && typeof el === "object" && el.claims !== undefined && el.pool !== undefined)
}

// Second Bailout mod: restore the claim-night state (shape-detected). `index`
// is the next unread import position; the slot sits there, or one ahead when
// an older save also carried the stadium slot while that module was off. The
// slot is only exported for chosen-module, mid-game saves while a night is
// open, so a missing slot just means "no bailout state". `forGameOver` covers
// the callers that omit it.
export function restoreBailoutState(inputArr, index = inputArr.length - 1, forGameOver) {
	const store = useModelStore()
	store.bailout.pending = false
	store.bailout.pool = {}
	store.bailout.claims = {}
	store.bailout.order = []
	if (forGameOver || store.gameflow.phase === rf.PHASE_GAME_OVER || !store.startingOptions.secondBailout) return
	let slot = null
	if (index >= 0 && index < inputArr.length && isBailoutSlot(inputArr[index])) slot = inputArr[index]
	else if (isBailoutSlot(inputArr[index + 1])) slot = inputArr[index + 1]
	else return
	if (Array.isArray(slot)) {
		// [order, poolPairs, claimPairs] - flat key/value pairs
		store.bailout.order = [...slot[0]]
		for (let i = 0; i < slot[1].length; i += 2) store.bailout.pool[slot[1][i]] = slot[1][i + 1]
		for (let i = 0; i < slot[2].length; i += 2) store.bailout.claims[slot[2][i]] = slot[2][i + 1]
		store.bailout.pending = true
	} else {
		// Older saves stored the full object
		Object.assign(store.bailout, slot)
	}
}

// Media Line wire slot, two shapes (shape-detected so they cannot collide with
// the compact Stadium/Bailout/Labor Market arrays):
//   compact: [-SO_MEDIA_LINE, version, headlinesFlat, doubleCampaigns,
//             doubleUsedBy, groupsFlat, aLinePushers]
//   legacy:  { headlines, doubleCampaign, doubleUsed, night }
function isMediaLineSlot(el) {
	if (Array.isArray(el)) return el[0] === -rf.SO_MEDIA_LINE
	return Boolean(el && typeof el === "object" && !Array.isArray(el) && Array.isArray(el.headlines))
}

// Media Line wire slot: compact positional array tagged with the negative option
// code so it cannot collide with the Stadium/Bailout/Labor Market slots:
//   [tag, version, headlinesFlat, doubleCampaigns, doubleUsedBy, groupsFlat, aLinePushers]
// Version 1 used single values (doubleCampaign, doubleUsed); version 2 stores
// the per-holder campaign list and per-player latch.
// Headlines are flat [turn, playerIndex, value, ...] and pruned to the current
// and previous turn (only those can still affect quota or tonight's dinner).
// Groups are flat [campaignNum, owner, houseCount, ...houses].
// Validate the entire tagged extension before either import path changes state.
// Wire format version is separate from the per-game rules revision.
// TV supply is always derived from the shared resource definitions, not saves.
export function validateMediaRules(input, playerCount = 6) {
 if (!Array.isArray(input)) throw new TypeError('Invalid game snapshot')
 const slots = input.filter(isMediaLineSlot)
 if (slots.length > 1) throw new TypeError('Duplicate Media Line extension')
 const slot = slots[0]
 if (!slot) return {version:0,locks:{}}
 const fail = () => { throw new TypeError('Invalid Media Line extension') }
 let version = 0, locks = {}
 if (Array.isArray(slot)) {
  if (![1,2,3].includes(slot[1]) || slot.length !== (slot[1] === 3 ? 9 : 7)) fail()
  if (![2,5,6].every(i=>Array.isArray(slot[i]))) fail()
  if (slot[2].length % 3 || !slot[2].every(Number.isInteger)) fail()
  for(let i=2;i<slot[2].length;i+=3) if(![5,-5].includes(slot[2][i])) fail()
  if (slot[1] >= 2 && (![3,4].every(i=>Array.isArray(slot[i])&&slot[i].every(Number.isInteger)))) fail()
  let i=0
  while(i<slot[5].length) {
   const count=slot[5][i+2]
   if (!Number.isInteger(count)||count<0||i+3+count>slot[5].length||!slot[5].slice(i,i+3+count).every(Number.isInteger)) fail()
   i+=3+count
  }
  if(slot[1]===3) {
   if(slot[7]!==1 || slot[5].length || slot[6].length) fail()
   version=1; locks=slot[8]
  }
 } else {
  if(slot.rulesVersion !== undefined && ![0,1].includes(slot.rulesVersion)) fail()
  version=slot.rulesVersion ?? 0; locks=slot.phoneGroups ?? {}
 }
 if (!locks || typeof locks!=='object' || Array.isArray(locks)) fail()
 for(const [g,lock] of Object.entries(locks)) {
  if (!['0','1','2','3'].includes(g) || !lock || typeof lock!=='object') fail()
  if (!Number.isInteger(lock.owner) || lock.owner<0 || lock.owner>=playerCount || ![rf.TELEMARKETER,rf.TV_ANNOUNCER,rf.BRAND_DIRECTOR].includes(lock.marketer) || ![rf.LEMONADE,rf.COKE,rf.BEER,rf.PIZZA,rf.BURGER,rf.FRIED_CHICKEN].includes(lock.good) || !Number.isInteger(lock.duration) || lock.duration<1 || lock.duration>3) fail()
  if (!Array.isArray(lock.cards) || lock.cards.length<1 || lock.cards.length>3 || !lock.cards.every((n,i)=>n===phone.groupCards(Number(g))[i])) fail()
 }
 if (version===1) for (const value of input) {
  let c=value
  if(typeof c==='string' && c.startsWith('{')) { try { c=JSON.parse(c) } catch { fail() } }
  if(!c || typeof c!=='object' || c.phoneGroupAction==null) continue
  const g=c.phoneGroupAction.group, lock=locks[g]
  if(!Number.isInteger(g)||g<0||g>3||!lock||c.campaign!==phone.groupCards(g)[lock.cards.length]||c.marketer!==lock.marketer||c.good!==lock.good||c.duration!==lock.duration||c.mediaLineSecondCall!==true) fail()
 }
 return {version,locks:JSON.parse(JSON.stringify(locks))}
}

export function exportMediaLineSlot() {
	const store = useModelStore()
	const ml = store.mediaLine
	const minTurn = store.gameflow.turn - 1
	const headlines = []
	for (const h of ml.headlines) {
		if (h.turn < minTurn) continue
		headlines.push(h.turn, h.playerIndex, h.value)
	}
	const groups = []
	for (const [num, g] of Object.entries(ml.night.groups)) {
		groups.push(Number(num), g.owner, g.houses.length, ...g.houses)
	}
	if (phone.modern()) return [-rf.SO_MEDIA_LINE, 3, headlines, [...ml.doubleCampaigns], [...ml.doubleUsedBy], [], [], 1, JSON.parse(JSON.stringify(ml.phoneGroups))]
	return [-rf.SO_MEDIA_LINE, 2, headlines, [...ml.doubleCampaigns], [...ml.doubleUsedBy], groups, [...ml.night.aLinePushers]]
}

// Reads the Media Line slot, scanning the whole save like the Labor Market one.
// Always resets to defaults first so module-off games never leak state. Accepts
// both the compact slot and the legacy verbose object.
export function restoreMediaLineState(inputArr) {
	const store = useModelStore()
	const checked = validateMediaRules(inputArr, store.players.length)
	store.mediaLine.rulesVersion = checked.version
	store.mediaLine.phoneGroups = checked.locks

	// Rebuild only TV supply; never alter phone locks or other module inventory.
	const availableTV = new Set(store.startingOptions.mediaLine ? rf.TV_CAMPAIGNS.filter(n => !store.campaigns.some(c => c.number === n)) : [])
	store.availableMarketingCampaigns = store.availableMarketingCampaigns.filter(n => !rf.TV_CAMPAIGNS.includes(n) || availableTV.delete(n))
	store.availableMarketingCampaigns.push(...availableTV)
	if (checked.version === 1) store.availableMarketingCampaigns = store.availableMarketingCampaigns.filter(n => !phone.isPhone(n) || !checked.locks[phone.groupOf(n)])
	// The compact gameflow intentionally omits the working subphase. A saved
	// forced phone chain must resume marketing, not the default hiring screen.
	if (phone.pending()) {
		store.gameflow.subphase = rf.SUBPHASE_MARKETING
		controller.setCampaignPlacementHighlights()
	}
	store.mediaLine.headlines = []
	store.mediaLine.doubleCampaigns = []
	store.mediaLine.doubleUsedBy = []
	store.mediaLine.night = { groups: {}, aLinePushers: [] }
	if (!store.startingOptions.mediaLine) return
	const slot = [...(inputArr || [])].reverse().find(isMediaLineSlot)
	if (!slot) return

	if (Array.isArray(slot)) {
		const flat = Array.isArray(slot[2]) ? slot[2] : []
		for (let i = 0; i + 2 < flat.length; i += 3) {
			const turn = flat[i]
			const playerIndex = flat[i + 1]
			const value = flat[i + 2]
			if (Number.isInteger(turn) && Number.isInteger(playerIndex) && (value === 5 || value === -5)) {
				store.mediaLine.headlines.push({ turn, playerIndex, value })
			}
		}
		if (slot[1] >= 2) {
			store.mediaLine.doubleCampaigns = Array.isArray(slot[3]) ? slot[3].filter(Number.isInteger) : []
			store.mediaLine.doubleUsedBy = Array.isArray(slot[4]) ? slot[4].filter(Number.isInteger) : []
		} else {
			// Version 1 had one global campaign and one global latch. Keep the
			// active campaign doubled, and block further doubles for every seat.
			if (Number.isInteger(slot[3])) store.mediaLine.doubleCampaigns = [slot[3]]
			if (slot[4] === 1) store.mediaLine.doubleUsedBy = store.players.map((_, index) => index)
		}
		const groups = {}
		const flatGroups = Array.isArray(slot[5]) ? slot[5] : []
		let gi = 0
		while (gi + 2 < flatGroups.length) {
			const num = flatGroups[gi]
			const owner = flatGroups[gi + 1]
			const count = flatGroups[gi + 2]
			const houses = flatGroups.slice(gi + 3, gi + 3 + count)
			if (Number.isInteger(num) && Number.isInteger(owner) && Number.isInteger(count) && count >= 0 && houses.length === count && houses.every(Number.isInteger)) {
				groups[num] = { owner, houses }
			}
			gi += 3 + count
		}
		const pushers = Array.isArray(slot[6]) ? slot[6].filter((x) => Number.isInteger(x)) : []
		store.mediaLine.night = { groups, aLinePushers: pushers }
		return
	}

	// Legacy verbose object
	store.mediaLine.headlines = (slot.headlines || [])
		.filter((h) => h && Number.isInteger(h.turn) && Number.isInteger(h.playerIndex) && (h.value === 5 || h.value === -5))
		.map((h) => ({ turn: h.turn, playerIndex: h.playerIndex, value: h.value }))
	if (Array.isArray(slot.doubleCampaigns)) {
		store.mediaLine.doubleCampaigns = slot.doubleCampaigns.filter(Number.isInteger)
	} else if (Number.isInteger(slot.doubleCampaign)) {
		store.mediaLine.doubleCampaigns = [slot.doubleCampaign]
	}
	if (Array.isArray(slot.doubleUsedBy)) {
		store.mediaLine.doubleUsedBy = slot.doubleUsedBy.filter(Number.isInteger)
	} else if (slot.doubleUsed === true) {
		// Legacy global latch: no seat may double again.
		store.mediaLine.doubleUsedBy = store.players.map((_, index) => index)
	}
	// Milestone 1 per-night accumulator (older saves predate it - keep defaults)
	if (slot.night && typeof slot.night === "object" && !Array.isArray(slot.night)) {
		const groups = {}
		if (slot.night.groups && typeof slot.night.groups === "object" && !Array.isArray(slot.night.groups)) {
			for (const [key, g] of Object.entries(slot.night.groups)) {
				if (g && typeof g === "object" && Number.isInteger(g.owner) && Array.isArray(g.houses) && g.houses.every(Number.isInteger)) {
					groups[Number(key)] = { owner: g.owner, houses: [...g.houses] }
				}
			}
		}
		const pushers = Array.isArray(slot.night.aLinePushers) ? slot.night.aLinePushers.filter((x) => Number.isInteger(x)) : []
		store.mediaLine.night = { groups: groups, aLinePushers: pushers }
	}
}

// Stadium mod wire slot: [gamesPlayed] or [gamesPlayed, [gameNumber, food, units]].
function exportStadiumSlot() {
	const store = useModelStore()
	const slot = [store.stadium.gamesPlayed]
	if (store.stadium.announcement !== null) {
		const a = store.stadium.announcement
		slot.push([a.gameNumber, a.food, a.units])
	}
	return slot
}

// Reads a stadium slot in the compact array format or the older full JSON copy.
// Returns false when the slot is missing or unrecognised, so callers can rebuild
// from history instead. The shape checks reject the other slots that may end an
// older export (reserve cards, timestamps, context, ...).
function applyStadiumSlot(slot) {
	const store = useModelStore()
	if (Array.isArray(slot)) {
		if (!Number.isInteger(slot[0]) || slot[0] < 0 || slot[0] > 100) return false
		if (slot.length > 2) return false
		let announcement = null
		if (slot.length === 2) {
			if (Array.isArray(slot[1])) {
				// Compact announcement: [gameNumber, food, units]
				if (slot[1].length !== 3 || !slot[1].every(Number.isInteger)) return false
				announcement = { gameNumber: slot[1][0], food: slot[1][1], units: slot[1][2] }
			} else if (slot[1] && typeof slot[1] === "object") {
				// Older saves stored the announcement object as-is
				announcement = slot[1]
			} else return false
		}
		store.stadium.gamesPlayed = slot[0]
		store.stadium.announcement = announcement
		return true
	}
	if (slot && typeof slot === "object" && slot.gamesPlayed !== undefined) {
		Object.assign(store.stadium, slot)
		return true
	}
	return false
}

// Stadium mod: restore from the trailing slot; older saves rebuild from history
export function restoreStadiumState(inputArr, index = inputArr.length - 1) {
	const store = useModelStore()
	store.stadium.gamesPlayed = 0
	store.stadium.announcement = null
	if (store.startingOptions.stadium && index >= 0 && index < inputArr.length && applyStadiumSlot(inputArr[index])) return
	for (let i = 0; i < store.history.length; i++) {
		if (store.history[i][0] === rf.HIST_STADIUM_RESULT) store.stadium.gamesPlayed++
	}
	for (let i = store.history.length - 1; i >= 0; i--) {
		if (store.history[i][0] === rf.HIST_STADIUM_ANNOUNCE) {
			const a = store.history[i][3]
			if (a[0] === store.stadium.gamesPlayed + 1) store.stadium.announcement = { gameNumber: a[0], food: a[1], units: a[2] }
			break
		}
	}
}

// Labor Market wire slot: a compact positional array tagged with the negative
// option code so it can be told apart from the Stadium/Bailout slots:
//   [tag, version, removedTemporaryWorkers, removedAtTurnStart, unionHolders,
//    pendingUnionHolders, workedCounts, campaignOwnerPairs, effects, salaryPairs]
// Effects are null or [limit, roles, usedByRolePairs]; salaries are flat
// [employee, cost, ...] pairs. Mid-game saves carry the full flow state; the
// game-over form keeps only the campaign owners (nothing resumes after the end).
export function exportLaborMarketSlot(forGameOver = false) {
	const store = useModelStore()
	const lm = store.laborMarket
	const ownerPairs = Object.entries(lm.temporaryCampaignOwners).flat().map(Number)
	if (forGameOver) return [-rf.SO_LABOR_MARKET, 1, 0, 0, [], [], [], ownerPairs, [], []]
	return [
		-rf.SO_LABOR_MARKET,
		1,
		lm.removedTemporaryWorkers,
		lm.removedTemporaryWorkersAtTurnStart,
		[...lm.unionHolders],
		[...lm.pendingUnionHolders],
		[...lm.workedCounts],
		ownerPairs,
		lm.dailyTemporaryEffects.map((effect) => (effect ? [effect.limit || 0, [...(effect.roles || [])], Object.entries(effect.usedByRole || {}).flat().map(Number)] : null)),
		lm.pendingHeadhuntSalaries.map((entries) => (Array.isArray(entries) ? entries.flatMap((entry) => [entry.employee, entry.cost]) : [])),
	]
}

// Shape check: the compact slot is an array led by the negative Labor Market tag
function isLaborMarketSlot(el) {
	return Array.isArray(el) && el.length >= 10 && el[0] === -rf.SO_LABOR_MARKET
}

// Reads the Labor Market slot at `index`, or (when index < 0) the one found
// scanning backwards. Always resets to defaults first so a module-off save or a
// stale reload cannot leak state. Only ever restores for chosen-module games.
export function restoreLaborMarketState(inputArr, index = -1) {
	const store = useModelStore()
	const lm = store.laborMarket
	const playerCount = store.players.length
	lm.removedTemporaryWorkers = 0
	lm.removedTemporaryWorkersAtTurnStart = 0
	lm.unionHolders = []
	lm.pendingUnionHolders = []
	lm.workedCounts = []
	lm.temporaryCampaignOwners = {}
	lm.dailyTemporaryEffects = Array(playerCount).fill(null)
	lm.pendingHeadhuntSalaries = Array.from({ length: playerCount }, () => [])
	if (!store.startingOptions.laborMarket) return
	store.availableEmployees[rf.UNION_ORGANIZER] = playerCount
	const slot = index >= 0 ? inputArr?.[index] : [...(inputArr || [])].reverse().find(isLaborMarketSlot)
	if (!isLaborMarketSlot(slot)) return
	const savedPlayerCount = Math.max(playerCount, Array.isArray(slot[6]) ? slot[6].length : 0, Array.isArray(slot[8]) ? slot[8].length : 0, Array.isArray(slot[9]) ? slot[9].length : 0)
	const validHolders = (holders) => [...new Set(Array.isArray(holders) ? holders : [])].filter((holder) => Number.isInteger(holder) && holder >= 0 && (savedPlayerCount === 0 || holder < savedPlayerCount))
	lm.removedTemporaryWorkers = Math.max(0, slot[2] || 0)
	lm.removedTemporaryWorkersAtTurnStart = Math.max(0, Math.min(lm.removedTemporaryWorkers, slot[3] || 0))
	lm.unionHolders = validHolders(slot[4])
	lm.pendingUnionHolders = validHolders(slot[5])
	lm.workedCounts = Array.isArray(slot[6]) ? [...slot[6]] : []
	const ownerPairs = Array.isArray(slot[7]) ? slot[7] : []
	for (let i = 0; i + 1 < ownerPairs.length; i += 2) lm.temporaryCampaignOwners[ownerPairs[i]] = ownerPairs[i + 1]
	const effects = Array.isArray(slot[8]) ? slot[8] : []
	lm.dailyTemporaryEffects = Array.from({ length: savedPlayerCount }, (_, playerIndex) => {
		const raw = effects[playerIndex]
		if (!Array.isArray(raw)) return null
		const limit = Math.max(0, raw[0] || 0)
		const roles = (Array.isArray(raw[1]) ? raw[1] : []).filter((role) => rf.TEMPORARY_WORKER_ROLES.includes(role)).slice(0, limit)
		const usedByRole = {}
		const usedPairs = Array.isArray(raw[2]) ? raw[2] : []
		for (let i = 0; i + 1 < usedPairs.length; i += 2) {
			const role = usedPairs[i]
			if (!rf.TEMPORARY_WORKER_ROLES.includes(role)) continue
			const used = Math.max(0, Math.min(roles.filter((selectedRole) => selectedRole === role).length, usedPairs[i + 1] || 0))
			if (used > 0) usedByRole[role] = used
		}
		return { roles, limit, usedByRole }
	})
	const salaries = Array.isArray(slot[9]) ? slot[9] : []
	lm.pendingHeadhuntSalaries = Array.from({ length: savedPlayerCount }, (_, playerIndex) => {
		const pairs = Array.isArray(salaries[playerIndex]) ? salaries[playerIndex] : []
		const entries = []
		for (let i = 0; i + 1 < pairs.length; i += 2) if (Number.isInteger(pairs[i]) && Number.isFinite(pairs[i + 1]) && pairs[i + 1] >= 0) entries.push({ employee: pairs[i], cost: pairs[i + 1] })
		return entries
	})
	store.availableEmployees[rf.UNION_ORGANIZER] = Math.max(0, playerCount - lm.unionHolders.length)
}

export function simpleImportWholeFCMmodel(inputBase64, raw = false) {
	const store = useModelStore()

	
	// Continuing a restored action must never mutate the stored undo/replay snapshot.
	let inputModel = raw ? JSON.parse(JSON.stringify(inputBase64)) : decompressData(inputBase64)
	const mediaRules = validateMediaRules(inputModel, inputModel[1]?.length)
	store.mediaLine.rulesVersion = mediaRules.version

	// Now set up internal options
	model.setInternalStartingOptions(store.externalStartingOptions)
	context.resetContextAndHighlights()

	// 0 = tiles
	store.mapData.tiles.splice(0)
	store.mapData.coords.splice(0)
	Object.assign(store.mapData.tiles, inputModel[0][0])
	Object.assign(store.mapData.coords, inputModel[0][1])
	view.setMapDisplayTiles()
	
	// 1 - array of exportPlayer(M)
	store.players.splice(0)
	Object.assign(store.players, inputModel[1])

	/*// Now convert the resto / coffeeShop indices to internal indices
	// This needs to be AFTER all players have been imported, so store.players.length is correct
	for (let i = 0; i < store.players.length; i++) {
		for (let j = 0; j < store.players[i].restaurants.length; j++) {
			store.players[i].restaurants[j].index = m.importIndex(store.players[i].restaurants[j].index)
		}
		for (let j = 0; j < store.players[i].coffeeShops.length; j++) {
			store.players[i].coffeeShops[j] = m.importIndex(store.players[i].coffeeShops[j])
		}
	}*/
	// Now add the player elements
	/*for (let i = 0; i < store.players.length; i++) {
		for (let j = 0; j < store.players[i].restaurants.length; j++) {
			map.addElement(rf.TYPE_RESTAURANT, store.players[i].colour, store.players[i].restaurants[j].index, false)
		}
		for (let j = 0; j < store.players[i].coffeeShops.length; j++) {
			map.addElement(rf.TYPE_COFFEE_SHOP, store.players[i].colour, store.players[i].coffeeShops[j], false)
		}
	}*/

	// 2 - availableMarketingCampaigns
	store.availableMarketingCampaigns.splice(0)
	Object.assign(store.availableMarketingCampaigns, inputModel[2])
	// 3 - availableEmployees
	store.availableEmployees.splice(0)
	Object.assign(store.availableEmployees, inputModel[3])
	// 4 - availableMilestones
	store.availableMilestones.splice(0)
	Object.assign(store.availableMilestones, inputModel[4])
	// 5 - bank
	store.bank = inputModel[5]
	// 6 - gameflow
	Object.assign(store.gameflow, inputModel[6])
	// 7 - campaigns
	store.campaigns.splice(0)
	Object.assign(store.campaigns, inputModel[7])
	for (let i = 0; i < store.campaigns.length; i++) {
		if ((store.campaigns[i].number >= 1 && store.campaigns[i].number <= 16) || phone.isPhone(store.campaigns[i].number)) map.addElement(rf.TYPE_CAMPAIGN, store.campaigns[i].number, store.campaigns[i].index, store.campaigns[i].rotated)
	}

	// 8 - gardens
	store.gardens.splice(0)
	Object.assign(store.gardens, inputModel[8])
	for (let i = 0; i < store.gardens.length; i++) {
		map.addElement(rf.TYPE_GARDEN, -1, store.gardens[i].index, store.gardens[i].rotated)
	}

	// 9 - houses
	store.houses.splice(0)
	Object.assign(store.houses, inputModel[9])
	store.houses = store.houses.filter((h) => h.index >= 0)
	for (let i = 0; i < store.houses.length; i++) {
		map.addElement(rf.TYPE_HOUSE, store.houses[i].number, store.houses[i].index, store.houses[i].rotated)
	}

	// 10 - ceoLevel
	store.ceoLevel = inputModel[10]
	// 11 - needs
	store.needs.splice(0)
	Object.assign(store.needs, inputModel[11])
	// 12 - bankBroken
	store.bankBroken = inputModel[12]
	// 13 - history
	store.history.splice(0)
	Object.assign(store.history, inputModel[13])

	// 14 - freeways
	store.freeways.splice(0)
	Object.assign(store.freeways, inputModel[14])
	for (let i = 0; i < store.freeways.length; i++) {
		map.addFreeway(store.freeways[i].index, store.freeways[i].rotated, store.freeways[i].sides)
	}

	// 15 - parks
	store.parks.splice(0)
	Object.assign(store.parks, inputModel[15])
	//store.parks = JSON.parse(JSON.stringify(inputModel[15]))
	for (let parkCount = 0; parkCount < store.parks.length; parkCount++) {
		map.addPark(store.parks[parkCount].index, rf.getParkModel(store.parks[parkCount].variety, store.parks[parkCount].rotation, store.parks[parkCount].flipped))
	}

	// 16 - newRoads
	store.newRoads.splice(0)
	Object.assign(store.newRoads, inputModel[16])
	for (let roadCount = 0; roadCount < store.newRoads.length; roadCount++) {
		map.addNewRoad(store.newRoads[roadCount].index, store.newRoads[roadCount].variety, store.newRoads[roadCount].rotation, store.newRoads[roadCount].turnAdded === store.gameflow.turn)
	}

	// 17 - coffeeShopMSplayers
	store.coffeeShopMSplayers.splice(0)
	Object.assign(store.coffeeShopMSplayers, inputModel[17])
	// 18 - firstPizzas
	store.firstPizzas.splice(0)
	Object.assign(store.firstPizzas, inputModel[18])
	// 19 - reserveCards
	store.reserveCards.splice(0)
	Object.assign(store.reserveCards, inputModel[19])

	// 20 - context
	Object.assign(store.context, inputModel[20])

	// 21 - Stadium mod (older snapshots predate this slot)
	store.stadium.gamesPlayed = 0
	store.stadium.announcement = null
	if (inputModel.length > 21) applyStadiumSlot(inputModel[21])
	// 22-23 - Optional Labor Market and Second Bailout state. Both are located
	// by shape so snapshots from before either module existed still load.
	restoreLaborMarketState(inputModel)
	const moduleSlots = inputModel.slice(21)
	restoreBailoutState(moduleSlots, moduleSlots.findIndex(isBailoutSlot))
	// Media Line mod (shape-detected; older snapshots predate the slot)
	restoreMediaLineState(inputModel)

	applyDumplingCeoActions()
	// SBD mod: rebuild the used-token count from this snapshot's history.
	model.syncSbdOutTokensFromHistory()
}
