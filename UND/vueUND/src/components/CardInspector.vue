<script setup>
import { computed, nextTick, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as eng from "../js/UNDengine.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import PieceView from "./PieceView.vue"

const store = useModelStore()
const personal = usePersonalStore()
const { t } = useI18n()
const dialog = ref(null)
const card = computed(() => store.inspectedCard ? rf.cardOf(store.inspectedCard) : null)
const unavailableActions = computed(() => {
	const state = store.game
	if (!card.value || !state || !personal.controlsSeat(state.current) || !eng.isPlayablePhase(state) || state.pending || !state.seats[state.current].hand.includes(card.value.id)) return []
	return [...card.value.actions.map((action) => action.type), "HUNKER"]
		.map((type) => ({ type, reason: eng.cardActionError(state, card.value.id, type) }))
		.filter((action) => action.reason)
})
watch(() => store.inspectedCard, async (id) => {
	await nextTick()
	if (id && !dialog.value.open) dialog.value.showModal()
	else if (!id && dialog.value.open) dialog.value.close()
})
function close() {
	store.inspectedCard = null
}
</script>

<template>
	<dialog ref="dialog" class="cardInspector" aria-labelledby="inspectedCardTitle" @cancel.prevent="close" @close="close" @click="$event.target === dialog && close()">
		<template v-if="card">
			<div class="inspectorHeader">
				<h3 id="inspectedCardTitle">{{ view.cardRole(card.id) || view.cardName(card.id) }}</h3>
				<button type="button" class="actionsLineButton" autofocus @click="close">{{ t("panels.close") }}</button>
			</div>
			<div class="enlargedCard"><PieceView kind="card" :id="card.id" /></div>
			<ul v-if="unavailableActions.length" class="unavailableActions">
				<li v-for="action in unavailableActions" :key="action.type">{{ view.actionLabel(action.type) }}: {{ t(`und.errors.${action.reason}`) }}</li>
			</ul>
		</template>
	</dialog>
</template>

<style scoped>
.cardInspector { width: min(390px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 12px; box-sizing: border-box; border: 2px solid #7da5c1; border-radius: 6px; background: #d4eafd; color: #17384d; overflow-y: auto; }
.cardInspector::backdrop { background: rgba(0, 0, 0, .45); }
.inspectorHeader { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.inspectorHeader h3 { margin: 0; font-size: 16px; }
.enlargedCard { width: min(100%, 340px); aspect-ratio: 455 / 631; margin: auto; }
.unavailableActions { padding-left: 20px; font-size: 13px; }
</style>
