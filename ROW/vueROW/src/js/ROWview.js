/**
 * View helpers for ROW: image/asset resolution and display labels.
 *
 * All ROW/ROW2 art and sounds live under ROW/static/ROW/images. Vite cannot
 * statically rewrite a dynamic `new URL(...)`, so we use the site's absolute
 * static prefix (as the other games do). It resolves against the page origin,
 * working with Django serving static in both dev and prod.
 */
import i18n from "../i18n"
import { ActionType, Status } from "./ROWcore"
import { ADMIN_FIELDS } from "./ROWadmin"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { BOT_NAME, COLOURS } from "./ROWreference"

export function displayName(name) {
	if (useModelStore().missingPlayers.includes(name)) return BOT_NAME
	return useModelStore().displayNames[name] || name
}

export function displayColour(player) {
	const colour = player?.color
	if (!colour) return "red"
	const raw = globalThis.window?.initData?.preferredROWoptions?.[0]
	const index = raw === "" || raw == null ? -1 : Number(raw)
	const preferred = Number.isInteger(index) && index >= 0 ? COLOURS[index] : COLOURS.includes(raw) ? raw : null
	const ownColour = useModelStore().state?.players.find(p => p.name === usePersonalStore().name)?.color
	if (ownColour && preferred) {
		if (colour === ownColour) return preferred.toLowerCase()
		if (colour === preferred) return ownColour.toLowerCase()
	}
	return colour.toLowerCase()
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
	if (image === "icon-chat") return asset("images/icon-chat.svg")
	if (image === "icon-stop") return asset("images/icon-stop.svg")
	if (image === "icon-notebook") return asset("images/icon-notebook.svg")
	if (image === "icon-scroll") return asset("images/icon-scroll.svg")
	if (image === "icon-replay") return asset("images/icon-replay.svg")
	if (image === "icon-building") return asset("images/row/icons/building.jpg")
	if (image === "icon-objectives") return asset("images/row/icons/objectives.jpg")
	if (image === "icon-auxiliary") return asset("images/row/icons/auxiliary.png")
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

/** Describe one admin edit's field changes for the history panel. */
export function describeAdminChanges(changes) {
	return (changes ?? [])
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
	return i18n.global.t("app.waitingForOthers")
}
