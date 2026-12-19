// Bridge between the existing vueTGZ UI/model and the TGT Rust engine server.
// The copied TGZ model still drives the UI preview; every committed batch is
// translated to engine actions and validated/saved by Django.
import { useModelStore } from "../stores/TGZstore.js"
import { usePersonalStore } from "../stores/TGZpersonal.js"
import * as rf from "./TGZreference"

let draftActions = []
const snapshotDrafts = new Map()
let aiSeats = []
let submitting = false
let initialized = false

export function isSubmitting() {
	return submitting
}

export function getAiSeats() {
	return aiSeats
}

export function currentDraft() {
	return draftActions
}

export function clearDraft() {
	draftActions = []
}

export function registerSnapshot(input) {
	if (typeof input === "string" && input.length > 0) {
		snapshotDrafts.set(input, [...draftActions])
		if (snapshotDrafts.size > 300) {
			const oldest = snapshotDrafts.keys().next().value
			snapshotDrafts.delete(oldest)
		}
	}
}

export function restoreSnapshotDraft(input) {
	if (typeof input === "string" && snapshotDrafts.has(input)) {
		draftActions = [...snapshotDrafts.get(input)]
	}
}

export function resetGameBridge() {
	draftActions = []
	snapshotDrafts.clear()
	submitting = false
	initialized = false
}

function padPrices(prices) {
	const out = Array.isArray(prices) ? prices.map((v) => Number(v) || 0) : []
	while (out.length < 8) out.push(0)
	return out.slice(0, 8)
}

function safeArray(value) {
	return Array.isArray(value) ? JSON.parse(JSON.stringify(value)) : []
}

function convertRaise(p) {
	const out = [[p.monument, p.level]]
	const goods = Array.isArray(p.goods) ? p.goods : []
	for (const good of goods) {
		const row = []
		const records = Array.isArray(good) ? good.slice() : []
		records.sort((a, b) => Number(Boolean(a.secondary)) - Number(Boolean(b.secondary)))
		for (const rec of records) {
			row.push([rec.sq, rec.hubs || 0, rec.cost || 0])
			const resources = Array.isArray(rec.resources) ? rec.resources.slice() : []
			row.push(resources)
		}
		if (row.length) out.push(row)
	}
	if (Number(p.ekwensu_used) > 0) out.push([-1, Number(p.ekwensu_used)])
	if (p.ovia) out.push([-2])
	return out
}

export function convertHistory(history, elapsed) {
	const out = []
	for (const row of history || []) {
		const kind = row.k
		const seat = row.s == null ? -1 : row.s
		const p = row.p || {}
		const t = elapsed
		if (kind === "new_game") out.push([rf.HIST_NEW_GAME, -1, t, [p.order || []]])
		else if (kind === "build_first_monument") out.push([rf.HIST_BUILD_FIRST_MON, seat, t, [p.square]])
		else if (kind === "bid") {
			const params = [Number(p.amount) || 0, p.pos == null ? 0 : p.pos]
			if ((Number(p.amount) || 0) > 0) {
				if (p.aja) params.push(-1, p.elegua_discount || 0)
				else params.push(p.elegua_discount || 0)
			}
			out.push([rf.HIST_BID, seat, t, params])
		} else if (kind === "end_bids") out.push([rf.HIST_END_BIDS, -1, t, [p.order || [], p.gains || [], p.cows || []]])
		else if (kind === "choose_god") out.push([rf.HIST_CHOOSE_god, seat, t, [p.god]])
		else if (kind === "choose_spec") out.push([rf.HIST_CHOOSE_SPEC, seat, t, [p.spec]])
		else if (kind === "build_monument") out.push([rf.HIST_BUILD_MON, seat, t, [...(p.squares || [])]])
		else if (kind === "raise_monument") out.push([rf.HIST_RAISE_MON, seat, t, convertRaise(p)])
		else if (kind === "build_craftsman") out.push([rf.HIST_BUILD_CRAFTSMAN, seat, t, [p.square, p.tile, p.rotation, p.builder_cows || 0, p.tech_card == null ? -1 : p.tech_card]])
		else if (kind === "set_prices") out.push([rf.HIST_SET_PRICES, seat, t, padPrices(p.prices)])
		else if (kind === "activate_spec") out.push([rf.HIST_ACTIVATE_SPEC, seat, t, [p.spec, p.data || 0]])
		else if (kind === "add_herd_cows") out.push([rf.HIST_ADD_HERD_COWS, seat, t, [p.amount || 0, p.cost || 0]])
		else if (kind === "build_water") out.push([rf.HIST_BUILD_WATER, seat, t, [p.square, p.rotation || 0, p.counter || 0]])
		else if (kind === "build_resource") out.push([rf.HIST_BUILD_RESOURCE, seat, t, [p.square, p.resource, p.counter || 0]])
		else if (kind === "revenues") out.push([rf.HIST_REVENUES, -1, t, p.rows || []])
		else if (kind === "compare_mythologies") out.push([rf.HIST_COMPARE_MYTHOLOGIES, -1, t, p.rows || []])
		else if (kind === "new_turn") out.push([rf.HIST_NEW_TURN, -1, t, [p.turn]])
		else if (kind === "game_end") out.push([rf.HIST_GAME_END, -1, t, p.rows || []])
		else if (kind === "choose_anyanwu_monument") out.push([rf.HIST_CHOOSE_ANYANWU_MON, seat, t, [p.monument]])
	}
	return out
}

export function applyPosition(position) {
	if (!position || !position.view) return false
	const store = useModelStore()
	const personal = usePersonalStore()
	const view = position.view
	const names = position.playerNames || []
	if (Array.isArray(position.aiSeats)) aiSeats = [...position.aiSeats]
	if (Array.isArray(view.godVR)) {
		for (let i = 0; i < rf.gods_VR.length && i < view.godVR.length; i++) rf.gods_VR[i] = view.godVR[i]
	}
	if (Array.isArray(view.specVR)) {
		for (let i = 0; i < rf.SPEC_VR.length && i < view.specVR.length; i++) rf.SPEC_VR[i] = view.specVR[i]
	}

	store.players.splice(0, store.players.length)
	;(view.players || []).forEach((p, idx) => {
		const label = names[idx] || `Seat ${idx + 1}`
		store.players.push({
			name: label,
			displayName: label,
			colour: p.colour,
			cows: p.cows,
			monuments: safeArray(p.monuments),
			craftsmen: safeArray(p.craftsmen),
			craftsmenPrices: padPrices(p.prices),
			god: safeArray(p.gods),
			specialists: safeArray(p.specialists),
			techs: safeArray(p.techs),
			maxVR: Number(p.maxVR) || 20,
		})
	})

	const mapView = view.map || {}
	store.mapTiles.splice(0, store.mapTiles.length, ...(mapView.tiles || []))
	store.addedResources.splice(0, store.addedResources.length, ...safeArray(mapView.addedResources))
	store.addedWater.splice(0, store.addedWater.length, ...safeArray(mapView.addedWater))
	store.coords.splice(0, store.coords.length, ...(mapView.coords || []))
	store.depletedResources.splice(0, store.depletedResources.length, ...(mapView.depletedResources || []))
	store.remainingItems.splice(0, store.remainingItems.length, ...(view.remainingItems || []))

	const flow = view.gameflow || {}
	store.gameflow.turn = flow.turn ?? view.turn ?? 0
	store.gameflow.phase = flow.phase ?? view.phase ?? 0
	store.gameflow.turnOrder = [...(flow.turnOrder || [])]
	store.gameflow.fullTurnOrder = [...(flow.fullTurnOrder || [])]
	store.ongoingVars.newTurnOrder = [...(flow.newTurnOrder || [])].map((v) => Number(v))
	store.ongoingVars.currentBid = Number(flow.currentBid) || 0
	store.ongoingVars.totalBids = Number(flow.totalBids) || 0

	store.availablegods.splice(0, store.availablegods.length, ...(view.availableGods || []))
	store.availableSpecialists.splice(0, store.availableSpecialists.length, ...(view.availableSpecialists || []))

	const elapsed = Math.max(0, Math.round(Date.now() / 1000 - (Number(personal.gameCreationTimestamp) || 0)))
	store.history.splice(0, store.history.length, ...convertHistory(view.history || [], elapsed))

	store.clearVars()
	store.gameMessages.errorText = ""
	draftActions = []
	personal.latestUpdate = position.latestUpdate
	personal.finishedGame = Boolean(position.finishedGame || view.over)
	initialized = true
	return true
}

export function recordHistory(event, playerIndex, params, store) {
	if (!initialized && !store.gameReady) return
	if (store.topMenuViews.showReplay || store.topMenuViews.generatingReplay) return
	const add = (action) => draftActions.push(action)
	const last = () => draftActions[draftActions.length - 1]
	const hasOpenPlacement = () => {
		const idx = draftActions.findIndex((a) => a.type === "begin_place_craftsmen" && !draftActions.slice(draftActions.indexOf(a) + 1).some((b) => b.type === "confirm_placements" || b.type === "cancel_place_craftsmen"))
		return idx >= 0
	}
	const hasOpenRaise = () => draftActions.some((a, idx) => a.type === "raise_monument" && !draftActions.slice(idx + 1).some((b) => b.type === "finish_raise"))

	if (event === rf.HIST_BUILD_FIRST_MON) {
		add({ type: "first_monument", square: params[0] })
	} else if (event === rf.HIST_BUILD_MON) {
		if (hasOpenRaise()) add({ type: "finish_raise" })
		const squares = params.filter((v) => Number.isInteger(v))
		for (const square of squares) add({ type: "build_monument", square })
		const actor = Number.isInteger(playerIndex) ? playerIndex : store.gameflow.turnOrder[0]
		const player = store.players[actor]
		const hasObatala = player && (player.god || []).some((g) => g[0] === rf.OBATALA)
		if (hasObatala && squares.length === 1) add({ type: "finish_build_monument" })
	} else if (event === rf.HIST_BID) {
		const amount = Number(params[0])
		if (Number.isFinite(amount) && amount >= 0 && params.length >= 3) {
			if (amount > 0 && params[2] === -1) add({ type: "bid_aja", amount })
			else add({ type: "bid", amount })
		}
	} else if (event === rf.HIST_CHOOSE_god) {
		add({ type: "choose_god", god: params[0] })
	} else if (event === rf.HIST_CHOOSE_SPEC) {
		add({ type: "choose_spec", spec: params[0] })
	} else if (event === rf.HIST_BUILD_CRAFTSMAN) {
		const [square, tile, rotation] = params
		if (!hasOpenPlacement()) add({ type: "begin_place_craftsmen" })
		add({ type: "place_craftsman", tile, square, rotation })
	} else if (event === rf.HIST_SET_PRICES) {
		if (hasOpenPlacement()) add({ type: "confirm_placements" })
		const actor = Number.isInteger(playerIndex) ? playerIndex : store.gameflow.turnOrder[0]
		const player = store.players[actor]
		const prices = params
		const tiles = new Set()
		for (const cman of player?.craftsmen || []) {
			const tile = cman[1]
			if (tile === rf.BLACKSMITH_TILE) {
				if (Number(prices[7]) >= 1 && Number(prices[7]) <= 3) tiles.add(tile)
			} else if (Number(prices[tile]) >= 1 && Number(prices[tile]) <= 3) {
				tiles.add(tile)
			}
		}
		for (const tile of tiles) {
			const slot = tile === rf.BLACKSMITH_TILE ? 7 : tile
			add({ type: "set_price", tile, price: Number(prices[slot]) })
		}
		add({ type: "confirm_prices" })
	} else if (event === rf.HIST_ACTIVATE_SPEC) {
		const spec = Number(params[0])
		if (spec === rf.NOMADS) add({ type: "use_nomads" })
		else if (spec === rf.BUILDER) add({ type: "use_builder" })
	} else if (event === rf.HIST_ADD_HERD_COWS) {
		add({ type: "use_herd", amount: Number(params[0]) })
	} else if (event === rf.HIST_BUILD_RESOURCE) {
		const [square, resource] = params
		add({ type: "use_shaman" })
		add({ type: "choose_shaman_resource", resource })
		add({ type: "place_resource", square })
	} else if (event === rf.HIST_BUILD_WATER) {
		const [square, rotation] = params
		add({ type: "use_rain" })
		add({ type: "place_water", square, rotation: Number(rotation) || 0 })
	} else if (event === rf.HIST_RAISE_MON) {
		add({ type: "raise_monument", square: params[0][0] })
		let ekwensuLeft = 0
		for (const extra of params.slice(1)) {
			if (Array.isArray(extra) && extra[0] === -1) ekwensuLeft = Number(extra[1]) || 0
		}
		const actor = Number.isInteger(playerIndex) ? playerIndex : store.gameflow.turnOrder[0]
		for (const good of params.slice(1)) {
			if (!Array.isArray(good) || good.length === 0 || good[0] === -1 || good[0] === -2) continue
			for (let i = 0; i < good.length; i += 2) {
				const craft = good[i]
				const resourcesRaw = good[i + 1]
				if (!Array.isArray(craft) || craft.length < 3 || !Number.isInteger(craft[0]) || craft[0] < 0) continue
				const ownerIndex = (store.players || []).findIndex((p) => (p.craftsmen || []).some((c) => c[0] === craft[0]))
				let ekwensu = 0
				if (ekwensuLeft > 0 && ownerIndex >= 0 && ownerIndex !== actor) {
					const owner = store.players[ownerIndex]
					if ((owner.god || []).some((g) => g[0] === rf.EKWENSU)) {
						ekwensu = Math.min(ekwensuLeft, Math.max(0, Number(craft[2]) || 0))
						ekwensuLeft -= ekwensu
					}
				}
				add({ type: "choose_offering_craftsman", primary_sq: craft[0], ekwensu_use: ekwensu })
				const resources = Array.isArray(resourcesRaw) ? resourcesRaw.filter((r) => Number.isInteger(r) && r >= 0) : []
				const isSecondary = craft[0] >= 0 && (() => {
					const tile = store.players?.[ownerIndex]?.craftsmen?.find((c) => c[0] === craft[0])?.[1]
					return [rf.SCULPTOR_TILE, rf.VESSEL_MAKER_TILE, rf.THRONE_MAKER_TILE].includes(tile)
				})()
				if (isSecondary && resources.length === 0) {
					add({ type: "skip_secondary_resource" })
				} else {
					for (const resource of resources) add({ type: "choose_offering_resource", square: resource })
				}
			}
		}
	}
}

export async function refreshPosition() {
	const personal = usePersonalStore()
	const response = await fetch("/TGT/data/1/", {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
		body: JSON.stringify({ gameID: personal.gameID, seat: personal.pov }),
	})
	const data = await response.json()
	if (!response.ok) throw new Error(data.error || "Could not load the position.")
	applyPosition(data)
	return data
}

export function csrfToken() {
	const input = document.querySelector("[name=csrfmiddlewaretoken]")
	if (input) return input.value
	const match = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("csrftoken="))
	return match ? decodeURIComponent(match.slice("csrftoken=".length)) : ""
}

function randomActionID() {
	const bytes = crypto.getRandomValues(new Uint8Array(16))
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function commitActions(actions, actionType = "move") {
	if (submitting) return { ok: false, skipped: true }
	const personal = usePersonalStore()
	const store = useModelStore()
	submitting = true
	try {
		const payload = { action: actionType, gameID: personal.gameID, seat: personal.pov, latestUpdate: personal.latestUpdate, rulesVersion: window.initData?.rulesVersion ?? 1, actionID: randomActionID() }
		if (actionType === "aiMove") payload.move = actions[0]
		else payload.actions = actions
		const response = await fetch("/TGT/processTGTturn/", {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
			body: JSON.stringify(payload),
		})
		const data = await response.json()
		if (!response.ok) {
			const err = new Error(data.error || "The move could not be saved.")
			err.data = data
			throw err
		}
		if (data.syncError) {
			await refreshPosition()
			return { ok: false, sync: true }
		}
		draftActions = []
		if (data.state !== undefined && data.latestUpdate === undefined) return { ok: true, data }
		applyPosition(data)
		return { ok: true, data }
	} catch (error) {
		store.gameMessages.errorText = error.message || "The move could not be saved."
		if (error?.data?.reload) {
			try {
				await refreshPosition()
			} catch {
				// Keep the original error visible.
			}
		}
		return { ok: false, error }
	} finally {
		submitting = false
	}
}

export async function submitTurn() {
	const store = useModelStore()
	if (submitting) return false
	const actions = [...draftActions]
	const phase = store.gameflow.phase
	if (phase === rf.PHASE_BUILD) {
		if (actions.length === 0) {
			store.gameMessages.errorText = "No actions taken."
			return false
		}
		const hasOpenRaise = actions.some((a, idx) => a.type === "raise_monument" && !actions.slice(idx + 1).some((b) => b.type === "finish_raise"))
		if (hasOpenRaise) actions.push({ type: "finish_raise" })
		actions.push({ type: "end_turn" })
	} else if (actions.length === 0) {
		store.gameMessages.errorText = "Choose a monument to place."
		return false
	}
	const result = await commitActions(actions)
	return result.ok
}

export async function submitAiMove(move) {
	const result = await commitActions([move], "aiMove")
	return result.ok
}
