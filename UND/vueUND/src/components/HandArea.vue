<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as controller from "../js/UNDcontroller.js"
import * as interaction from "../js/UNDinteraction.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import HandCard from "./HandCard.vue"
import PieceView from "./PieceView.vue"
import CardInspectButton from "./CardInspectButton.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const props = defineProps({ seat: { type: Number, required: true }, compact: { type: Boolean, default: false } })

const state = computed(() => {
	void store.version
	return store.game
})
const player = computed(() => state.value?.seats?.[props.seat] ?? null)
const handReal = computed(() => !!player.value && !player.value.hand.some((id) => id === null))
const handCards = computed(() => (handReal.value ? player.value.hand : []))
const handCount = computed(() => player.value?.hand.length ?? 0)
const faction = computed(() => (props.seat === 0 ? "USA" : "AXIS"))
const isOwn = computed(() => personal.controlsSeat(props.seat))
const revealHand = computed(() => personal.finishedGame || state.value?.phase === rf.PHASE.GAME_OVER || store.viewSettings.showReplay)
const showBacks = computed(() => !handReal.value || (props.compact && !isOwn.value && !revealHand.value))
const canPlayCards = computed(() => {
	if (!state.value) return false
	if (!personal.controlsSeat(props.seat)) return false
	if (props.seat !== state.value.current || state.value.current !== state.value.active) return false
	if (state.value.pending) return false
	return (state.value.phase === rf.PHASE.PLAY || state.value.phase === rf.PHASE.PRETURN) && controller.canLocalPlay()
})
const commitMode = computed(() => {
	if (!state.value) return false
	return state.value.phase === rf.PHASE.COMMIT && state.value.current === props.seat && personal.controlsSeat(props.seat) && !store.saving
})
const playArea = computed(() => player.value?.playArea ?? [])
const inspireMode = computed(() => {
	if (!state.value) return false
	return (
		state.value.current === props.seat &&
		personal.controlsSeat(props.seat) &&
		store.selectedAction === "INSPIRE" &&
		!store.saving
	)
})
const inspireLimit = computed(() => {
	if (store.selectedAction !== "INSPIRE" || !store.selectedCard) return 0
	try {
		return rf.actionValue(rf.cardAction(rf.cardOf(store.selectedCard), "INSPIRE")) ?? 0
	} catch {
		return 0
	}
})

function togglePlayAreaCard(cardId) {
	if (!inspireMode.value) return
	interaction.togglePlayAreaCard(cardId)
}
function selectedOccurrence(cardId) {
	return store.draftCards.filter((id) => id === cardId).length
}
</script>

<template>
	<section v-if="player" class="handArea" :class="{ compact, own: isOwn }" :aria-label="`${view.seatLabel(seat)} — ${t('und.player.hand')}`">
		<header class="areaHeader">
			<span class="seatName" :style="{ backgroundColor: view.seatColour(seat) }">{{ view.seatLabel(seat) }}</span>
			<span class="zoneLabel">{{ t("und.player.hand") }} ({{ handCount }})</span>
			<span v-if="commitMode" class="hint">{{ t("und.instructions.commitFirst") }}</span>
			<span v-else-if="inspireMode" class="hint">{{ t("und.instructions.inspire", { count: inspireLimit }) }} ({{ store.draftCards.length }}/{{ inspireLimit }})</span>
		</header>
		<div class="handRow">
			<template v-if="showBacks">
				<div class="cardBacks">
					<div class="cardBack" v-for="(_, index) in Math.min(handCount, 8)" :key="index">
						<PieceView kind="back" :id="faction" />
					</div>
					<span v-if="handCount > 8" class="moreCount">+{{ handCount - 8 }}</span>
					<span v-if="handCount === 0" class="empty">{{ t("app.empty") }}</span>
				</div>
			</template>
			<template v-else>
				<HandCard
					v-for="(cardId, index) in handCards"
					:key="`${cardId}-${index}`"
					:cardId="cardId"
					:handIndex="index"
					:playable="canPlayCards"
					:commitMode="commitMode"
				/>
				<div v-if="handCards.length === 0" class="empty">{{ t("app.empty") }}</div>
			</template>
		</div>
		<div v-if="playArea.length" class="playAreaRow">
			<span class="zoneLabel">{{ t("und.player.playArea") }}</span>
			<div v-for="(cardId, index) in playArea" :key="`${cardId}-${index}`" class="playedCardWithInspect">
				<button
					type="button"
					class="miniCard playCard"
					:class="{ selectable: inspireMode, selected: inspireMode && selectedOccurrence(cardId) > 0 }"
					:disabled="!inspireMode"
					:aria-label="`${view.cardName(cardId)}${inspireMode ? ` — ${t('und.player.takeFromPlayArea')}` : ''}`"
					:title="view.cardName(cardId)"
					@click="togglePlayAreaCard(cardId)"
				>
					<PieceView kind="card" :id="cardId" />
					<span v-if="inspireMode && selectedOccurrence(cardId) > 0" class="selectedBadge">{{ selectedOccurrence(cardId) }}</span>
				</button>
				<CardInspectButton :card-id="cardId" />
			</div>
		</div>
	</section>
</template>

<style scoped>
.handArea {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 4px 6px;
	background: rgba(255, 255, 255, 0.35);
	border: 1px solid #a9c4d8;
	border-radius: 6px;
	max-width: 100%;
}
.areaHeader { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.seatName { color: #fff; font-weight: bold; padding: 1px 7px; border-radius: 3px; font-size: 13px; }
.zoneLabel { font-weight: bold; font-size: 12px; color: #244255; }
.hint { font-size: 12px; color: #1a4f73; font-weight: bold; }
.handRow { display: flex; align-items: flex-start; gap: 8px; flex-wrap: wrap; min-height: 28px; }
.handArea.compact .handRow { min-height: 20px; }
.handArea.compact :deep(.handCard) { width: 78px; }
.handArea.compact :deep(.hunkerButton) { display: none; }
.cardBacks { display: flex; align-items: center; gap: 3px; flex-wrap: wrap; }
.cardBack { width: 26px; aspect-ratio: 732 / 1028; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); border-radius: 2px; overflow: hidden; }
.moreCount { font-size: 12px; font-weight: bold; }
.empty { font-size: 12px; color: #556; font-style: italic; }
.playedCardWithInspect { display: flex; flex-direction: column; align-items: center; }
.playAreaRow { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.miniCard {
	width: 54px;
	aspect-ratio: 455 / 631;
	padding: 0;
	border: 2px solid transparent;
	border-radius: 4px;
	background: none;
	overflow: visible;
	position: relative;
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}
.miniCard :deep(.pieceHost) { border-radius: 3px; overflow: hidden; }
.miniCard.selectable { cursor: pointer; }
.miniCard.selectable:hover,
.miniCard.selectable:focus-visible { border-color: #177daf; outline: none; }
.miniCard.selected { border-color: #d18b00; box-shadow: 0 0 0 2px #ffd76a; }
.selectedBadge { position: absolute; top: -6px; right: -6px; background: #d18b00; color: #fff; border-radius: 50%; font-size: 11px; font-weight: bold; padding: 1px 5px; border: 1px solid #fff; }
</style>
