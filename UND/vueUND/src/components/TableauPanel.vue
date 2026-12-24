<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as controller from "../js/UNDcontroller.js"
import * as interaction from "../js/UNDinteraction.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import PieceView from "./PieceView.vue"
import CardInspectButton from "./CardInspectButton.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const props = defineProps({ seat: { type: Number, required: true } })

const state = computed(() => {
	void store.version
	return store.game
})
const player = computed(() => state.value?.seats?.[props.seat] ?? null)
const faction = computed(() => (props.seat === 0 ? "USA" : "AXIS"))
const isOwn = computed(() => personal.controlsSeat(props.seat))

const bolsterMode = computed(() => {
	if (!state.value) return false
	return (
		state.value.current === props.seat &&
		personal.controlsSeat(props.seat) &&
		store.selectedAction === "BOLSTER" &&
		!store.saving &&
		controller.canLocalPlay()
	)
})
const bolsterLimit = computed(() => {
	if (store.selectedAction !== "BOLSTER" || !store.selectedCard) return 0
	try {
		return rf.actionValue(rf.cardAction(rf.cardOf(store.selectedCard), "BOLSTER")) ?? 0
	} catch {
		return 0
	}
})
const bolsterAction = computed(() => {
	if (!store.selectedCard) return null
	try {
		return rf.cardAction(rf.cardOf(store.selectedCard), "BOLSTER")
	} catch {
		return null
	}
})

function groupCards(list, hidden = false) {
	const groups = new Map()
	for (const cardId of list) {
		const key = hidden || !cardId ? "__hidden__" : cardId
		const entry = groups.get(key) ?? { key, cardId: hidden ? null : cardId, count: 0 }
		entry.count++
		groups.set(key, entry)
	}
	return [...groups.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)))
}

const supplyGroups = computed(() => groupCards(player.value?.supply ?? []))
const discardGroups = computed(() => groupCards(player.value?.discard ?? []))
const eliminatedReal = computed(() => !!player.value && !player.value.eliminated.some((id) => id === null))
const eliminatedGroups = computed(() => groupCards(player.value?.eliminated ?? [], !eliminatedReal.value))
const deckCount = computed(() => player.value?.deck?.length ?? 0)

function supplySelectedCount(cardId) {
	return store.draftCards.filter((id) => id === cardId).length
}
function supplyAllowed(cardId) {
	if (!bolsterMode.value) return false
	const def = bolsterAction.value
	if (!def) return false
	const card = rf.cardOf(cardId)
	if (def.squad && card.squad !== def.squad) return false
	const rules = rf.scenarioRules(state.value.scenario)
	if (state.value.scenario === 14 && props.seat === 0 && !state.value.board.tiles.find((tile) => tile?.radio)?.controlled[0]) return false
	if (state.value.scenario === 18 && props.seat === 0 && rules.hillUnits?.includes(card.unitId)) return false
	if (state.value.scenario === 21 && props.seat === 0 && (state.value.board.special.escapedUnits ?? []).includes(card.unitId)) return false
	const selected = supplySelectedCount(cardId)
	const supplyCount = player.value.supply.filter((id) => id === cardId).length
	if (store.draftCards.length >= bolsterLimit.value && selected === 0) return false
	if (selected >= supplyCount && selected === 0) return false
	return true
}
function clickSupply(cardId) {
	if (!supplyAllowed(cardId)) return
	interaction.toggleSupplyCard(cardId)
}
</script>

<template>
	<section v-if="player" class="tableauPanel" :class="{ own: isOwn }" :aria-label="view.seatLabel(seat)">
		<header class="panelHeader">
			<span class="seatName" :style="{ backgroundColor: view.seatColour(seat) }">{{ view.seatLabel(seat) }}</span>
			<span class="pileCounts">{{ t("und.player.deck") }}: {{ deckCount }} · {{ t("und.player.eliminated") }}: {{ player.eliminated.length }}</span>
		</header>
		<div class="zoneRow">
			<span class="zoneLabel">{{ t("und.player.supply") }}</span>
			<div class="cardStrip">
				<div v-for="group in supplyGroups" :key="group.key" class="cardWithInspect">
					<button
						type="button"
						class="miniCard"
						:class="{ selectable: supplyAllowed(group.cardId), selected: bolsterMode && supplySelectedCount(group.cardId) > 0 }"
						:disabled="!supplyAllowed(group.cardId)"
						:aria-label="`${view.cardName(group.cardId)} ×${group.count}${bolsterMode ? ` — ${t('und.player.takeFromSupply')}` : ''}`"
						:title="`${view.cardName(group.cardId)} ×${group.count}`"
						@click="clickSupply(group.cardId)"
					>
						<PieceView kind="card" :id="group.cardId" />
						<span class="countBadge">{{ group.count }}</span>
						<span v-if="bolsterMode && supplySelectedCount(group.cardId) > 0" class="selectedBadge">{{ supplySelectedCount(group.cardId) }}</span>
					</button>
					<CardInspectButton :card-id="group.cardId" />
				</div>
				<span v-if="!supplyGroups.length" class="empty">{{ t("app.empty") }}</span>
			</div>
			<span v-if="bolsterMode" class="hint">{{ t("und.instructions.bolster", { count: bolsterLimit }) }} ({{ store.draftCards.length }}/{{ bolsterLimit }})</span>
		</div>
		<div class="zoneRow">
			<span class="zoneLabel">{{ t("und.player.discard") }}</span>
			<div class="cardStrip">
				<div v-for="group in discardGroups" :key="group.key" class="cardWithInspect">
					<div class="miniCard" :title="`${view.cardName(group.cardId)} ×${group.count}`">
						<PieceView kind="card" :id="group.cardId" />
						<span class="countBadge">{{ group.count }}</span>
					</div>
					<CardInspectButton :card-id="group.cardId" />
				</div>
				<span v-if="!discardGroups.length" class="empty">{{ t("app.empty") }}</span>
			</div>
		</div>
		<div class="zoneRow inlineZones">
			<div class="zoneGroup">
				<span class="zoneLabel">{{ t("und.player.deck") }}</span>
				<div class="miniBack">
					<PieceView kind="back" :id="faction" />
					<span class="countBadge">{{ deckCount }}</span>
				</div>
			</div>
			<div class="zoneGroup">
				<span class="zoneLabel">{{ t("und.player.eliminated") }}</span>
				<div class="cardStrip">
					<div v-for="group in eliminatedGroups" :key="group.key" class="cardWithInspect">
						<div class="miniCard eliminatedCard" :title="group.cardId ? `${view.cardName(group.cardId)} ×${group.count}` : t('app.empty')">
							<PieceView v-if="group.cardId" kind="card" :id="group.cardId" />
							<span v-else class="hiddenElim">?</span>
							<span class="countBadge">{{ group.count }}</span>
						</div>
						<CardInspectButton v-if="group.cardId" :card-id="group.cardId" />
					</div>
					<span v-if="!eliminatedGroups.length" class="empty">{{ t("app.empty") }}</span>
				</div>
			</div>
		</div>
	</section>
</template>

<style scoped>
.tableauPanel {
	background: rgba(255, 255, 255, 0.58);
	border: 1px solid #9fbfd6;
	border-radius: 6px;
	padding: 5px 7px;
	display: flex;
	flex-direction: column;
	gap: 4px;
	text-align: left;
}
.panelHeader { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.seatName { color: #fff; font-weight: bold; padding: 1px 7px; border-radius: 3px; font-size: 13px; }
.pileCounts { font-size: 12px; color: #244255; font-weight: bold; }
.zoneRow { display: flex; flex-direction: column; gap: 2px; }
.inlineZones { flex-direction: row; align-items: flex-start; gap: 10px; }
.zoneGroup { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.zoneLabel { font-size: 11px; font-weight: bold; color: #31566e; text-transform: uppercase; letter-spacing: .03em; }
.hint { font-size: 11px; color: #1a4f73; font-weight: bold; }
.cardWithInspect { display: flex; flex-direction: column; align-items: center; gap: 3px; }
.cardStrip { display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
.miniCard {
	width: 34px;
	aspect-ratio: 455 / 631;
	padding: 0;
	border: 1px solid #777;
	border-radius: 3px;
	background: #f4eedf;
	position: relative;
	overflow: visible;
	box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
	flex: 0 0 auto;
}
.miniCard :deep(.pieceHost) { border-radius: 2px; overflow: hidden; }
button.miniCard { cursor: default; }
.miniCard.selectable { cursor: pointer; border-color: #177daf; }
.miniCard.selectable:hover,
.miniCard.selectable:focus-visible { outline: 2px solid #177daf; outline-offset: 1px; }
.miniCard.selected { border-color: #d18b00; box-shadow: 0 0 0 2px #ffd76a; }
.countBadge { position: absolute; bottom: -5px; right: -5px; background: #333; color: #fff; border-radius: 8px; font-size: 10px; font-weight: bold; padding: 0 4px; line-height: 14px; border: 1px solid #fff; }
.selectedBadge { position: absolute; top: -5px; right: -5px; background: #d18b00; color: #fff; border-radius: 50%; font-size: 10px; font-weight: bold; padding: 0 4px; line-height: 14px; border: 1px solid #fff; }
.miniBack { width: 34px; aspect-ratio: 732 / 1028; position: relative; border: 1px solid #777; border-radius: 3px; overflow: visible; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.3); }
.miniBack :deep(.pieceHost) { border-radius: 2px; overflow: hidden; }
.eliminatedCard { background: #c9c9c9; display: flex; align-items: center; justify-content: center; }
.hiddenElim { font-size: 16px; font-weight: bold; color: #555; }
.empty { font-size: 12px; color: #667; font-style: italic; }
</style>
