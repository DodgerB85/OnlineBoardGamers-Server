<script setup>
/**
 * Objective card market, ported from the boardgamefiesta GWT
 * objective-cards.component (GPL-3.0, Tom Wetjens).
 */
import { computed } from "vue"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { useModelStore } from "../stores/ROWstore.js"
import CardView from "./CardView.vue"

const { ActionType } = rf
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

const available = computed(() => (game.value ? g().getObjectiveCards().available : []))
const drawStackSize = computed(() => (game.value ? g().getObjectiveCards().drawStack.length : 0))
const actable = computed(() => controller.canAct())
const focusedActions = computed(() => (game.value ? map.focusedActions(game.value, store.actions, store.focusedBuildingAction) : []))
const takeAction = computed(() => {
	if (!actable.value) return null
	if (focusedActions.value.includes(ActionType.TAKE_OBJECTIVE_CARD)) return ActionType.TAKE_OBJECTIVE_CARD
	if (focusedActions.value.includes(ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND)) return ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND
	return null
})
const canTake = computed(() => !!takeAction.value)
/** First-edition 6b and delivery green arrows must take from the display, not the stack. */
const displayOnlyObjective = computed(() => {
	if (!takeAction.value || g().edition !== "FIRST" || g().isRailsToTheNorth()) return false
	if (takeAction.value === ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND) return true
	return takeAction.value === ActionType.TAKE_OBJECTIVE_CARD && g().objectiveFromDisplayOnly()
})
const canTakeFromDraw = computed(() => canTake.value && !displayOnlyObjective.value)

function take(card) {
	if (!canTake.value || !actable.value) return
	controller.perform({ type: takeAction.value, objectiveCard: card })
}

function takeFromDrawStack() {
	if (!canTakeFromDraw.value || !actable.value) return
	controller.perform({ type: takeAction.value })
}
</script>

<template>
	<div id="objectivesMarket" v-if="game">
		<div v-if="canTake" class="hint">{{ view.humanizeAction(takeAction) }}</div>
		<CardView
			v-for="(card, index) in available"
			:key="`${card.id}-${index}`"
			class="objCard"
			zoom
			:class="{ selectable: canTake }"
			:card="card"
			:clickable="canTake"
			:label="canTake ? view.humanizeAction(takeAction) : ''"
			@click="take(card)"
		/>
		<div class="drawStack" :class="{ selectable: canTakeFromDraw }" :role="canTakeFromDraw ? 'button' : undefined" :tabindex="canTakeFromDraw ? 0 : undefined" :aria-label="canTakeFromDraw ? view.humanizeAction(takeAction) : undefined" @click="takeFromDrawStack" @keydown.enter.prevent="takeFromDrawStack" @keydown.space.prevent="takeFromDrawStack">
			<img :src="view.cardBackGreyImage()" alt="" draggable="false" />
			<span class="count">{{ drawStackSize }}</span>
		</div>
	</div>
</template>

<style scoped>
#objectivesMarket { margin: 8px; }
.hint { margin-bottom: 4px; font-size: 13px; }
#objectivesMarket > .objCard, #objectivesMarket > .drawStack { display: inline-block; vertical-align: top; margin: 2px; }
.objCard { box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75); border: 3px solid #ffffff; border-radius: 6px; cursor: default; }
/* Yellow = takeable, light green on mouseover; same width as cattle market cards. */
.objCard.selectable { cursor: pointer; border-width: 5px; border-color: #ffd400; }
.objCard.selectable:hover { border-color: #90ee90; }
.drawStack {
	position: relative;
	width: 80px;
	height: 115px;
	border: 3px solid white;
	border-radius: 5px;
	box-shadow: 4px 4px 4px rgb(0, 0, 0, 0.75);
	overflow: hidden;
}
.drawStack img { width: 100%; height: 100%; display: block; }
.drawStack.selectable { cursor: pointer; border-width: 5px; border-color: #ffd400; }
.drawStack:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.drawStack.selectable:hover { border-color: #90ee90; }
.drawStack .count {
	position: absolute;
	right: 4px;
	bottom: 2px;
	color: white;
	font-size: 12px;
	font-weight: bold;
	text-shadow: -1px -1px 0 #000, 1px -1px 0 #000;
}
</style>
