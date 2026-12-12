<script setup>
/**
 * Cattle market, ported from the boardgamefiesta GWT cattle-market.component
 * (GPL-3.0, Tom Wetjens): market cards as artwork, click-to-buy (a lone card
 * instantly; a pair by clicking two of one value), plus a draw-stack placeholder.
 */
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { CattleType } from "../js/ROWcore"
import { useModelStore } from "../stores/ROWstore.js"
import CardView from "./CardView.vue"

const { ActionType } = rf
const { t } = useI18n()
const store = useModelStore()

const game = computed(() => {
	store.version
	return store.game
})
function g() {
	const v = game.value
	if (!v) throw new Error("no game")
	return v
}

const market = computed(() => (game.value ? g().getCattleMarket().market : []))
// Display order only (copy, never the live array): ascending breeding value keeps
// colours together and pins brown West Highland left of purple Texas Longhorn;
// ties fall back to colour, then points.
const CATTLE_TYPE_ORDER = [
	CattleType.JERSEY,
	CattleType.GUERNSEY,
	CattleType.BLACK_ANGUS,
	CattleType.DUTCH_BELT,
	CattleType.SIMMENTAL,
	CattleType.HOLSTEIN,
	CattleType.BROWN_SWISS,
	CattleType.AYRSHIRE,
	CattleType.WEST_HIGHLAND,
	CattleType.TEXAS_LONGHORN,
]
function marketOrder(a, b) {
	return (
		(a.value ?? 0) - (b.value ?? 0) ||
		CATTLE_TYPE_ORDER.indexOf(a.type) - CATTLE_TYPE_ORDER.indexOf(b.type) ||
		(a.points ?? 0) - (b.points ?? 0)
	)
}
const displayMarket = computed(() => [...market.value].sort(marketOrder))
const drawStackSize = computed(() => (game.value ? g().getCattleMarket().drawStack.length : 0))
const actable = computed(() => controller.canAct())
const focusedActions = computed(() => (game.value ? map.focusedActions(game.value, store.actions, store.focusedBuildingAction) : []))
const buying = computed(() => actable.value && focusedActions.value.includes(ActionType.BUY_CATTLE))
const takingThree = computed(() => actable.value && focusedActions.value.includes(ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD))

const possibleBuys = computed(() => {
	if (!game.value || !buying.value) return []
	const ps = g().currentPlayerState()
	return g().getCattleMarket().possibleBuys(ps.cowboysRemaining(), ps.balance)
})

/** DRAW_2_CATTLE_CARDS lives on the draw pile: 1 cowboy for 2 cards, repeatable. */
const drawingTwo = computed(() => actable.value && focusedActions.value.includes(ActionType.DRAW_2_CATTLE_CARDS))

/** A card picked for the "buy it singly or pair it" choice; null when nothing is picked. */
const selected = ref(null)
watch(actable, (can) => {
	if (!can) selected.value = null
})

/** True when some market value can be bought as a discounted pair right now. */
const pairBuying = computed(() => possibleBuys.value.some((o) => o.pair))

/** Cheapest affordable single buy for a breeding value, or null when nobody can buy it singly. */
function singleCostFor(value) {
	return possibleBuys.value
		.filter((o) => !o.pair && o.breedingValue === value)
		.sort((a, b) => a.dollars - b.dollars || a.cowboys - b.cowboys)[0] ?? null
}
/** The discounted pair buy for a breeding value, or null when it cannot be paired. */
function pairCostFor(value) {
	return possibleBuys.value.find((o) => o.pair && o.breedingValue === value) ?? null
}

const hint = computed(() => {
	if (!actable.value) return ""
	if (takingThree.value) return t("row.cattleMarket.takeThree")
	if (buying.value) {
		if (!possibleBuys.value.length) return t("row.cattleMarket.notEnough")
		if (selected.value) return t("row.cattleMarket.buySelectedHint")
		return pairBuying.value ? t("row.cattleMarket.selectToBuy") : t("row.cattleMarket.selectSingleToBuy")
	}
	return t("row.cattleMarket.drawTwoHint", { cowboys: g().currentPlayerState().cowboysRemaining() })
})

function drawTwo() {
	if (!drawingTwo.value) return
	selected.value = null
	controller.perform({ type: ActionType.DRAW_2_CATTLE_CARDS })
}

/** Price tag on a market card: cheapest single buy the remaining cowboys can pay for; a dash when none can. */
function priceInfo(card) {
	const ps = g().currentPlayerState()
	return map.cattlePrice(card, ps.cowboysRemaining(), ps.balance)
}
function canSelectCard(card) {
	if (!actable.value) return false
	if (takingThree.value) return card.value === 3
	return buying.value && (!!singleCostFor(card.value) || !!pairCostFor(card.value))
}
function isSelected(card) {
	return selected.value === card
}

function buySingle(card) {
	const cost = singleCostFor(card.value)
	if (!cost) return
	controller.perform({ type: ActionType.BUY_CATTLE, cattleCards: [card], cowboys: cost.cowboys, dollars: cost.dollars })
	selected.value = null
}
function buyPair(a, b) {
	const cost = pairCostFor(a.value)
	if (!cost) return
	controller.perform({ type: ActionType.BUY_CATTLE, cattleCards: [a, b], cowboys: cost.cowboys, dollars: cost.dollars })
	selected.value = null
}

function selectCard(card) {
	if (takingThree.value && card.value === 3) {
		controller.perform({ type: ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD, card })
		return
	}
	if (!canSelectCard(card)) return
	// A card whose value cannot join a discounted pair buys the moment it is clicked.
	if (!pairCostFor(card.value)) { buySingle(card); return }
	// Clicking the picked card again cancels the pick.
	if (selected.value === card) { selected.value = null; return }
	// A second card of the same value takes the discounted pair.
	if (selected.value && selected.value.value === card.value) { buyPair(selected.value, card); return }
	selected.value = card
}
</script>

<template>
	<div id="cattleMarket" v-if="game">
		<div v-if="buying || takingThree || drawingTwo" class="hint">
			<span>{{ hint }}</span>
			<button v-if="selected" class="actionsLineButton buy" :disabled="!singleCostFor(selected.value)" @click="buySingle(selected)">{{ t('row.cattleMarket.confirmBuy') }}</button>
		</div>
		<div class="cards" :class="{ buying: buying || takingThree, selecting: !!selected }">
			<CardView
				v-for="(card, i) in displayMarket"
				:key="i"
				class="marketCard"
				zoom
				:class="{ selectable: canSelectCard(card), disabled: !canSelectCard(card), selected: isSelected(card) }"
				:card="card"
				:clickable="canSelectCard(card)"
				:label="`${card.type} ${card.value}`"
				@click="selectCard(card)"
			>
				<em v-if="buying && priceInfo(card)" class="price" :class="{ cant: !priceInfo(card).affordable, affordable: priceInfo(card).affordable }">{{ priceInfo(card).text }}</em>
			</CardView>
			<div
				class="drawStack"
				:class="{ empty: drawStackSize === 0, selectable: drawingTwo }"
				:role="drawingTwo ? 'button' : undefined"
				:tabindex="drawingTwo ? 0 : undefined"
				:title="drawingTwo ? t('row.cattleMarket.drawTwoTitle') : t('row.cattleMarket.drawPileTitle', { count: drawStackSize })"
				@click="drawTwo"
				@keydown.enter.prevent="drawTwo"
				@keydown.space.prevent="drawTwo"
			>
				<img :src="view.cardBackImage()" alt="" draggable="false" />
				<em class="stackLabel">{{ drawingTwo ? t('row.cattleMarket.drawTwo') : t('app.draw') }}</em>
				<span class="count">({{ drawStackSize }})</span>
				<em v-if="drawingTwo" class="cost">{{ t('row.cattleMarket.cowboyCost') }}</em>
			</div>
		</div>
	</div>
</template>

<style scoped>
#cattleMarket { margin: 8px; }
.hint { margin-bottom: 4px; font-size: 13px; }
.hint .buy { margin: 4px 0 4px 8px; }
.hint .buy:disabled { opacity: 0.4; cursor: default; }
.cards { display: flex; flex-wrap: wrap; gap: 4px; }
.marketCard { box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75); border: 3px solid #ffffff; border-radius: 6px; cursor: default; }
.marketCard.selectable { cursor: pointer; border-width: 5px; border-color: #ffd400; }
.marketCard.selectable:hover { border-color: #90ee90; }
.cards.buying .marketCard.disabled { border-color: grey; opacity: 0.6; }
.cards.selecting .marketCard { opacity: 0.7; }
.cards.selecting .marketCard.selected { border-color: #90ee90; opacity: 1; }
.drawStack {
	position: relative;
	width: 80px;
	height: 115px;
	border: 3px solid white;
	border-radius: 5px;
	box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75);
	overflow: hidden;
}
.drawStack.empty { border: none; }
.drawStack.selectable { cursor: pointer; border-width: 5px; border-color: #ffd400; }
.drawStack:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.drawStack.selectable:hover { border-color: #90ee90; }
.drawStack img { width: 100%; height: 100%; display: block; }
.drawStack .stackLabel {
	position: absolute;
	left: 0;
	right: 0;
	top: 0;
	font-style: normal;
	font-size: 13px;
	font-weight: bold;
	line-height: 17px;
	text-align: center;
	color: white;
	background: rgba(0, 0, 0, 0.55);
	text-shadow: -1px -1px 0 #000, 1px 1px 0 #000;
}
.drawStack .count {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 2px;
	text-align: center;
	color: white;
	font-size: 17px;
	font-weight: bold;
	text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;
}
/* Cost of the draw-2 option, shown once the action is live. */
.drawStack .cost {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 22px;
	font-style: normal;
	font-size: 12px;
	font-weight: bold;
	text-align: center;
	color: white;
	background: rgba(144, 238, 144, 0.85);
	text-shadow: -1px -1px 0 #000, 1px 1px 0 #000;
}
/* Price of the card: cheapest buy within the remaining cowboys, a dash when none; red while out of reach this turn. */
.price {
	position: absolute;
	left: 0;
	right: 0;
	top: 50%;
	transform: translateY(-50%);
	text-align: center;
	font-style: normal;
	font-size: 24px;
	font-weight: bold;
	color: white;
	text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;
	pointer-events: none;
}
.price.affordable { color: #90ee90; }
.price.cant { color: #ff5252; }
</style>
