<script setup>
import { isObjectiveCard, unlockableLabel } from "../js/ROWcore"
import { OBJECTIVE_CARD_TYPES } from "../js/ROWdata"
/**
 * Player table, ported from the boardgamefiesta GWT player-board.component
 * (GPL-3.0, Tom Wetjens): player_board_{color}.jpg backdrop, positioned worker
 * tiles, temporary-certificate markers, auxiliary-action circles and unlock
 * discs with the same coordinates as the original SVG.
 */
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import { SUPER_USERS } from "../js/ROWreference"
import * as view from "../js/ROWview"
import { groupDeckCards } from "../js/ROWplayer"
import { expandHistoryAction } from "../js/ROWfuncs"
import { useZoomPreview } from "../js/ROWzoom"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"
import PlayedObjectiveCard from "./PlayedObjectiveCard.vue"
import CardView from "./CardView.vue"
import ZoomOverlay from "./ZoomOverlay.vue"

const props = defineProps({ playerName: { type: String, default: "" } })

const { ActionType, Unlockable } = rf
const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const game = computed(() => {
	store.version
	return store.game
})

// Only the viewer's own board shows their hand; opponents and spectators see
// the public board (hand shown as card backs). In a practice (hotseat) game the
// viewer plays every seat, so every hand is shown.
const readonly = computed(() => {
	const g = game.value
	if (!g) return true
	if (personal.trainingGame) return false
	if (SUPER_USERS.includes(personal.name)) return props.playerName !== window.initData?.playerNames?.[personal.pov]
	if (!personal.name) return true
	return props.playerName !== personal.name
})

// Only this board can be acted on: the viewer's own seat, or (hotseat) the
// current player's seat.
const interactive = computed(() => {
	const g = game.value
	if (!g) return false
	if (personal.trainingGame || SUPER_USERS.includes(personal.name)) return props.playerName === g.currentPlayer
	return !!personal.name && props.playerName === personal.name
})
const actable = computed(() => interactive.value && controller.canAct())
const ps = computed(() => {
	const g = game.value
	if (!g) return null
	try {
		return props.playerName ? g.playerState(props.playerName) : g.currentPlayerState()
	} catch {
		return null
	}
})
const color = computed(() => {
	const g = game.value
	return view.displayColour(g?.state.players.find((p) => p.name === ps.value?.player))
})
const playerCount = computed(() => game.value?.state.players.length ?? 2)

const edition = computed(() => game.value?.edition ?? "FIRST")
const SECOND = computed(() => edition.value === "SECOND")
const rttn = computed(() => !!game.value?.isRailsToTheNorth())
/** Direct station upgrade: clicking an eligible player-board disc pays and places it in one step. */
const stationUpgradeOffer = computed(() => (actable.value && game.value ? map.stationUpgradeByDisc(game.value, store.actions) : null))

// Worker tiles: the reference draws count-1 tiles (the last one is the "free" worker).
const cowboys = computed(() => Math.max(0, (ps.value?.getNumberOfCowboys() ?? 0) - 1))
const craftsmen = computed(() => Math.max(0, (ps.value?.getNumberOfCraftsmen() ?? 0) - 1))
const engineers = computed(() => Math.max(0, (ps.value?.getNumberOfEngineers() ?? 0) - 1))

const tempCertificates = computed(() => ps.value?.tempCertificates ?? 0)

const certMarkers = [
	{ n: 0, y: 158 },
	{ n: 1, y: 198 },
	{ n: 2, y: 239 },
	{ n: 3, y: 280 },
	{ n: 4, y: 328 },
	{ n: 6, y: 389 },
]

// A disc is clickable (yellow) when an unlock action is live and this disc can
// still be removed. Clicking performs the unlock directly.
function discUnlockAction(d) {
	if (!actable.value || !ps.value) return null
	// Only the next disc in the pair can be removed: left first, then right.
	if ((ps.value.unlocked[d.u] ?? 0) !== d.nth - 1) return null
	if (!ps.value.canUnlock(d.u, game.value.isRailsToTheNorth())) return null
	if (!d.black && store.actions.includes(ActionType.UNLOCK_WHITE)) return ActionType.UNLOCK_WHITE
	if (store.actions.includes(ActionType.UNLOCK_BLACK_OR_WHITE)) return ActionType.UNLOCK_BLACK_OR_WHITE
	return null
}

function stationUpgradeDisc(d) {
	return map.stationUpgradeDiscAction(game.value, stationUpgradeOffer.value, d)
}

function discSelectable(d) {
	return !!(discUnlockAction(d) || stationUpgradeDisc(d))
}

function unlocked(u, atLeast = 1) {
	return (ps.value?.unlocked[u] ?? 0) >= atLeast
}

const auxRemoveCardAction = computed(() => (SECOND.value ? ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD_AND_GAIN_1_DOLLAR : ActionType.MOVE_ENGINE_1_BACKWARDS_TO_REMOVE_1_CARD))
const auxRemoveCard2Action = computed(() => (SECOND.value ? ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS_AND_GAIN_2_DOLLARS : ActionType.MOVE_ENGINE_2_BACKWARDS_TO_REMOVE_2_CARDS))

const AUX_ROW_DEFS = [
	{ id: "aux-dollar", y: 41, single: ActionType.GAIN_1_DOLLAR, double: ActionType.GAIN_2_DOLLARS },
	{ id: "aux-draw", y: 120, single: ActionType.DRAW_CARD, double: ActionType.DRAW_2_CARDS },
	{ id: "aux-move-engine-backwards", y: 204, single: ActionType.PAY_1_DOLLAR_AND_MOVE_ENGINE_1_BACKWARDS_TO_GAIN_1_CERTIFICATE, double: ActionType.PAY_2_DOLLARS_AND_MOVE_ENGINE_2_BACKWARDS_TO_GAIN_2_CERTIFICATES },
	{ id: "aux-move-engine-forward", y: 288, single: ActionType.PAY_1_DOLLAR_TO_MOVE_ENGINE_1_FORWARD, double: ActionType.PAY_2_DOLLARS_TO_MOVE_ENGINE_2_FORWARD },
]
const DRAW_ACTIONS = new Set([
	ActionType.DRAW_UP_TO_CARD,
	ActionType.DRAW_CARD,
	ActionType.DRAW_2_CARDS,
	ActionType.DRAW_3_CARDS,
	ActionType.DRAW_4_CARDS,
	ActionType.DRAW_5_CARDS,
	ActionType.DRAW_6_CARDS,
])

// The two printed helper circles: left = single action, right = double action.
const AUX_CIRCLE_X = { single: 38, double: 138 }
const AUX_CIRCLE_R = 27

const auxRows = computed(() => [...AUX_ROW_DEFS, {
	id: "aux-remove-card",
	y: 368,
	single: auxRemoveCardAction.value,
	double: auxRemoveCard2Action.value,
}].map((row) => ({ ...row, cy: row.y + 27 })))

/** Aux wrapper from a multi-action building waits for its printed region click. */
const waitingBuildingActions = computed(() => {
	const g = game.value
	if (!g) return []
	return map.unfocusedBuildingActions(g, store.actions, store.focusedBuildingAction)
})
/** Live actions whose targets/choices may light up now. */
const focusedActions = computed(() => store.actions.filter((a) => !waitingBuildingActions.value.includes(a)))

const auxWrapper = computed(() => {
	if (!actable.value) return null
	const wrapper = [ActionType.SINGLE_AUXILIARY_ACTION, ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION].find((a) => store.actions.includes(a)) ?? null
	if (!wrapper) return null
	if (waitingBuildingActions.value.includes(wrapper)) return null
	return wrapper
})

/** Actions the live single/double auxiliary wrapper still offers. */
function auxOfferedActions() {
	const g = game.value
	const p = ps.value
	if (!g || !p || !auxWrapper.value) return new Set()
	const list = auxWrapper.value === ActionType.SINGLE_AUXILIARY_ACTION ? g.unlockedSingleAuxiliaryActions(p) : g.unlockedSingleOrDoubleAuxiliaryActions(p)
	const out = new Set()
	for (const possible of list) for (const action of possible.getPossibleActions()) out.add(action)
	return out
}

function auxActionAvailable(action) {
	if (!actable.value || !auxWrapper.value) return false
	return auxOfferedActions().has(action)
}

function runAuxiliaryAction(action) {
	if (map.engineMoveRange(action, game.value)) {
		store.selectAction(action)
		return
	}
	controller.perform(DRAW_ACTIONS.has(action) ? { type: action, upTo: true } : { type: action })
}

const hoveredAuxRow = ref(null)

function activateAuxiliaryAction(action) {
	if (!actable.value || !auxWrapper.value || !auxActionAvailable(action)) return
	const needed = map.auxiliaryCardsToRemove(action)
	if (needed > hand.value.length) {
		store.gameMessages.errorText = t("row.errors.NO_CARDS_TO_REMOVE")
		return
	}
	hoveredAuxRow.value = null
	// The wrapper only opens the choice; the clicked circle is the player's pick.
	if (!controller.perform({ type: auxWrapper.value })) return
	runAuxiliaryAction(action)
}

/** RttN's extra auxiliary circle only opens the wrapper; the next click is a 2-value card. */
const branchletAction = ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET
const branchletCards = computed(() => {
	const cards = ps.value?.hand ?? []
	return cards.filter((card) => map.cardActionsFor(card, cards, [branchletAction]).length > 0)
})
const branchletSingleAvailable = computed(
	() =>
		actable.value &&
		!!auxWrapper.value &&
		(ps.value?.branchlets ?? 0) > 0 &&
		branchletCards.value.length > 0 &&
		auxActionAvailable(branchletAction),
)
const branchletDoubleAvailable = computed(() =>
	branchletSingleAvailable.value &&
	auxWrapper.value === ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION &&
	(ps.value?.hasAllUnlocked(Unlockable.AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET) ?? false),
)

function openBranchletAux(double = false) {
	if (!branchletSingleAvailable.value || (double && !branchletDoubleAvailable.value)) return
	controller.perform({ type: auxWrapper.value })
}

// The five printed bell spaces in player_rttn_*.jpg. Setup puts three branchlet
// tokens on each; the leftmost occupied space is emptied first.
const RTTN_BELL_X = [378, 446.5, 515, 583, 652]
const branchletTokens = computed(() => {
	const left = Math.max(0, Math.min(15, ps.value?.branchlets ?? 0))
	const occupied = Math.ceil(left / 3)
	const first = RTTN_BELL_X.length - occupied
	return RTTN_BELL_X.flatMap((cx, i) => {
		if (i < first) return []
		const count = i === first ? left - 3 * (occupied - 1) : 3
		return Array.from({ length: count }, (_, k) => ({ cx, cy: 120 - k * 16 }))
	})
})

// The extra player disc sits on the 2x action until its unlock is bought.
const RTTN_DISC = { u: Unlockable.AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET, cx: 269, cy: 110, black: false, nth: 2 }

// Unlock discs: [unlockable, cx, cy, color] (white = first disc of a pair).
const DISCS = [
	{ u: Unlockable.AUX_GAIN_DOLLAR, cx: 138, cy: 67, black: false, nth: 2 },
	{ u: Unlockable.AUX_DRAW_CARD_TO_DISCARD_CARD, cx: 140, cy: 146, black: false, nth: 2 },
	{ u: Unlockable.AUX_MOVE_ENGINE_BACKWARDS_TO_GAIN_CERT, cx: 42, cy: 230, black: false, nth: 1 },
	{ u: Unlockable.AUX_MOVE_ENGINE_BACKWARDS_TO_GAIN_CERT, cx: 142, cy: 230, black: false, nth: 2 },
	{ u: Unlockable.AUX_PAY_TO_MOVE_ENGINE_FORWARD, cx: 42, cy: 314, black: false, nth: 1 },
	{ u: Unlockable.AUX_PAY_TO_MOVE_ENGINE_FORWARD, cx: 142, cy: 314, black: false, nth: 2 },
	{ u: Unlockable.AUX_MOVE_ENGINE_BACKWARDS_TO_REMOVE_CARD, cx: 42, cy: 394, black: false, nth: 1 },
	{ u: Unlockable.AUX_MOVE_ENGINE_BACKWARDS_TO_REMOVE_CARD, cx: 142, cy: 396, black: false, nth: 2 },
	{ u: Unlockable.EXTRA_STEP_DOLLARS, cx: 282, cy: 70, black: true, nth: 1 },
	{ u: Unlockable.EXTRA_STEP_POINTS, cx: 342, cy: 70, black: true, nth: 1 },
	{ u: Unlockable.EXTRA_CARD, cx: 674, cy: 72, black: true, nth: 1 },
	{ u: Unlockable.EXTRA_CARD, cx: 758, cy: 72, black: true, nth: 2 },
	{ u: Unlockable.CERT_LIMIT_4, cx: 761, cy: 346, black: false, nth: 1 },
	{ u: Unlockable.CERT_LIMIT_6, cx: 761, cy: 404, black: true, nth: 1 },
]

function workerEligible(index, kind) {
	if (!actable.value || !store.actions.includes(ActionType.APPOINT_STATION_MASTER) || !ps.value) return false
	const total = kind === "cowboy" ? ps.value.getNumberOfCowboys() : kind === "craftsman" ? ps.value.getNumberOfCraftsmen() : ps.value.getNumberOfEngineers()
	return index === total - 2
}

function onWorker(kind) {
	if (actable.value && store.actions.includes(ActionType.APPOINT_STATION_MASTER)) {
		controller.perform({ type: ActionType.APPOINT_STATION_MASTER, worker: kind === "cowboy" ? "COWBOY" : kind === "craftsman" ? "CRAFTSMAN" : "ENGINEER" })
	}
}

function unlock(d) {
	const upgrade = stationUpgradeDisc(d)
	if (upgrade) {
		controller.perform({ type: upgrade.type }, { type: upgrade.unlock, unlock: d.u })
		return
	}
	const type = discUnlockAction(d)
	if (!type) return
	controller.perform({ type, unlock: d.u })
}

const hand = computed(() => ps.value?.hand ?? [])

// ---- hand selection (reference canSelectCard / selectCard) ----
const hoveredCard = ref(null)
const menu = ref(null)

const PAIR_ACTIONS = new Set([ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS, ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS])

function applicableCardActions(card) {
	if (!actable.value || !card) return []
	const actions = map.cardActionsFor(card, hand.value, focusedActions.value)
	// A building hotspot may have armed one specific action: keep the table focused on it.
	if (store.selectedAction) return actions.filter((a) => a === store.selectedAction)
	if (actions.length || !auxWrapper.value) return actions
	// A single/double auxiliary action can also offer card actions (e.g. the RttN
	// branchlet); they only become live after the wrapper is performed.
	return map.cardActionsFor(card, hand.value, [...auxOfferedActions()])
}

function canSelectCard(card) {
	return applicableCardActions(card).length > 0
}

/** The two cards a hovered card's pair action would discard (the engine takes the lowest values). */
const pairToDiscard = computed(() => {
	const i = hoveredCard.value
	const card = i === null ? null : hand.value[i]
	if (!card) return new Set()
	const pair = applicableCardActions(card).find((a) => PAIR_ACTIONS.has(a))
	if (!pair) return new Set()
	const same = hand.value
		.map((c, k) => ({ c, k }))
		.filter(({ c }) => isCattle(c) && c.type === card.type)
		.sort((a, b) => a.c.value - b.c.value)
	if (same.length < 2) return new Set()
	return new Set(same.slice(0, 2).map(({ k }) => k))
})

// Personal collections + card stacks (public info; shown on every board).
const drawStackSize = computed(() => ps.value?.drawStack.length ?? 0)
const discardSize = computed(() => ps.value?.discardPile.length ?? 0)
const drawDiscard = computed(() => (actable.value && game.value ? game.value.getDrawDiscardState?.() ?? null : null))
const drawsLeft = computed(() => drawDiscard.value?.drawsLeft ?? 0)
const discardsNeeded = computed(() => drawDiscard.value?.discardsNeeded ?? 0)
const showStack = ref(null) // "draw" | "drawHand" | "overall" | "discard" | "objectives" | "buildings"
const playedObjectives = computed(() => (ps.value?.objectives ?? []).map((id) => OBJECTIVE_CARD_TYPES[id]).filter(Boolean))
/** Private buildings still in this player's supply, in their own color. */
const buildings = computed(() => (ps.value?.buildings ?? []).map((name) => ({ name, img: view.buildingImage(edition.value, name, color.value) })))
const objectiveOutcomes = computed(() => game.value?.isEnded() ? game.value.scoreObjectives(ps.value).objectives : [])

// ---- building zoom: hover shows the tile at twice its size, a tap or click pins it ----
const { zoom: zoomedBuilding, enterZoom, leaveZoom, pinZoom, closeZoom } = useZoomPreview()
// Closing the tray must not leave a pinned zoom floating over the board.
watch(showStack, (stack) => {
	if (stack !== "buildings") closeZoom()
})
/** Display copy only: sorted by value so the pile's real order can never leak. */
function displayOrder(a, b) {
	return (a.value ?? 0) - (b.value ?? 0) || String(a.type ?? a.id ?? "").localeCompare(String(b.type ?? b.id ?? "")) || (a.points ?? 0) - (b.points ?? 0)
}
/** Cattle a player added during the game, from public history (used for old cards without an origin flag). */
const boughtCattleCounts = computed(() => {
	store.version
	const counts = {}
	const names = window.initData?.playerNames?.length ? window.initData.playerNames : game.value?.state?.playerOrder ?? []
	const seat = names.indexOf(props.playerName)
	if (seat < 0) return counts
	for (const entry of store.history ?? []) {
		if (entry?.[1] !== seat || !entry?.[3]?.[0]) continue
		const action = expandHistoryAction(entry[0], entry[3][0])
		if (action?.type === ActionType.BUY_CATTLE) {
			for (const card of action.cattleCards ?? []) if (card?.type) counts[card.type] = (counts[card.type] ?? 0) + 1
		} else if (action?.type === ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD) {
			const card = action.card ?? action.cattleCard
			if (card?.type) counts[card.type] = (counts[card.type] ?? 0) + 1
		}
	}
	return counts
})
const DECK_GROUP_DEFS = [
	{ key: "base", labelKey: "row.playerTable.deckBase" },
	{ key: "bought", labelKey: "row.playerTable.deckBought" },
	{ key: "objectives", labelKey: "row.playerTable.deckObjectives" },
]
function deckGroups(zone) {
	const groups = groupDeckCards(ps.value, zone, boughtCattleCounts.value)
	return DECK_GROUP_DEFS.map((group) => ({ ...group, cards: groups[group.key] }))
}
const combinedCardGroups = computed(() => deckGroups("drawHand"))
const overallCardGroups = computed(() => deckGroups("overall"))
const currentOtherGroups = computed(() => (showStack.value === "overall" ? overallCardGroups.value : combinedCardGroups.value))
const drawHandCount = computed(() => drawStackSize.value + hand.value.length)
const overallCount = computed(() => drawStackSize.value + hand.value.length + discardSize.value)
const viewedCards = computed(() => {
	const p = ps.value
	if (!p) return []
	if (showStack.value === "draw") return [...p.drawStack].filter(Boolean).sort(displayOrder)
	if (showStack.value === "discard") return [...p.discardPile].filter(Boolean)
	return []
})
function toggleStack(which) {
	showStack.value = showStack.value === which ? null : which
}
const collections = computed(() => {
	const p = ps.value
	return {
		masters: (p?.stationMasters ?? []).map((m) => ({ name: m, img: view.stationMasterImage(m) })),
		hazards: (p?.hazards ?? []).map((h) => ({ img: view.hazardImage(h.type, h.hand), label: t("row.playerTable.hazardTitle", { type: h.type, hand: h.hand, points: h.points }) })),
		teepees: (p?.teepees ?? []).map((tp) => ({ img: view.teepeeImage(tp), label: t("row.playerTable.teepeeTitle", { teepee: tp }) })),
		token: p?.jobMarketToken ?? false,
		exchangeTokens: p?.exchangeTokens ?? 0,
	}
})

// These effects have no board target, so the player-board counters are the click surface.
const DOLLAR_GAINS = new Set([
	ActionType.GAIN_1_DOLLAR,
	ActionType.GAIN_2_DOLLARS,
	ActionType.GAIN_3_DOLLARS,
	ActionType.GAIN_4_DOLLARS,
	ActionType.GAIN_5_DOLLARS,
	ActionType.GAIN_12_DOLLARS,
	ActionType.GAIN_1_DOLLAR_PER_ENGINEER,
	ActionType.GAIN_1_DOLLAR_PER_CRAFTSMAN,
	ActionType.GAIN_2_DOLLARS_PER_BUILDING_IN_WOODS,
	ActionType.GAIN_2_DOLLARS_PER_STATION,
	ActionType.GAIN_2_CERTIFICATES_AND_2_DOLLARS_PER_TEEPEE_PAIR,
	ActionType.GAIN_1_CERTIFICATE_AND_1_DOLLAR_PER_BELL,
])
const CERT_GAINS = new Set([
	ActionType.GAIN_1_CERTIFICATE,
	ActionType.GAIN_2_CERTIFICATES,
	ActionType.MAX_CERTIFICATES,
	ActionType.GAIN_2_CERTIFICATES_AND_2_DOLLARS_PER_TEEPEE_PAIR,
	ActionType.GAIN_1_CERTIFICATE_AND_1_DOLLAR_PER_BELL,
	ActionType.GAIN_1_CERTIFICATE_PER_BELL,
])
const EXCHANGE_ACTIONS = new Set([ActionType.GAIN_EXCHANGE_TOKEN, ActionType.USE_EXCHANGE_TOKEN])

const liveDollarGains = computed(() => focusedActions.value.filter((a) => DOLLAR_GAINS.has(a)))
const liveCertGains = computed(() => focusedActions.value.filter((a) => CERT_GAINS.has(a)))
const liveDraws = computed(() => focusedActions.value.filter((a) => DRAW_ACTIONS.has(a)))
const liveExchange = computed(() => focusedActions.value.filter((a) => EXCHANGE_ACTIONS.has(a)))
const canCollectDollars = computed(() => actable.value && liveDollarGains.value.length > 0)
const canCollectCerts = computed(() => actable.value && liveCertGains.value.length > 0)
const canDraw = computed(() => actable.value && liveDraws.value.length > 0)
const canUseExchange = computed(() => actable.value && liveExchange.value.length > 0)
const exchangeEdition = computed(() => edition.value === "SECOND" || (game.value?.isRailsToTheNorth() ?? false))

function performLive(actions) {
	if (actions.length === 1) {
		controller.perform({ type: actions[0] })
		return
	}
	if (actions.length > 1) menu.value = actions.map((a) => ({ label: view.humanizeAction(a), run: () => controller.perform({ type: a }) }))
}

function pickMenu(option) {
	menu.value = null
	option.run()
}

function collectDollars() {
	if (actable.value) performLive(liveDollarGains.value)
}
function collectCerts() {
	if (actable.value) performLive(liveCertGains.value)
}
function clickExchange() {
	if (!actable.value) return
	const action = liveExchange.value[0]
	const use = (a) => controller.perform(a === ActionType.USE_EXCHANGE_TOKEN ? { type: a, upTo: true } : { type: a })
	if (liveExchange.value.length === 1) use(action)
	else if (liveExchange.value.length > 1) menu.value = liveExchange.value.map((a) => ({ label: view.humanizeAction(a), run: () => use(a) }))
}
function performDraw(action) {
	controller.perform({ type: action, upTo: true })
}
function clickDrawPile() {
	if (readonly.value) {
		toggleStack("drawHand")
		return
	}
	if (!actable.value || !liveDraws.value.length) {
		toggleStack("draw")
		return
	}
	// The draw-up-to flow draws one card per click; a setup action starts it.
	if (liveDraws.value.includes(ActionType.DRAW_UP_TO_CARD)) {
		controller.perform({ type: ActionType.DRAW_UP_TO_CARD })
		return
	}
	if (liveDraws.value.length === 1) {
		performDraw(liveDraws.value[0])
		return
	}
	menu.value = liveDraws.value.map((a) => ({ label: view.humanizeAction(a), run: () => performDraw(a) }))
}

function isCattle(card) {
	return card && card.value !== undefined
}

function performCardAction(action, card) {
	switch (action) {
		case ActionType.DISCARD_CARD:
		case ActionType.REMOVE_CARD:
		case ActionType.UPGRADE_SIMMENTAL:
			// These engine actions take the whole card object.
			controller.perform({ type: action, card })
			return
		case ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES:
		case ActionType.PLAY_OBJECTIVE_CARD:
			controller.perform({ type: action, objectiveCard: card })
			return
		default:
			controller.perform({ type: action, cattleType: card.type })
	}
}

function performWrappedCardAction(action, card) {
	if (store.actions.includes(action)) {
		performCardAction(action, card)
		return
	}
	if (!auxWrapper.value) return
	if (!controller.perform({ type: auxWrapper.value })) return
	if (store.actions.includes(action)) performCardAction(action, card)
}

function selectCard(card) {
	const actions = applicableCardActions(card)
	if (!actions.length) return
	if (actions.length === 1) {
		performWrappedCardAction(actions[0], card)
		return
	}
	menu.value = actions.map((a) => ({ label: view.humanizeAction(a), run: () => performWrappedCardAction(a, card) }))
}
</script>

<template>
	<div v-if="ps" id="playerBoard" :class="{ historyGlow: !!store.historyHighlights.playerName && (store.historyHighlights.playerName === props.playerName || store.historyHighlights.playerName === ps.player) }" :style="{ borderColor: color }">
		<div class="header">
			<strong :style="{ color }">{{ view.displayName(ps.player) }}</strong>
			<span class="balance" :class="{ selectable: canCollectDollars }" :role="canCollectDollars ? 'button' : undefined" :tabindex="canCollectDollars ? 0 : undefined" @click="collectDollars" @keydown.enter.prevent="collectDollars" @keydown.space.prevent="collectDollars">${{ ps.balance }}</span>
			<span v-if="!readonly && ps.handValue()">{{ t('row.playerTable.handValue', { value: ps.handValue() }) }}</span>
			<span :class="{ selectable: canCollectCerts }" :role="canCollectCerts ? 'button' : undefined" :tabindex="canCollectCerts ? 0 : undefined" @click="collectCerts" @keydown.enter.prevent="collectCerts" @keydown.space.prevent="collectCerts">{{ t('row.playerTable.certs', { temp: ps.tempCertificates, total: ps.tempCertificates + ps.permanentCertificates() }) }}</span>
			<span>{{ t('row.playerTable.engine', { space: store.game?.getRailroadTrack().currentSpace(ps.player) }) }}</span>
		</div>
		<div class="collections">
			<span class="stack" :class="{ drawable: canDraw, wide: readonly }" role="button" tabindex="0" :title="canDraw ? t('row.actionArea.clickHighlighted') : readonly ? t('row.playerTable.drawAndHandTitle', { count: drawHandCount }) : t('row.playerTable.drawPileTitle', { count: drawStackSize })" @click="clickDrawPile" @keydown.enter.prevent="clickDrawPile" @keydown.space.prevent="clickDrawPile">
				<img :src="view.cardBackGreyImage()" alt="" /><b>{{ readonly ? drawHandCount : drawStackSize }}</b><em class="stackLabel">{{ readonly ? t('row.playerTable.drawAndHand') : t('app.draw') }}</em>
				<span v-if="drawsLeft" class="drawLeft" :title="t('row.actionArea.drawsLeft', { count: drawsLeft })">{{ drawsLeft }}</span>
			</span>
			<span class="stack discard" role="button" tabindex="0" :title="t('row.playerTable.discardPileTitle', { count: discardSize })" @click="toggleStack('discard')" @keydown.enter.prevent="toggleStack('discard')" @keydown.space.prevent="toggleStack('discard')">
				<img :src="view.cardBackGreyImage()" alt="" /><b>{{ discardSize }}</b><em class="stackLabel">{{ t('app.discard') }}</em>
			</span>
			<button type="button" class="objectiveStack" :class="{ selected: showStack === 'objectives' }" :aria-label="t('row.playerTable.playedObjectives') + ': ' + playedObjectives.length" :title="t('row.playerTable.playedObjectives') + ' (' + playedObjectives.length + ')'" :aria-expanded="showStack === 'objectives'" @click="toggleStack('objectives')">
				<img :src="view.getImage('icon-objectives')" alt="" /><b>{{ playedObjectives.length }}</b>
			</button>
			<button type="button" class="objectiveStack houseStack" :class="{ selected: showStack === 'buildings' }" :aria-label="t('row.buildingsDialog') + ': ' + buildings.length" :title="t('row.buildingsDialog') + ' (' + buildings.length + ')'" :aria-expanded="showStack === 'buildings'" @click="toggleStack('buildings')">
				<img :src="view.getImage('icon-house')" alt="" /><b>{{ buildings.length }}</b>
			</button>
			<img v-for="m in collections.masters" :key="'sm' + m.name" class="collect zoomable" :src="m.img" :title="view.humanizeAction(m.name)" alt="" @mouseenter="enterZoom($event, m)" @mouseleave="leaveZoom" @pointerup="pinZoom($event, m)" />
			<span v-if="exchangeEdition && (collections.exchangeTokens > 0 || canUseExchange)" class="collect exchange" :class="{ selectable: canUseExchange }" :role="canUseExchange ? 'button' : undefined" :tabindex="canUseExchange ? 0 : undefined" :title="t('row.popover.exchangeTokens')" @click="clickExchange" @keydown.enter.prevent="clickExchange" @keydown.space.prevent="clickExchange">
				<img :src="view.exchangeTokenImage()" alt="" /><b>{{ collections.exchangeTokens }}</b>
			</span>
			<img v-for="(h, i) in collections.hazards" :key="'hz' + i" class="collect" :src="h.img" :title="h.label" alt="" />
			<img v-for="(tp, i) in collections.teepees" :key="'tp' + i" class="collect" :src="tp.img" :title="tp.label" alt="" />
			<img v-if="collections.token" class="collect" :src="view.jobMarketTokenImage()" :title="t('row.playerTable.jobMarketToken')" alt="" />
		</div>
		<section v-if="showStack === 'objectives'" class="tray" :aria-label="t('row.playerTable.playedObjectives')" @keydown.esc.stop="showStack = null">
			<header><span>{{ t('row.playerTable.playedObjectives') }} · {{ playedObjectives.length }}</span><button class="trayClose" :aria-label="t('panels.close')" :title="t('panels.close')" @click="showStack = null">×</button></header>
			<div class="trayCards"><PlayedObjectiveCard v-for="(card, i) in playedObjectives" :key="i" :card="card" :outcome="objectiveOutcomes.find(outcome => outcome.index === i)" /><span v-if="!playedObjectives.length" class="empty">{{ t('app.empty') }}</span></div>
		</section>
		<section v-if="showStack === 'buildings'" class="tray" :aria-label="t('row.buildingsDialog')" @keydown.esc.stop="showStack = null">
			<header><span>{{ t('row.buildingsDialog') }} · {{ buildings.length }}</span><button class="trayClose" :aria-label="t('panels.close')" :title="t('panels.close')" @click="showStack = null">×</button></header>
			<div class="trayBuildings" :class="{ secondEdition: SECOND }"><figure v-for="b in buildings" :key="b.name" class="buildingTile"><img :src="b.img" :alt="b.name" :title="b.name" @mouseenter="enterZoom($event, b)" @mouseleave="leaveZoom" @pointerup="pinZoom($event, b)" /><figcaption>{{ b.name }}</figcaption></figure><span v-if="!buildings.length" class="empty">{{ t('app.empty') }}</span></div>
		</section>
		<ZoomOverlay :zoom="zoomedBuilding" :img="zoomedBuilding?.subject.img ?? ''" @close="closeZoom" />
		<div class="hand">
			<span v-if="drawDiscard" class="handHint">{{ t('row.actionArea.drawDiscardSummary', { draws: drawsLeft, discards: discardsNeeded }) }}</span>
			<template v-if="!readonly">
				<template v-for="(card, i) in hand" :key="i">
					<div v-if="!card" class="handCard back"><img :src="view.cardBackGreyImage()" alt="" draggable="false" /></div>
					<CardView
						v-else
						class="handCard"
						:zoom="!canSelectCard(card) || isObjectiveCard(card)"
						:pin="!canSelectCard(card)"
						:class="{ selectable: canSelectCard(card), pair: pairToDiscard.has(i), dimmed: !!store.selectedAction && !canSelectCard(card) }"
						:card="card"
						:tabindex="canSelectCard(card) ? 0 : undefined"
						:role="canSelectCard(card) ? 'button' : undefined"
						:aria-label="card.id || card.type"
						@mouseenter="hoveredCard = i"
						@mouseleave="hoveredCard = null"
						@click="selectCard(card)"
						@keydown.enter.prevent="selectCard(card)"
						@keydown.space.prevent="selectCard(card)"
					/>
				</template>
			</template>
			<template v-else>
				<div v-for="i in hand.length" :key="i" class="handCard back">
					<img :src="view.cardBackGreyImage()" alt="" draggable="false" />
				</div>
			</template>
		</div>

		<svg class="player-board" :class="color" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 442">
			<image :href="view.editionImage(edition, `player_board_${color}.jpg`)" x="0" y="0" width="800" height="446" />
			<image v-if="playerCount > 2" :href="`/static/ROW/images/row/${playerCount}p_${color}.jpg`" x="179" y="-9" width="268" height="150" />

			<!-- workers (count-1 like the original; the last one is on deck) -->
			<g v-for="i in cowboys" :key="'c' + i" transform="scale(2.2,2.2)">
				<image :href="view.workerImage('COWBOY')" :x="122 + (i - 1) * 36.7" y="71" width="33" height="39" />
				<rect class="worker" :x="122 + (i - 1) * 36.7" y="71" width="33" height="39" rx="6" ry="6" :class="{ selectable: workerEligible(i - 1, 'cowboy') }" :tabindex="workerEligible(i - 1, 'cowboy') ? 0 : undefined" :role="workerEligible(i - 1, 'cowboy') ? 'button' : undefined" :aria-label="view.humanizeAction(ActionType.APPOINT_STATION_MASTER)" @click="onWorker('cowboy')" @keydown.enter.prevent="onWorker('cowboy')" @keydown.space.prevent="onWorker('cowboy')" />
			</g>
			<g v-for="i in craftsmen" :key="'k' + i" transform="scale(2.2,2.2)">
				<image :href="view.workerImage('CRAFTSMAN')" :x="122 + (i - 1) * 36.7" y="113" width="33" height="39" />
				<rect class="worker" :x="122 + (i - 1) * 36.7" y="113" width="33" height="39" rx="6" ry="6" :class="{ selectable: workerEligible(i - 1, 'craftsman') }" :tabindex="workerEligible(i - 1, 'craftsman') ? 0 : undefined" :role="workerEligible(i - 1, 'craftsman') ? 'button' : undefined" :aria-label="view.humanizeAction(ActionType.APPOINT_STATION_MASTER)" @click="onWorker('craftsman')" @keydown.enter.prevent="onWorker('craftsman')" @keydown.space.prevent="onWorker('craftsman')" />
			</g>
			<g v-for="i in engineers" :key="'e' + i" transform="scale(2.2,2.2)">
				<image :href="view.workerImage('ENGINEER')" :x="122 + (i - 1) * 36.7" y="155" width="33" height="39" />
				<rect class="worker" :x="122 + (i - 1) * 36.7" y="155" width="33" height="39" rx="6" ry="6" :class="{ selectable: workerEligible(i - 1, 'engineer') }" :tabindex="workerEligible(i - 1, 'engineer') ? 0 : undefined" :role="workerEligible(i - 1, 'engineer') ? 'button' : undefined" :aria-label="view.humanizeAction(ActionType.APPOINT_STATION_MASTER)" @click="onWorker('engineer')" @keydown.enter.prevent="onWorker('engineer')" @keydown.space.prevent="onWorker('engineer')" />
			</g>

			<!-- temporary certificates -->
			<g v-for="m in certMarkers" v-show="tempCertificates === m.n" :key="'cert' + m.n" class="certificateMarker" aria-hidden="true">
				<rect x="744" :y="m.y" width="30" height="30" rx="4" />
				<text x="759" :y="m.y + 15" text-anchor="middle" dominant-baseline="central">{{ m.n }}</text>
			</g>

			<!-- Auxiliary rows: left circle = single action, right circle = double. -->
			<g v-for="row in auxRows" :key="row.id">
				<circle
					class="action"
					:class="{ selectable: auxActionAvailable(row.single), disabled: !auxActionAvailable(row.single), linked: hoveredAuxRow === row.id }"
					:cx="AUX_CIRCLE_X.single"
					:cy="row.cy"
					:r="AUX_CIRCLE_R"
					:tabindex="auxActionAvailable(row.single) ? 0 : undefined"
					:role="auxActionAvailable(row.single) ? 'button' : undefined"
					:aria-label="view.humanizeAction(row.single)"
					@click="activateAuxiliaryAction(row.single)"
					@keydown.enter.prevent="activateAuxiliaryAction(row.single)"
					@keydown.space.prevent="activateAuxiliaryAction(row.single)"
				>
					<title>{{ view.humanizeAction(row.single) }}</title>
				</circle>
				<circle
					class="action"
					:class="{ selectable: auxActionAvailable(row.double), disabled: !auxActionAvailable(row.double) }"
					:cx="AUX_CIRCLE_X.double"
					:cy="row.cy"
					:r="AUX_CIRCLE_R"
					:tabindex="auxActionAvailable(row.double) ? 0 : undefined"
					:role="auxActionAvailable(row.double) ? 'button' : undefined"
					:aria-label="view.humanizeAction(row.double)"
					@mouseenter="hoveredAuxRow = auxActionAvailable(row.double) ? row.id : null"
					@mouseleave="hoveredAuxRow = null"
					@click="activateAuxiliaryAction(row.double)"
					@keydown.enter.prevent="activateAuxiliaryAction(row.double)"
					@keydown.space.prevent="activateAuxiliaryAction(row.double)"
				>
					<title>{{ view.humanizeAction(row.double) }}</title>
				</circle>
			</g>

			<!-- unlock discs -->
			<circle
				v-for="(d, i) in DISCS"
				:key="'d' + i"
				class="disc"
				:class="[`${d.u}_todo_${d.nth}`, unlocked(d.u, d.nth) ? 'unlocked' : '', discSelectable(d) ? 'selectable' : 'disabled']"
				:cx="d.cx"
				:cy="d.cy"
				r="25"
				:tabindex="discSelectable(d) ? 0 : undefined"
				:role="discSelectable(d) ? 'button' : undefined"
				:aria-label="unlockableLabel(d.u, d.nth)"
				@click="unlock(d)"
				@keydown.enter.prevent="unlock(d)"
				@keydown.space.prevent="unlock(d)"
			>
				<title>{{ unlockableLabel(d.u, d.nth) }}</title>
			</circle>

			<!-- cowboys remaining, when a cowboy-spending action is active -->
			<g v-if="focusedActions.includes(ActionType.DRAW_2_CATTLE_CARDS) || focusedActions.includes(ActionType.BUY_CATTLE)">
				<text x="222" y="224" text-anchor="middle" class="cowboysRemaining">{{ ps.cowboysRemaining() }}/{{ ps.getNumberOfCowboys() }}</text>
			</g>
		</svg>
		<!-- Rails to the North player-board extension: 1x/2x branchlet auxiliary action. -->
		<svg v-if="rttn" class="player-rttn-board" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 204">
			<image :href="`/static/ROW/images/row/player_rttn_${color}.jpg`" x="0" y="0" width="700" height="204" />
			<circle
				class="action"
				:class="{ selectable: branchletSingleAvailable, disabled: !branchletSingleAvailable }"
				cx="62"
				cy="110"
				r="48"
				:tabindex="branchletSingleAvailable ? 0 : undefined"
				:role="branchletSingleAvailable ? 'button' : undefined"
				:aria-label="view.humanizeAction(branchletAction)"
				@click="openBranchletAux(false)"
				@keydown.enter.prevent="openBranchletAux(false)"
				@keydown.space.prevent="openBranchletAux(false)"
			>
				<title>{{ view.humanizeAction(branchletAction) }}</title>
			</circle>
			<circle
				class="action"
				:class="{ selectable: branchletDoubleAvailable, disabled: !branchletDoubleAvailable }"
				cx="269"
				cy="110"
				r="48"
				:tabindex="branchletDoubleAvailable ? 0 : undefined"
				:role="branchletDoubleAvailable ? 'button' : undefined"
				:aria-label="view.humanizeAction(branchletAction)"
				@click="openBranchletAux(true)"
				@keydown.enter.prevent="openBranchletAux(true)"
				@keydown.space.prevent="openBranchletAux(true)"
			>
				<title>{{ view.humanizeAction(branchletAction) }}</title>
			</circle>
			<!-- branchlet supply: house-shaped tokens covering the printed bells -->
			<path
				v-for="(b, i) in branchletTokens"
				:key="'blt' + i"
				class="branchletToken"
				:transform="`translate(${b.cx},${b.cy})`"
				d="M0 -11 L12 -3 L12 9 L-12 9 L-12 -3 Z"
			/>
			<circle
				v-if="!unlocked(RTTN_DISC.u, 2)"
				class="disc rttnDisc"
				:class="[discSelectable(RTTN_DISC) ? 'selectable' : 'disabled']"
				:style="{ fill: color }"
				:cx="RTTN_DISC.cx"
				:cy="RTTN_DISC.cy"
				r="44"
				:tabindex="discSelectable(RTTN_DISC) ? 0 : undefined"
				:role="discSelectable(RTTN_DISC) ? 'button' : undefined"
				:aria-label="unlockableLabel(RTTN_DISC.u, RTTN_DISC.nth)"
				@click="unlock(RTTN_DISC)"
				@keydown.enter.prevent="unlock(RTTN_DISC)"
				@keydown.space.prevent="unlock(RTTN_DISC)"
			>
				<title>{{ unlockableLabel(RTTN_DISC.u, RTTN_DISC.nth) }}</title>
			</circle>
		</svg>
		<div v-if="showStack === 'draw' || showStack === 'discard'" class="stackDialog">
			<div class="stackDialogHead">
				{{ showStack === "draw" ? t('row.playerTable.drawPileValueOrder') : t('row.playerTable.discardPile') }} ({{ showStack === "draw" ? drawStackSize : discardSize }})
				<button class="actionsLineButton" @click="showStack = null">{{ t('panels.close') }}</button>
			</div>
			<div class="stackDialogCards">
				<CardView v-for="(c, i) in viewedCards" :key="i" :card="c" />
				<span v-if="viewedCards.length === 0" class="empty">{{ t('app.empty') }}</span>
			</div>
		</div>
		<div v-if="showStack === 'drawHand' || showStack === 'overall'" class="stackDialog">
			<div class="stackDialogHead tabsHead">
				<button class="actionsLineButton" :class="{ selectedTab: showStack === 'drawHand' }" @click="showStack = 'drawHand'">{{ t('row.playerTable.drawAndHand') }} ({{ drawHandCount }})</button>
				<button class="actionsLineButton" :class="{ selectedTab: showStack === 'overall' }" @click="showStack = 'overall'">{{ t('row.playerTable.overallDeck') }} ({{ overallCount }})</button>
				<button class="actionsLineButton" @click="showStack = null">{{ t('panels.close') }}</button>
			</div>
			<div class="stackDialogGroups">
				<section v-for="group in currentOtherGroups" :key="group.key" class="deckGroup" :class="'deckGroup-' + group.key">
					<h4>{{ t(group.labelKey) }} ({{ group.cards.length }})</h4>
					<div class="deckGroupCards">
						<CardView v-for="(c, i) in group.cards" :key="i" :card="c" />
						<span v-if="!group.cards.length" class="empty">{{ t('app.empty') }}</span>
					</div>
				</section>
			</div>
		</div>
		<div v-if="menu" class="actionMenu">
			<button v-for="(o, i) in menu" :key="i" class="actionsLineButton" @click="pickMenu(o)">{{ o.label }}</button>
			<button class="actionsLineButton cancel" @click="menu = null">{{ t('panels.cancel') }}</button>
		</div>
	</div>
</template>

<style scoped>
#playerBoard { display: block; width: 100%; margin: 8px 0; box-sizing: border-box; border: 4px solid; border-radius: 8px; padding: 4px; }
.header { margin-bottom: 4px; font-size: 13px; display: flex; gap: 14px; justify-content: center; }
.header .balance { font-weight: bold; color: #0a6c0a; }
.header .selectable { cursor: pointer; outline: 2px solid #ffd400; border-radius: 3px; }
.header .selectable:hover { outline-color: #90ee90; }
.header [role="button"]:focus-visible,
.collections [role="button"]:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; border-radius: 3px; }
.collections { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px; margin-bottom: 4px; min-height: 64px; }
.collections .collect { width: 26px; height: 30px; border: 1px solid #fff; border-radius: 4px; background: #fff; }
.collections .collect.zoomable { cursor: zoom-in; }
.collections .collect.exchange { position: relative; box-sizing: border-box; cursor: default; }
.collections .collect.exchange.selectable { cursor: pointer; border-color: #ffd400; box-shadow: 0 0 0 2px #ffd400; }
.collections .collect.exchange.selectable:hover { border-color: #90ee90; box-shadow: 0 0 0 2px #90ee90; }
.collections .collect.exchange img { width: 100%; height: 100%; display: block; }
.collections .collect.exchange b { position: absolute; right: 1px; bottom: 0; color: #fff; font-size: 12px; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; }
.collections .stack { position: relative; box-sizing: border-box; width: 52px; height: 60px; border: 3px solid #ffd400; border-radius: 4px; overflow: hidden; cursor: pointer; }
.collections .stack:hover { border-color: #90ee90; }
.collections .stack.drawable { box-shadow: 0 0 0 3px #90ee90; }
.collections .stack img { width: 100%; height: 100%; display: block; }
.collections .stack.discard img { filter: grayscale(0.6); }
.collections .stack b { position: absolute; right: 1px; bottom: 0; color: #fff; font-size: 13px; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; }
.collections .stack .drawLeft {
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	min-width: 20px;
	padding: 1px 4px;
	border-radius: 10px;
	background: #ffd400;
	color: #000;
	font-size: 12px;
	font-weight: bold;
	text-align: center;
	line-height: 16px;
}
.collections .stack .stackLabel {
	position: absolute;
	left: 0;
	right: 0;
	top: 0;
	font-style: normal;
	font-size: 13px;
	font-weight: bold;
	line-height: 17px;
	text-align: center;
	color: #fff;
	background: rgba(0, 0, 0, 0.55);
	text-shadow: -1px -1px 0 #000, 1px 1px 0 #000;
}
.collections .stack.wide .stackLabel { font-size: 10px; line-height: 13px; }
.objectiveStack { position: relative; flex: none; width: 52px; height: 60px; padding: 3px; border: 2px solid #ffd400; border-radius: 4px; background: #fffde8; cursor: pointer; }
.objectiveStack img { width: 100%; height: 100%; object-fit: contain; }
.objectiveStack b { position: absolute; right: 1px; bottom: 0; min-width: 15px; border-radius: 3px; background: #332b20; color: white; font-size: 13px; }
.objectiveStack:hover, .objectiveStack.selected { border-color: #90ee90; box-shadow: 0 0 0 2px #90ee90; }
.objectiveStack:focus-visible, .trayClose:focus-visible { outline: 3px solid #235ba1; outline-offset: 2px; }
/* The house icon is white, so this tile keeps the dark backdrop it is drawn for. */
.houseStack { background: #332b20; }
.houseStack img { box-sizing: border-box; padding: 6px; }
.houseStack b { background: #fffde8; color: #332b20; }
.tray { position: relative; z-index: 30; margin: 6px 0 10px; border-top: 1px solid #0004; border-bottom: 1px solid #0004; background: #ffffff70; }
.tray header { display: flex; justify-content: space-between; align-items: center; padding: 3px 8px; color: #333; font-size: 12px; }
.trayClose { width: 30px; height: 30px; border: 0; border-radius: 3px; background: transparent; color: inherit; font-size: 24px; cursor: pointer; }
.trayClose:hover { background: #0001; }
.trayCards { display: flex; flex-wrap: wrap; gap: 10px; padding: 4px 8px 10px; max-height: 280px; overflow-y: auto; }
.buildingTile { flex: none; display: flex; flex-direction: column; align-items: center; gap: 3px; margin: 0; width: 88px; }
.buildingTile img { box-sizing: border-box; width: 88px; height: 88px; border: 2px solid #ffffff; border-radius: 6px; box-shadow: 3px 3px 3px rgb(0, 0, 0, 0.45); background: #ffffff; object-fit: cover; cursor: zoom-in; }
.buildingTile figcaption { font-size: 12px; font-weight: bold; line-height: 1; text-align: center; color: #332b20; }
.trayBuildings { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-start; gap: 10px; width: 480px; max-width: 100%; margin: 0 auto; padding: 4px 8px 10px; }
.trayBuildings.secondEdition { box-sizing: border-box; width: 594px; }
.secondEdition .buildingTile { width: min(88px, calc((100% - 50px) / 6)); }
.secondEdition .buildingTile img { width: 100%; height: auto; aspect-ratio: 1; }

/* The trays and the hand sit above a pinned zoom's dismiss layer, so tapping
   another card or tile switches the zoom instead of only closing it. */
.hand { position: relative; z-index: 30; display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-bottom: 6px; min-height: 58px; }
.handHint { flex-basis: 100%; text-align: center; font-weight: bold; color: #000; background: #ffd400; border-radius: 4px; padding: 2px 6px; }
.handCard { cursor: default; }
.handCard.back { width: 80px; height: 115px; border: 1px solid #ffffff; border-radius: 5px; overflow: hidden; flex: none; }
.handCard.back img { width: 100%; height: 100%; display: block; }
/* Selectable cards are yellow; the mouseover (and the pair a hovered card would
   discard) turns light green, like the board's other clickable targets. */
.handCard.selectable { cursor: pointer; outline: 5px solid #ffd400; }
.handCard.selectable:hover, .handCard.pair { outline: 5px solid #90ee90; }
.handCard.selectable:focus-visible { outline: 5px solid #177daf; }
.handCard.dimmed { opacity: 0.45; }

.stackDialog { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); z-index: 90; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.stackDialogHead { color: #fff; font-weight: bold; margin-bottom: 8px; }
.stackDialogHead .actionsLineButton { margin: 0 0 0 10px; }
.stackDialogHead.tabsHead .actionsLineButton { margin: 0 4px; }
.stackDialogHead .actionsLineButton.selectedTab { background: #ffd400; }
.stackDialogCards { display: flex; flex-wrap: wrap; gap: 4px; max-width: 70vw; max-height: 60vh; overflow-y: auto; background: #fffde8; padding: 8px; border-radius: 6px; }
.stackDialogCards .empty, .deckGroupCards .empty { color: #666; padding: 8px; }
.stackDialogGroups { display: flex; flex-direction: column; gap: 10px; max-width: 75vw; max-height: 70vh; overflow-y: auto; background: #fffde8; padding: 10px; border-radius: 6px; box-sizing: border-box; }
.deckGroup h4 { margin: 0 0 4px; text-align: left; color: #332b20; font-size: 14px; }
.deckGroupCards { display: flex; flex-wrap: wrap; gap: 4px; }

/* One-click card/gain choices: a small board-side menu instead of action-bar buttons. */
.actionMenu {
	position: fixed;
	inset: 0;
	background: rgba(0, 0, 0, 0.35);
	z-index: 95;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 6px;
}
.actionMenu .actionsLineButton { margin: 4px; font-size: 13px; }

.player-board {
	width: 100%;
	height: auto;
	display: block;
	background-color: #7b706f;
	box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75);
}
.player-rttn-board {
	width: 100%;
	height: auto;
	display: block;
	margin-top: -1px;
	box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75);
}
.branchletToken { fill: #2f4fa3; stroke: #101c3d; stroke-width: 1.2; }

.certificateMarker { pointer-events: none; }
.certificateMarker rect { fill: #ffd400; stroke: #242424; stroke-width: 3; }
.certificateMarker text { fill: #242424; font-size: 24px; font-weight: bold; }

.action {
	stroke-opacity: 1;
	stroke: #ffffff;
	stroke-width: 2;
	fill: rgb(0, 0, 0, 0.01);
}
.action.selectable {
	cursor: pointer;
	stroke: #ffd400;
	stroke-width: 4;
	/* The auxiliary circles are printed yellow; the dark halo keeps the yellow
	   highlight visible on the yellow player board. */
	filter: drop-shadow(0 0 1px #000) drop-shadow(0 0 1px #000);
}
.action.selectable:hover,
.action.selectable.linked { stroke: #90ee90; stroke-width: 6; }
.action.selectable:focus-visible { stroke: #177daf; stroke-width: 6; }
.action.disabled { stroke: none; }
.action:not(.selectable), .disc:not(.selectable), .worker:not(.selectable) { pointer-events: none; }

.disc {
	fill: #b58b6f; /* replaced by color per disc variant below */
	stroke-width: 3;
	cursor: default;
}
.disc.unlocked { display: none; }
.disc.selectable { cursor: pointer; stroke: #ffd400; stroke-width: 4; }
.disc.selectable:hover { stroke: #90ee90; stroke-width: 6; }
.disc.selectable:focus-visible { stroke: #177daf; stroke-width: 6; }
.disc.disabled { stroke: none; }

/* Disc colors: white discs start brownish on the artwork; black discs black. */
.disc.AUX_GAIN_DOLLAR_todo_2, .disc.AUX_DRAW_CARD_TO_DISCARD_CARD_todo_2,
.disc.AUX_MOVE_ENGINE_BACKWARDS_TO_GAIN_CERT_todo_1, .disc.AUX_MOVE_ENGINE_BACKWARDS_TO_GAIN_CERT_todo_2,
.disc.AUX_PAY_TO_MOVE_ENGINE_FORWARD_todo_1, .disc.AUX_PAY_TO_MOVE_ENGINE_FORWARD_todo_2,
.disc.AUX_MOVE_ENGINE_BACKWARDS_TO_REMOVE_CARD_todo_1, .disc.AUX_MOVE_ENGINE_BACKWARDS_TO_REMOVE_CARD_todo_2,
.disc.CERT_LIMIT_4_todo_1 { fill: #d9d9d9; }
.disc.EXTRA_STEP_DOLLARS_todo_1, .disc.EXTRA_STEP_POINTS_todo_1,
.disc.EXTRA_CARD_todo_1, .disc.EXTRA_CARD_todo_2, .disc.CERT_LIMIT_6_todo_1 { fill: black; }

.worker { fill: transparent; cursor: default; }
.worker.selectable { cursor: pointer; stroke: #ffd400; stroke-width: 2; }
.worker.selectable:hover { stroke: #90ee90; stroke-width: 3; }
.worker.selectable:focus-visible { stroke: #177daf; stroke-width: 3; }

.cowboysRemaining {
	font-size: 32px;
	font-weight: bold;
	fill: white;
	stroke: black;
	stroke-width: 1;
}

#playerBoard.historyGlow {
	animation: historyGlow 0.6s infinite alternate;
}
@keyframes historyGlow {
	to {
		box-shadow: 0 0 14px 4px #ffd700;
	}
}
</style>
