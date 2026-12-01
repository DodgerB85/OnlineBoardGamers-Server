<script setup>
/**
 * Cattle market, ported from the boardgamefiesta GWT cattle-market.component
 * (GPL-3.0, Tom Wetjens): market cards as artwork, click-to-select and confirm
 * a buy (single or pair), plus a draw-stack placeholder.
 */
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { CattleType } from "../js/ROWcore"
import { CATTLE_COSTS } from "../js/ROWdata"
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

const selected = ref([])
const selectedCostIndex = ref(0)
watch(actable, (can) => {
	if (!can) {
		selected.value = []
		selectedCostIndex.value = 0
	}
})

const availableCosts = computed(() => {
	if (!selected.value.length) return []
	const value = selected.value[0].value
	const pair = selected.value.length === 2
	return possibleBuys.value
		.filter((o) => o.breedingValue === value && o.pair === pair)
		.sort((a, b) => a.dollars - b.dollars || a.cowboys - b.cowboys)
})
const chosenCost = computed(() => availableCosts.value[selectedCostIndex.value] ?? availableCosts.value[0] ?? null)

const hint = computed(() => {
	if (!actable.value) return ""
	if (takingThree.value) return t("row.cattleMarket.takeThree")
	if (buying.value) return possibleBuys.value.length ? t("row.cattleMarket.selectToBuy") : t("row.cattleMarket.notEnough")
	return t("row.cattleMarket.drawTwoHint", { cowboys: g().currentPlayerState().cowboysRemaining() })
})

function drawTwo() {
	if (!drawingTwo.value) return
	selected.value = []
	selectedCostIndex.value = 0
	controller.perform({ type: ActionType.DRAW_2_CATTLE_CARDS })
}

function canBuySingle(breedingValue) {
	return possibleBuys.value.some((o) => o.breedingValue === breedingValue && !o.pair)
}
/** Price tag on a market card: the cheapest single buy the remaining cowboys can pay for; a dash when none can. */
function priceOf(card) {
	const singles = (CATTLE_COSTS[card.value] ?? []).filter((c) => !c.pair)
	if (!singles.length) return null
	const cows = g().currentPlayerState().cowboysRemaining()
	const withinCowboys = singles.filter((c) => c.cowboys <= cows)
	return withinCowboys.length ? `$${Math.min(...withinCowboys.map((c) => c.dollars))}` : "—"
}
/** Whether any single buy of this card can be paid for right now. */
function canAfford(card) {
	const ps = g().currentPlayerState()
	return (CATTLE_COSTS[card.value] ?? []).some((c) => !c.pair && c.cowboys <= ps.cowboysRemaining() && c.dollars <= ps.balance)
}
function canBuyPair(breedingValue) {
	return possibleBuys.value.some((o) => o.breedingValue === breedingValue && o.pair)
}
function canSelectCard(card) {
	if (!actable.value) return false
	if (takingThree.value) return card.value === 3
	return buying.value && canBuySingle(card.value)
}
function isSelected(card) {
	return selected.value.includes(card)
}

function selectCard(card) {
	if (takingThree.value && card.value === 3) {
		controller.perform({ type: ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD, card })
		return
	}
	if (!canSelectCard(card)) return

	const idx = selected.value.indexOf(card)
	if (idx >= 0) {
		selected.value.splice(idx, 1)
		selectedCostIndex.value = 0
		return
	}
	if (selected.value.length === 2) selected.value.splice(0, 1)
	if (selected.value.length > 0 && (selected.value[0].value !== card.value || !canBuyPair(card.value))) {
		selected.value = []
	}
	selected.value.push(card)
	selectedCostIndex.value = 0
}

const canConfirm = computed(() => {
	if (!actable.value || selected.value.length === 0) return false
	return !!chosenCost.value
})

function confirm() {
	if (!actable.value) return
	const option = chosenCost.value
	if (!option) return
	// The selected entries are the live market cards; pass them through so a pair of
	// identical cards resolves to two distinct cards.
	controller.perform({ type: ActionType.BUY_CATTLE, cattleCards: [...selected.value], cowboys: option.cowboys, dollars: option.dollars })
	selected.value = []
	selectedCostIndex.value = 0
}
</script>

<template>
	<div id="cattleMarket" v-if="game">
		<div v-if="buying || takingThree || drawingTwo" class="hint">
			<span>{{ hint }}</span>
			<select v-if="buying && availableCosts.length > 1" v-model.number="selectedCostIndex" class="costSelect">
				<option v-for="(opt, i) in availableCosts" :key="i" :value="i">
					{{ opt.cowboys }} × {{ t('row.cattleMarket.cowboyCost') }} — ${{ opt.dollars }}
				</option>
			</select>
			<button v-if="buying" class="actionsLineButton buy" :disabled="!canConfirm" @click="confirm">{{ t('row.cattleMarket.confirmBuy') }}</button>
		</div>
		<div class="cards" :class="{ buying: buying || takingThree, selecting: selected.length > 0 }">
			<CardView
				v-for="(card, i) in displayMarket"
				:key="i"
				class="marketCard"
				zoom
				:class="{ selectable: canSelectCard(card), disabled: !canSelectCard(card), selected: isSelected(card) }"
				:card="card"
				@click="selectCard(card)"
			>
				<em v-if="priceOf(card) !== null" class="price" :class="{ cant: !canAfford(card) }">{{ priceOf(card) }}</em>
			</CardView>
			<div
				class="drawStack"
				:class="{ empty: drawStackSize === 0, selectable: drawingTwo }"
				:title="drawingTwo ? t('row.cattleMarket.drawTwoTitle') : t('row.cattleMarket.drawPileTitle', { count: drawStackSize })"
				@click="drawTwo"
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
.hint .costSelect { margin-left: 8px; }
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
.price.cant { color: #ff5252; }
</style>
