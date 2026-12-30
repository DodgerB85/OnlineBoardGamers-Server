/**
 * ROW player helpers. Mirrors the role of FCMplayer / RNB player modules.
 */
import { isCattleCard, isObjectiveCard } from "./ROWcore"
import { displayColour } from "./ROWview"
import { ActionType, SUPER_USERS } from "./ROWreference"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

export function playerState(name) {
	return useModelStore().getGame().playerState(name)
}

export function playerColour(name) {
	const g = useModelStore().game
	const p = g?.state.players.find((pl) => pl.name === name)
	return displayColour(p)
}

/** Order players for the board stack.
 *  Practice (hotseat) games put the current player's board on top so you can
 *  act for the turn owner; normal games put the viewer's own board first. */
export function boardPlayersOrder() {
	const store = useModelStore()
	const personal = usePersonalStore()
	const g = store.game
	if (!g) return []
	const order = g.state.playerOrder.length ? g.state.playerOrder : g.state.players.map((p) => p.name)
	if (personal.trainingGame) {
		const current = g.currentPlayer ?? order[0]
		return [current, ...g.state.players.map(p => p.name).filter(n => n !== current)]
	}
	const selected = SUPER_USERS.includes(personal.name) ? window.initData?.playerNames?.[personal.pov] : personal.name
	const me = g.state.players.some(p => p.name === selected) ? selected : order[0]
	return [me, ...g.state.players.map(p => p.name).filter(n => n !== me)]
}

function deckDisplayOrder(a, b) {
	return (a.value ?? 0) - (b.value ?? 0) || String(a.type ?? a.id ?? "").localeCompare(String(b.type ?? b.id ?? "")) || (a.points ?? 0) - (b.points ?? 0)
}
/**
 * Group a player's cards for another player's deck dialog: base deck, bought
 * cattle, and objectives not yet played. Origin flags on cards are exact; the
 * public buy history fills in cards saved before origin flags existed.
 */
export function groupDeckCards(ps, zone, boughtCounts = {}) {
	const all = [...(ps?.drawStack ?? []), ...(ps?.hand ?? []), ...(ps?.discardPile ?? [])].filter(Boolean)
	const remaining = { ...boughtCounts }
	const groupOf = new Map()
	for (const card of all) {
		if (isObjectiveCard(card)) groupOf.set(card, "objectives")
		else if (card.added) {
			groupOf.set(card, "bought")
			if (remaining[card.type] > 0) remaining[card.type]--
		}
	}
	for (const card of all) {
		if (groupOf.has(card) || isObjectiveCard(card)) continue
		if (remaining[card.type] > 0) {
			groupOf.set(card, "bought")
			remaining[card.type]--
		} else groupOf.set(card, "base")
	}
	const cards = zone === "overall" ? all : [...(ps?.drawStack ?? []), ...(ps?.hand ?? [])].filter(Boolean)
	const groups = { base: [], bought: [], objectives: [] }
	for (const card of cards) groups[groupOf.get(card) ?? "base"].push(card)
	for (const list of Object.values(groups)) list.sort(deckDisplayOrder)
	return groups
}

/** Whether a card can be selected with the currently chosen card action. */
export function canSelectCard(hand, card, selectedAction) {
	if (!selectedAction) return false
	const cattle = isCattleCard(card)
	switch (selectedAction) {
		case ActionType.DISCARD_CARD:
		case ActionType.REMOVE_CARD:
		case ActionType.UPGRADE_SIMMENTAL:
			return true
		case ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES:
		case ActionType.PLAY_OBJECTIVE_CARD:
			return isObjectiveCard(card)
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND:
		case ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE:
		case ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS:
			return cattle
		case ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS:
		case ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS:
			return cattle && hand.filter(isCattleCard).filter((c) => c.type === card.type).length > 1
		default:
			return false
	}
}
