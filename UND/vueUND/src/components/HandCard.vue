<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as controller from "../js/UNDcontroller.js"
import * as interaction from "../js/UNDinteraction.js"
import { useModelStore } from "../stores/UNDstore.js"
import PieceView from "./PieceView.vue"
import CardInspectButton from "./CardInspectButton.vue"
import * as eng from "../js/UNDengine.js"

const { t } = useI18n()
const store = useModelStore()
const props = defineProps({
	cardId: { type: String, required: true },
	playable: { type: Boolean, default: false },
	commitMode: { type: Boolean, default: false },
	handIndex: { type: Number, default: -1 },
})

const card = computed(() => rf.cardOf(props.cardId))
const layout = computed(() => rf.getCatalog()?.layouts?.card ?? null)
const actionErrors = computed(() => {
	if (!props.playable || props.commitMode) return {}
	return Object.fromEntries([...card.value.actions.map((action) => action.type), "HUNKER"].map((type) => [type, eng.cardActionError(store.game, props.cardId, type)]))
})
const selected = computed(() => store.selectedCard === props.cardId)

function actionStyle(action) {
	const pos = layout.value?.actionPositions?.[action.area] ?? [227, 600]
	const wide = String(action.area).startsWith("CardT") || String(action.area).startsWith("CardB")
	const width = wide ? 52 : 41
	const left = (Number(pos[0]) / 455) * 100 - width / 2
	const top = ((Number(pos[1]) - 30) / 631) * 100
	return { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: "9.5%" }
}

function actionLabel(action) {
	return [action.label, action.value, action.squad].filter((part) => part !== null && part !== undefined && part !== "").join(" ")
}

function chooseAction(action) {
	interaction.chooseCardAction(props.cardId, action.type)
}

function chooseHunker() {
	interaction.chooseCardAction(props.cardId, "HUNKER")
}

function commit() {
	if (!props.commitMode) return
	void controller.submitCommitInitiative(props.cardId)
}
</script>

<template>
	<div class="handCard" :class="{ selected, commitMode, playable }">
		<div class="cardFrame">
			<PieceView kind="card" :id="cardId" />
			<button
				v-if="commitMode"
				type="button"
				class="commitLayer"
				:aria-label="`${t('und.controls.commit')}: ${card.name}`"
				:title="`${t('und.controls.commit')}: ${card.name}`"
				@click="commit"
			></button>
			<template v-if="playable && !commitMode && !card.fog">
				<button
					v-for="action in card.actions"
					:key="action.code"
					type="button"
					class="actionHotspot"
					:style="actionStyle(action)"
					:aria-label="`${actionLabel(action)} — ${card.name}`"
					:disabled="!!actionErrors[action.type]"
					:title="actionErrors[action.type] ? t(`und.errors.${actionErrors[action.type]}`) : actionLabel(action)"
					@click.stop="chooseAction(action)"
				></button>
			</template>
		</div>
		<div class="cardControls">
			<CardInspectButton :card-id="cardId" />
			<button v-if="playable && !commitMode && !card.fog" type="button" :disabled="!!actionErrors.HUNKER" class="hunkerButton actionsLineButton" :title="actionErrors.HUNKER ? t(`und.errors.${actionErrors.HUNKER}`) : `${t('und.actions.HUNKER')}: ${card.name}`" @click.stop="chooseHunker">
				{{ t("und.actions.HUNKER") }}
			</button>
		</div>
		<div v-if="commitMode" class="cardCaption">{{ t("und.controls.commit") }}</div>
	</div>
</template>

<style scoped>
.handCard {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 2px;
	width: 144px;
	flex: 0 0 auto;
	position: relative;
}
.cardFrame {
	position: relative;
	width: 100%;
	aspect-ratio: 455 / 631;
	border-radius: 6px;
	overflow: hidden;
	box-shadow: 0 2px 5px rgba(0, 0, 0, 0.35);
	background: #f4eedf;
	transition: transform 0.12s ease-out, box-shadow 0.12s ease-out;
}
.handCard.selected .cardFrame {
	transform: translateY(-6px);
	box-shadow: 0 0 0 3px #177daf, 0 4px 8px rgba(0, 0, 0, 0.35);
}
.handCard.commitMode .commitLayer {
	position: absolute;
	inset: 0;
	border: 0;
	background: rgba(23, 125, 175, 0.04);
	cursor: pointer;
	padding: 0;
}
.handCard.commitMode .commitLayer:hover,
.handCard.commitMode .commitLayer:focus-visible {
	background: rgba(23, 125, 175, 0.16);
	outline: 3px solid #177daf;
	outline-offset: -3px;
}
.actionHotspot {
	position: absolute;
	border: 2px solid transparent;
	border-radius: 4px;
	background: rgba(255, 255, 255, 0.01);
	cursor: pointer;
	padding: 0;
}
.actionHotspot:hover,
.actionHotspot:focus-visible {
	border-color: #177daf;
	background: rgba(23, 125, 175, 0.16);
	outline: none;
}
.hunkerButton {
	font-size: 11px;
	line-height: 1.1;
	min-height: 20px;
	padding: 2px 6px;
	margin: 0;
	border-width: 1px;
}
.cardCaption {
	font-size: 11px;
	font-weight: bold;
	color: #1a4f73;
}
.cardControls { display: flex; align-items: center; gap: 4px; }
.actionHotspot:disabled { cursor: default; background: rgba(255, 255, 255, .6); }
</style>
