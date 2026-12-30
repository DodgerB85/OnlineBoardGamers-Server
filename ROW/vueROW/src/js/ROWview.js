/**
 * View helpers for ROW: image/asset resolution and display labels.
 *
 * All ROW/ROW2 art and sounds live under ROW/static/ROW/images. Vite cannot
 * statically rewrite a dynamic `new URL(...)`, so we use the site's absolute
 * static prefix (as the other games do). It resolves against the page origin,
 * working with Django serving static in both dev and prod.
 */
import i18n from "../i18n"
import { ActionType, Status, unlockableLabel } from "./ROWcore"
import { ADMIN_FIELDS, expandAdminChanges } from "./ROWadmin"
import { useModelStore } from "../stores/ROWstore"
import { CITY_POSITIONS, RTTN_CITY_SPOTS, TRAIL_SPOTS } from "./ROWmap"
import { cityStrip } from "./ROWdata"
import { usePersonalStore } from "../stores/ROWpersonal"
import {
	BOT_NAME,
	CATTLE_CARD_VALUE,
	TRAIL_ART_BUILDING_BASE,
	TRAIL_ART_BUILDING_VALUES,
	TRAIL_ART_COLOUR_VALUES,
	TRAIL_ART_HAZARD_BASE,
	TRAIL_ART_HAZARD_VALUES,
	TRAIL_ART_NEUTRAL_BASE,
	TRAIL_ART_NEUTRAL_VALUES,
	TRAIL_ART_TEEPEE_BASE,
	TRAIL_ART_TEEPEE_VALUES,
} from "./ROWreference"

export function displayName(name) {
	if (useModelStore().missingPlayers.includes(name)) return BOT_NAME
	return useModelStore().displayNames[name] || name
}

/** History and final results keep a departed human's own name, marked as the loser. */
export function historyName(name) {
	if (!name) return ""
	const store = useModelStore()
	if (!store.missingPlayers.includes(name)) return displayName(name)
	return `${store.displayNames[name] || name} (L)`
}

export function displayColour(player) {
	const colour = player?.color
	if (!colour) return "red"
	return String(usePersonalStore().getCorrectedColour(colour)).toLowerCase()
}

const STATIC_BASE = "/static/ROW/"

function asset(path) {
	return STATIC_BASE + path
}

export function getImage(image) {
	if (image === "icon-house") return asset("images/icon-house.svg")
	if (image === "icon-nextGame") return asset("images/icon-nextGame.svg")
	if (image === "icon-rulebook") return asset("images/icon-rulebook.svg")
	if (image === "icon-info") return asset("images/icon-info.svg")
	if (image === "icon-help") return asset("images/icon-help.svg")
	if (image === "icon-rewind") return asset("images/icon-rewind.svg")
	if (image === "ROWbox") return asset("images/row/box.jpg")
	if (image === "icon-chat") return asset("images/icon-chat.svg")
	if (image === "icon-stop") return asset("images/icon-stop.svg")
	if (image === "icon-notebook") return asset("images/icon-notebook.svg")
	if (image === "icon-scroll") return asset("images/icon-scroll.svg")
	if (image === "icon-replay") return asset("images/icon-replay.svg")
	if (image === "icon-building") return asset("images/row/icons/building.jpg")
	if (image === "icon-objectives") return asset("images/row/icons/objectives.jpg")
	if (image === "icon-auxiliary") return asset("images/row/icons/auxiliary.png")
	if (image === "icon-dollar") return asset("images/row/icons/dollar.jpg")
	if (image === "icon-certificate") return asset("images/row/icons/certificate.jpg")
	if (image === "icon-vp") return asset("images/row/icons/vp.jpg")
	if (image === "icon-danger") return asset("images/row/icons/danger.jpg")
	if (image === "icon-check") return asset("images/row/icons/check.jpg")
	if (image === "icon-exchange") return asset("images/row/icons/exchange_token.jpg")
	if (image === "icon-locomotive") return asset("images/row/icons/locomotive.svg")
	if (image === "resign") return asset("images/resign.webp")
	return ""
}

export function editionImage(edition, name) {
	return asset(`images/row${edition === "SECOND" ? "2" : ""}/${name}`)
}

export function boardImage(edition) {
	return editionImage(edition, "board.jpg")
}

export function buildingImage(edition, building, color) {
	return editionImage(edition, `buildings/${building}_${color.toLowerCase()}.jpg`)
}

/** Card backs. (Static template attributes are compiled into module imports by Vite.) */
export function cardBackImage() {
	return asset("images/row/cards/back.jpg")
}

export function cardBackGreyImage() {
	return asset("images/row/cards/back_grey.jpg")
}

/** Card artwork for a cattle or objective card (accepts an objective id string). */
export function cardImage(card) {
	if (!card) return ""
	const type = typeof card === "string" ? null : card.type
	if (type && CATTLE_CARD_VALUE[type] !== undefined) {
		if (type === "SIMMENTAL") return `/static/ROW/images/row2/cards/simmental${card.value ?? CATTLE_CARD_VALUE[type]}.jpg`
		return asset(`images/row/cards/${type.toLowerCase()}.jpg`)
	}
	const id = typeof card === "string" ? card : card.id
	if (!id) return ""
	if (id.startsWith("GAIN2_")) return asset(`images/row/cards/2_${id.slice(6).toLowerCase()}.jpg`)
	return asset(`images/row/cards/${id.toLowerCase()}.jpg`)
}

export function workerImage(worker) {
	return asset(`images/row/${worker.toLowerCase()}.jpg`)
}

export function teepeeImage(teepee) {
	return asset(`images/row/teepee_${teepee.toLowerCase()}.jpg`)
}

export function hazardImage(type, hand) {
	return asset(`images/row/${type.toLowerCase()}_${hand.toLowerCase()}.jpg`)
}

export function jobMarketTokenImage() {
	return asset("images/row/job_market_token.jpg")
}

export function exchangeTokenImage() {
	return asset("images/row/icons/exchange_token.jpg")
}

const STATION_MASTER_IMAGES = {
	GAIN_2_DOLLARS_POINT_FOR_EACH_WORKER: "point_per_worker.jpg",
	REMOVE_HAZARD_OR_TEEPEE_POINTS_FOR_EACH_2_OBJECTIVE_CARDS: "points_per_2_objective_cards.jpg",
	PERM_CERT_POINTS_FOR_EACH_2_HAZARDS: "points_per_pair_hazards.jpg",
	PERM_CERT_POINTS_FOR_TEEPEE_PAIRS: "points_per_pair_teepees.jpg",
	PERM_CERT_POINTS_FOR_EACH_2_CERTS: "points_per_2_certs.jpg",
	TWO_PERM_CERTS: "sm/2_perm_certs.jpg",
	TWELVE_DOLLARS: "sm/12_dollars.jpg",
	PERM_CERT_POINTS_PER_2_STATIONS: "sm/points_per_2_stations.jpg",
	GAIN_2_CERTS_POINTS_PER_BUILDING: "sm/2_certs.jpg",
	PLACE_BRANCHLET_POINTS_PER_2_EXCHANGE_TOKENS: "sm/place_branchlet.jpg",
	GAIN_EXCHANGE_TOKEN_POINTS_PER_AREA: "sm/points_per_area.jpg",
	GAIN_5_DOLLARS_OR_TAKE_CATTLE_CARD: "mt/gain5_take3card.jpg",
	HIRE_WORKER_PLUS_2: "mt/hire_worker_plus2.jpg",
	REMOVE_2_CARDS: "mt/remove_2_cards.jpg",
	MOVE_ENGINE_3_FORWARD: "mt/move_engine_3.jpg",
	PLACE_BUILDING_FOR_FREE: "mt/place_building_free.jpg",
}

export function stationMasterImage(master) {
	const file = STATION_MASTER_IMAGES[master]
	return file ? asset(`images/row/${file}`) : ""
}

/** History entries are not engine actions, so they have their own labels. */
const HISTORY_LABELS = {
	UNDO: "row.history.undo",
	END_TURN: "row.history.endTurn",
	SKIP: "row.history.skip",
	RESIGN: "row.history.resign",
	KICKOUT: "row.history.kickout",
	REWIND: "row.history.rewind",
	ADMIN_EDIT: "row.history.adminEdit",
	RESET_WHOLE_TURN: "row.history.resetWholeTurn",
}

// Label sets taken from the reference Angular `gwt`/`gwt2` locale. Object 2
// actions and station master tiles only carry their keys in those namespaces.
const ACTION_LABEL_NAMESPACES = ["row.actions.buttons", "row2.actions.buttons", "row.actions.descriptions", "row.popover.stationMaster", "row.popover.mediumTownTile"]

/** Human-readable label for an action type (falls back to a prettified enum). */
export function humanizeAction(a) {
	if (HISTORY_LABELS[a]) return i18n.global.t(HISTORY_LABELS[a])
	for (const ns of ACTION_LABEL_NAMESPACES) {
		const key = `${ns}.${a}`
		if (i18n.global.te(key)) return i18n.global.t(key)
	}
	return String(a)
		.replace(/_/g, " ")
		.toLowerCase()
		.replace(/^\w/, (c) => c.toUpperCase())
}

/** Readable label for a trail/city/town key: "KANSAS_CITY" -> "Kansas City". */
export function locationLabel(name) {
	if (!name) return ""
	return String(name)
		.split("_")
		.map((word) =>
			word
				.split("-")
				.map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
				.join("-"),
		)
		.join(" ")
}

const historyImage = (name, cls = "historyImg") => {
	const img = getImage(name)
	return img ? { img, cls } : null
}
const historyText = (text, cls = "historyText") => (text == null ? null : { text: String(text), cls })
const historyArrow = (arrow = "→") => historyText(arrow, "historyArrow")
const historyDisc = (colour) => ({ disc: true, colour })
const historyPlayerChip = (name) => {
	const player = (useModelStore().state?.players ?? []).find((p) => p.name === name)
	const colour = player ? displayColour(player) : "red"
	return { chip: historyName(name), style: { backgroundColor: colour, color: colour === "yellow" || colour === "white" ? "black" : "white" } }
}
const historyBankChip = () => ({ chip: i18n.global.t("row.history.bank"), style: { backgroundColor: "#6b7280", color: "white" } })

/** Compact trail-spot artwork id captured in history (0 = no artwork). */
export function trailArtId(name) {
	if (!name) return 0
	const store = useModelStore()
	const state = store.state
	const loc = state?.trail?.locations?.get?.(name)
	if (loc?.building?.name) {
		if (loc.building.player) {
			const owner = (state.players ?? []).find((player) => player.name === loc.building.player)
			const buildingIndex = TRAIL_ART_BUILDING_VALUES.indexOf(loc.building.name)
			const colourIndex = TRAIL_ART_COLOUR_VALUES.indexOf(String(owner?.color ?? "").toUpperCase())
			if (buildingIndex >= 0 && colourIndex >= 0) {
				return TRAIL_ART_BUILDING_BASE + buildingIndex * TRAIL_ART_COLOUR_VALUES.length + colourIndex
			}
		} else {
			const neutralIndex = TRAIL_ART_NEUTRAL_VALUES.indexOf(String(loc.building.name).toUpperCase())
			if (neutralIndex >= 0) return TRAIL_ART_NEUTRAL_BASE + neutralIndex
		}
	}
	if (loc?.hazard) {
		const hazardIndex = TRAIL_ART_HAZARD_VALUES.findIndex(([type, hand]) => type === loc.hazard.type && hand === loc.hazard.hand)
		if (hazardIndex >= 0) return TRAIL_ART_HAZARD_BASE + hazardIndex
	}
	if (loc?.teepee) {
		const teepeeIndex = TRAIL_ART_TEEPEE_VALUES.indexOf(loc.teepee)
		if (teepeeIndex >= 0) return TRAIL_ART_TEEPEE_BASE + teepeeIndex
	}
	const label = String(name)
	if (/^[A-G]$/.test(label)) return TRAIL_ART_NEUTRAL_BASE + TRAIL_ART_NEUTRAL_VALUES.indexOf(label)
	const hazard = label.match(/^(FLOOD|DROUGHT|ROCKFALL)-\d+$/)
	if (hazard) {
		const hazardIndex = TRAIL_ART_HAZARD_VALUES.findIndex(([type, hand]) => type === hazard[1] && hand === "GREEN")
		if (hazardIndex >= 0) return TRAIL_ART_HAZARD_BASE + hazardIndex
	}
	if (/^TEEPEE--?\d+$/.test(label)) return TRAIL_ART_TEEPEE_BASE
	return 0
}

/** Artwork id for a hazard or teepee Kansas City tile (0 = none). */
export function foresightArtId(tile) {
	if (tile?.hazard) {
		const index = TRAIL_ART_HAZARD_VALUES.findIndex(([type, hand]) => type === tile.hazard.type && hand === tile.hazard.hand)
		return index >= 0 ? TRAIL_ART_HAZARD_BASE + index : 0
	}
	const index = TRAIL_ART_TEEPEE_VALUES.indexOf(tile?.teepee)
	return index >= 0 ? TRAIL_ART_TEEPEE_BASE + index : 0
}

/** Resolve a compact trail-spot artwork id to its image path. */
export function trailArtImage(artId) {
	const art = Number(artId)
	if (!Number.isInteger(art) || art <= 0) return ""
	const edition = useModelStore().game?.edition ?? "FIRST"
	if (art >= TRAIL_ART_BUILDING_BASE) {
		const index = art - TRAIL_ART_BUILDING_BASE
		const building = TRAIL_ART_BUILDING_VALUES[Math.floor(index / TRAIL_ART_COLOUR_VALUES.length)]
		const colour = TRAIL_ART_COLOUR_VALUES[index % TRAIL_ART_COLOUR_VALUES.length]
		if (!building || !colour) return ""
		const corrected = usePersonalStore().getCorrectedColour(colour)
		return buildingImage(edition, building, corrected)
	}
	if (art >= TRAIL_ART_TEEPEE_BASE) {
		const colour = TRAIL_ART_TEEPEE_VALUES[art - TRAIL_ART_TEEPEE_BASE]
		return colour ? teepeeImage(colour) : ""
	}
	if (art >= TRAIL_ART_HAZARD_BASE) {
		const pair = TRAIL_ART_HAZARD_VALUES[art - TRAIL_ART_HAZARD_BASE]
		return pair ? hazardImage(pair[0], pair[1]) : ""
	}
	if (art >= TRAIL_ART_NEUTRAL_BASE) {
		const neutral = TRAIL_ART_NEUTRAL_VALUES[art - TRAIL_ART_NEUTRAL_BASE]
		return neutral ? editionImage("FIRST", `${neutral.toLowerCase()}.jpg`) : ""
	}
	return ""
}

/** Legacy artwork lookup for history rows saved before art ids were captured. */
function trailLocationImage(name) {
	return trailArtImage(trailArtId(name))
}

/** Board crop for a city, Kansas City or the start space, which have no artwork of their own. */
function historyPlace(name) {
	const game = useModelStore().game
	if (!game) return null
	const rttnSpot = game.isRailsToTheNorth() && RTTN_CITY_SPOTS[name]
	if (rttnSpot) return { crop: { href: editionImage(game.edition, "rttn.jpg"), width: 800, height: 250, rect: rttnSpot.rect }, title: locationLabel(name) }
	const rect = TRAIL_SPOTS[name] ?? CITY_POSITIONS[cityStrip(game.edition, false).indexOf(name)]?.rect
	return rect ? { crop: { href: boardImage(game.edition), width: 800, height: 800, rect }, title: locationLabel(name) } : null
}

const historyLoc = (name, artId) => {
	if (!name) return null
	const img = artId !== undefined && artId !== null ? trailArtImage(artId) : trailLocationImage(name)
	return img ? { img, cls: "historyLocationImg" } : historyPlace(name) ?? historyText(locationLabel(name), "historyLoc")
}
const historyCount = (value) => historyText(value ?? 0, "historyCount")
const historyCard = (card) => {
	const img = cardImage(card)
	return img ? { img, cls: "historyCardImg" } : null
}
const historyWorker = (worker) => (worker ? { img: workerImage(worker), cls: "historyWorkerImg" } : null)
const historyMoney = (amount) => [historyImage("icon-dollar"), historyCount(amount)]

/** +$N / -$N and certificate tokens for a stored [dDollars, dCertificates, certTotal?] history delta. */
export function historyDeltaTokens(delta, { dollars = true } = {}) {
	const signed = (n) => (n > 0 ? `+${n}` : `−${-n}`)
	const cls = (n) => (n > 0 ? "historyGain" : "historyLoss")
	const [dDollars, certificates, certTotal] = Array.isArray(delta) ? delta : []
	const certText = certificates && Number.isInteger(certTotal) ? `${signed(certificates)} (${certTotal})` : certificates ? signed(certificates) : null
	return [
		dollars && dDollars && historyText(`${signed(dDollars)}$`, cls(dDollars)),
		certificates ? historyImage("icon-certificate") : null,
		certText ? historyText(certText, cls(certificates)) : null,
	].filter(Boolean)
}

/** True when a delivery row carries the Kansas City sale breakdown (and its labelled net income). */
export function historyShowsIncome(action) {
	return action?.type === ActionType.DELIVER_TO_CITY && (action.soldValue !== undefined || Array.isArray(action.cattleCards))
}

/** Tokens parsed from the action name for the "discard X to gain Y" family. */
function rewardTokens(type) {
	const tokens = []
	const dollars = type.match(/(\d+)_DOLLARS?(?:_|$)/)
	if (dollars) tokens.push(...historyMoney(dollars[1]))
	if (type.includes("OBJECTIVE_CARD")) tokens.push(historyImage("icon-objectives"))
	if (type.includes("MOVE_ENGINE")) tokens.push(historyImage("icon-locomotive"))
	if (type.includes("AUXILIARY_ACTION")) tokens.push(historyImage("icon-auxiliary"))
	return tokens.filter(Boolean)
}

/** Small picture tokens describing one history action, so the panel shows icons instead of prose. */
export function historyActionTokens(action, colour = "red") {
	const type = action?.type
	if (!type) return []
	const tokens = []
	const push = (...items) => items.filter(Boolean).forEach((item) => tokens.push(item))
	const done = () => tokens
	const edition = useModelStore().game?.edition ?? "FIRST"

	if (action.steps?.length) {
		push(action.from && historyLoc(action.from, action.fromArt), historyDisc(colour))
		action.steps.forEach((step, index) => {
			const art = action.stepArts?.[index] ?? (index === action.steps.length - 1 ? action.toArt : undefined)
			push(historyArrow(), historyLoc(step, art))
		})
		for (const [player, fee] of Object.entries(action.playerFees ?? {})) {
			push(historyPlayerChip(player), historyText(`+${fee}$`, "historyGain"))
		}
		if (action.bankFees) push(historyBankChip(), historyText(`+${action.bankFees}$`, "historyGain"))
		return done()
	}

	if (type === ActionType.PLACE_BID) {
		push(historyImage("icon-vp"), historyCount(action.points))
		return done()
	}
	if (type === ActionType.BUY_CATTLE) {
		for (const card of action.cattleCards ?? []) push(historyCard(card))
		push(...historyMoney(action.dollars ?? 0))
		push(historyWorker("COWBOY"), historyCount(action.cowboys ?? 0))
		return done()
	}
	if (type === ActionType.DELIVER_TO_CITY) {
		push(historyImage("icon-locomotive"), historyArrow(), historyLoc(action.city))
		if (historyShowsIncome(action)) {
			const cards = action.cattleCards ?? []
			const bestByType = new Map()
			for (const card of cards) {
				if (card?.type && CATTLE_CARD_VALUE[card.type] !== undefined) {
					const value = card.value ?? CATTLE_CARD_VALUE[card.type]
					bestByType.set(card.type, Math.max(bestByType.get(card.type) ?? 0, value))
				}
			}
			const countedTypes = new Set()
			// Each cattle type counts once (its best card); duplicate cards still show, dimmed.
			let computedValue = 0
			for (const value of bestByType.values()) computedValue += value
			push(historyText(i18n.global.t("row.history.sold"), "historySaleLabel"))
			for (const card of cards) {
				const isCattle = card?.type && CATTLE_CARD_VALUE[card.type] !== undefined
				const value = isCattle ? card.value ?? CATTLE_CARD_VALUE[card.type] : null
				const counted = !isCattle || (value === bestByType.get(card.type) && !countedTypes.has(card.type))
				if (isCattle && counted) countedTypes.add(card.type)
				push({ saleCard: card, value, counted })
			}
			const soldValue = action.soldValue ?? computedValue
			push(historyText(`= ${soldValue}$`, "historySaleTotal"))
			const certificates = Number(action.certificates) || 0
			if (certificates > 0) push(historyText(`${i18n.global.t("row.history.certificates")} +${certificates}`, "historyGain"))
			const bonus = action.city === "KANSAS_CITY" ? (edition === "SECOND" ? 4 : 6) : 0
			if (bonus > 0) push(historyText(`${i18n.global.t("row.history.kcBonus")} +${bonus}$`, "historyGain"))
			const transport = Number(action.transport) || 0
			if (transport > 0) push(historyText(`${i18n.global.t("row.history.transport")} −${transport}$`, "historyLoss"))
			const net = soldValue + certificates + bonus - transport
			const signedNet = net > 0 ? `+${net}` : net < 0 ? `−${-net}` : "0"
			push(historyText(`${i18n.global.t("row.history.income")} ${signedNet}$`, net < 0 ? "historyLoss" : "historyGain"))
		}
		return done()
	}
	if (type === ActionType.EXTRAORDINARY_DELIVERY) {
		push(historyImage("icon-locomotive"), historyArrow(), historyText(action.to, "historySpace"))
		return done()
	}
	if (type === ActionType.DISCARD_CARD || type === ActionType.REMOVE_CARD) {
		push(action.card ? historyCard(action.card) : { img: cardBackImage(), cls: "historyCardImg" })
		push(historyText("✕", "historyCross"))
		return done()
	}
	if (type === ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES) {
		push(action.objectiveCard ? historyCard(action.objectiveCard) : historyImage("icon-objectives"), historyArrow())
		return done()
	}
	if (type === ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET) {
		push(historyCard({ type: action.cattleType }), historyArrow(), historyText("●", "historyBranchlet"))
		return done()
	}
	const cattleDiscard = type.startsWith("DISCARD_1_") || type.startsWith("DISCARD_PAIR") || type.startsWith("DISCARD_CATTLE")
	if (cattleDiscard) {
		const cattleType = action.cattleType ?? ["JERSEY", "GUERNSEY", "BLACK_ANGUS", "DUTCH_BELT", "HOLSTEIN"].find((name) => type.includes(`_${name}`))
		for (let i = 0; i < (type.startsWith("DISCARD_PAIR") ? 2 : 1); i++) push(historyCard({ type: cattleType }))
		push(historyArrow())
		push(...(type === ActionType.DISCARD_1_GUERNSEY ? historyMoney(2) : rewardTokens(type)))
		return done()
	}
	if (type === ActionType.UPGRADE_SIMMENTAL) {
		push(historyCard(action.card?.type === "SIMMENTAL" ? action.card : { type: "SIMMENTAL" }), historyText("↑", "historyArrow"))
		return done()
	}
	if (type === ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD) {
		push(historyCard(action.card))
		return done()
	}
	if (type === ActionType.TAKE_OBJECTIVE_CARD || type === ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND) {
		push(action.objectiveCard ? historyCard(action.objectiveCard) : historyImage("icon-objectives"))
		return done()
	}
	if (type === ActionType.PLAY_OBJECTIVE_CARD) {
		push(action.objectiveCard ? historyCard(action.objectiveCard) : historyImage("icon-objectives"), historyImage("icon-check"))
		return done()
	}
	if (type === ActionType.PLACE_BUILDING || type === ActionType.PLACE_CHEAP_BUILDING || type === ActionType.PLACE_BUILDING_FOR_FREE) {
		if (action.building) {
			push({ img: buildingImage(edition, action.building, colour), cls: "historyTileImg" })
		} else {
			push(historyLoc(action.location, action.locationArt))
		}
		return done()
	}
	if ([ActionType.REMOVE_HAZARD, ActionType.REMOVE_HAZARD_FOR_2_DOLLARS, ActionType.REMOVE_HAZARD_FOR_5_DOLLARS, ActionType.REMOVE_HAZARD_FOR_FREE].includes(type)) {
		const cost = type === ActionType.REMOVE_HAZARD_FOR_2_DOLLARS ? 2 : type === ActionType.REMOVE_HAZARD_FOR_5_DOLLARS ? 5 : 0
		push(historyLoc(action.location, action.locationArt) ?? historyImage("icon-danger"))
		if (cost) push(...historyMoney(cost))
		return done()
	}
	if (type === ActionType.TRADE_WITH_TRIBES) {
		push(historyLoc(action.location, action.locationArt) ?? { img: teepeeImage("BLUE"), cls: "historyWorkerImg" })
		return done()
	}
	if (type === ActionType.USE_ADJACENT_BUILDING) {
		push(historyLoc(action.location, action.locationArt) ?? historyImage("icon-building"))
		return done()
	}
	if (type.startsWith("MOVE_ENGINE") || type.startsWith("PAY_1_DOLLAR") || type.startsWith("PAY_2_DOLLARS")) {
		push(historyImage("icon-locomotive"), historyArrow(type.includes("BACKWARDS") ? "←" : "→"), historyText(action.to, "historySpace"))
		push(...rewardTokens(type))
		return done()
	}
	if ([ActionType.UPGRADE_STATION, ActionType.DOWNGRADE_STATION, ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE, ActionType.UPGRADE_STATION_TOWN].includes(type)) {
		const station = useModelStore().state?.railroadTrack?.stations?.[action.station]
		push(historyImage("icon-locomotive"), historyArrow(type === ActionType.DOWNGRADE_STATION ? "↓" : "↑"))
		if (station?.space) push(historyText(station.space, "historySpace"))
		return done()
	}
	if (type === ActionType.APPOINT_STATION_MASTER) {
		push(historyWorker(action.worker), historyImage("icon-check"))
		return done()
	}
	if (type === ActionType.TAKE_BONUS_STATION_MASTER) {
		const img = stationMasterImage(action.stationMaster)
		push(img ? { img, cls: "historyTileImg" } : historyImage("icon-vp"))
		return done()
	}
	if (type.startsWith("CHOOSE_FORESIGHT")) {
		const tile = action.worker ? historyWorker(action.worker) : action.locationArt ? { img: trailArtImage(action.locationArt), cls: "historyWorkerImg" } : null
		// Rows saved before the tile was recorded only know the column choice.
		push(...(tile ? [tile] : [historyImage("icon-auxiliary"), historyCount((action.choice ?? 0) + 1)]))
		return done()
	}
	if (type === ActionType.UNLOCK_WHITE || type === ActionType.UNLOCK_BLACK_OR_WHITE) {
		push(historyImage("icon-auxiliary"), historyText("↑", "historyArrow"))
		if (action.unlock) push(historyText(unlockableLabel(action.unlock), "historyUnlock"))
		return done()
	}
	if (type === ActionType.SINGLE_AUXILIARY_ACTION || type === ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION) {
		push(historyImage("icon-auxiliary"), historyCount(type === ActionType.SINGLE_AUXILIARY_ACTION ? 1 : 2))
		return done()
	}
	if (type === ActionType.PLACE_BRANCHLET) {
		push(historyText("●", "historyBranchlet"), historyLoc(action.town))
		return done()
	}
	if ([ActionType.HIRE_WORKER, ActionType.HIRE_WORKER_PLUS_2, ActionType.HIRE_WORKER_MINUS_1, ActionType.HIRE_WORKER_MINUS_2].includes(type)) {
		const modifier = type === ActionType.HIRE_WORKER_PLUS_2 ? 2 : type === ActionType.HIRE_WORKER_MINUS_1 ? -1 : type === ActionType.HIRE_WORKER_MINUS_2 ? -2 : 0
		push(historyWorker(action.worker))
		if (modifier) push(historyImage("icon-dollar"), historyCount(modifier > 0 ? `+${modifier}` : modifier))
		return done()
	}
	if (type === ActionType.GAIN_1_DOLLAR_PER_ENGINEER) {
		push(historyWorker("ENGINEER"), historyArrow(), ...historyMoney(1))
		return done()
	}
	if (type === ActionType.GAIN_1_DOLLAR_PER_CRAFTSMAN) {
		push(historyWorker("CRAFTSMAN"), historyArrow(), ...historyMoney(1))
		return done()
	}
	if (type === ActionType.GAIN_2_DOLLARS_PER_BUILDING_IN_WOODS) {
		push(historyImage("icon-building"), historyArrow(), ...historyMoney(2))
		return done()
	}
	if (type === ActionType.GAIN_2_DOLLARS_PER_STATION) {
		push(historyImage("icon-locomotive"), historyArrow(), ...historyMoney(2))
		return done()
	}
	if (type === ActionType.GAIN_2_CERTIFICATES_AND_2_DOLLARS_PER_TEEPEE_PAIR) {
		push({ img: teepeeImage("GREEN"), cls: "historyWorkerImg" }, historyArrow(), ...historyMoney(2))
		return done()
	}
	if (type === ActionType.GAIN_1_CERTIFICATE_AND_1_DOLLAR_PER_BELL) {
		push(...historyMoney(1))
		return done()
	}
	if (type === ActionType.GAIN_1_CERTIFICATE_PER_BELL) {
		return done()
	}
	if (type === ActionType.MAX_CERTIFICATES) {
		return done()
	}
	if (type === ActionType.GAIN_EXCHANGE_TOKEN) {
		push(historyImage("icon-exchange"), historyCount(1))
		return done()
	}
	if (type === ActionType.USE_EXCHANGE_TOKEN) {
		push(historyImage("icon-exchange"), historyArrow(), { img: cardBackImage(), cls: "historyCardImg" })
		return done()
	}
	if (type.startsWith("DRAW_")) {
		const count = type.match(/DRAW_(\d+)_CARDS?/)
		if (type === ActionType.DRAW_UP_TO_COWBOYS) {
			push(historyWorker("COWBOY"), historyArrow(), { img: cardBackImage(), cls: "historyCardImg" })
		} else {
			push({ img: cardBackImage(), cls: "historyCardImg" })
			if (type === ActionType.DRAW_2_CATTLE_CARDS) push(historyCount(2))
			else if (count) push(historyCount(count[1]))
		}
		return done()
	}
	if (type.startsWith("GAIN_")) {
		push(...rewardTokens(type))
		return done()
	}
	return rewardTokens(type)
}

/** Describe one admin edit's field changes for the history panel. */
export function describeAdminChanges(changes) {
	return expandAdminChanges(changes)
		.map((change) => {
			const field = ADMIN_FIELDS.find((f) => f.key === change.field)
			const label = field ? (field.label ?? i18n.global.t(field.labelKey)) : change.field
			return `${label} ${change.from} → ${change.to}`
		})
		.join(", ")
}

/** One-line status shared by the turn bar and the action panel. */
export function actionPanelTitle(store) {
	const game = store.game
	if (!game) return i18n.global.t("app.waitingForOthers")
	if (game.isEnded()) return i18n.global.t("row.status.gameOver")
	if (store.state?.status === Status.BIDDING) return i18n.global.t("row.bidding.title")
	const actions = store.actions ?? []
	if (actions.includes(ActionType.MOVE)) return humanizeAction(ActionType.MOVE)
	if (actions.length) return humanizeAction(actions[0])
	// No live action means only End Turn is left: saying "waiting for others" on
	// the viewer's own turn is wrong. The banner still shows the current player.
	return ""
}
