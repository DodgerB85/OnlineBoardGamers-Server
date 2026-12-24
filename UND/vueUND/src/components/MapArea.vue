<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as interaction from "../js/UNDinteraction.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import PieceView from "./PieceView.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const state = computed(() => {
	void store.version
	return store.game
})

const highlights = computed(() => {
	void store.version
	return interaction.computeHighlights(store.game, store)
})

const layout = computed(() => {
	const board = state.value?.board
	if (!board) return { tile: 100, width: 400, height: 400 }
	const spanX = board.horizontal ? board.width + 0.5 : board.height
	const spanY = board.horizontal ? board.height : board.width + 0.5
	const tile = Math.max(58, Math.min(145, Math.floor(Math.min(520 / spanX, 470 / spanY))))
	return { tile, width: Math.round(spanX * tile), height: Math.round(spanY * tile) }
})

const tiles = computed(() => {
	void store.version
	const board = state.value?.board
	if (!board) return []
	const result = []
	for (let index = 0; index < board.tiles.length; index++) {
		const tile = board.tiles[index]
		if (!tile) continue
		const row = Math.floor(index / board.width)
		const col = index % board.width
		let x
		let y
		if (board.horizontal) {
			x = col + (row % 2 === 1 ? 0.5 : 0)
			y = row
		} else {
			x = row
			y = col + (row % 2 === 1 ? 0.5 : 0)
		}
		const units = []
		for (const [unitId, pos] of Object.entries(board.units)) {
			if (pos.tile === index) units.push({ unitId, suppressed: pos.suppressed })
		}
		units.sort((a, b) => a.unitId.localeCompare(b.unitId))
		result.push({ index, tile, row, col, x, y, units })
	}
	return result
})

function tileStyle(entry) {
	const { tile } = layout.value
	return {
		left: `${Math.round(entry.x * tile)}px`,
		top: `${Math.round(entry.y * tile)}px`,
		width: `${tile}px`,
		height: `${tile}px`,
	}
}
function terrainStyle(entry) {
	return { transform: `rotate(${Number(entry.tile.rotation) || 0}deg)` }
}
function vpMarkerId(entry) {
	const vp = Number(entry.tile.vp) || 0
	if (vp >= 1 && vp <= 5) return `VP${vp}`
	return "VPblank"
}
function hasObjective(entry) {
	return (Number(entry.tile.vp) || 0) > 0 || !!entry.tile.radio
}
function markerList(entry) {
	const list = []
	for (const side of [0, 1]) {
		const faction = side === 0 ? "USA" : "AXIS"
		if (entry.tile.controlled[side]) list.push(`${faction}controlled`)
		else if (entry.tile.scouted[side]) list.push(`${faction}scouted`)
	}
	return list
}
function targetMarkers(entry) {
	const list = []
	if (entry.tile.mortarTarget[0]) list.push("USAmortarTarget")
	if (entry.tile.mortarTarget[1]) list.push("AXISmortarTarget")
	return list
}
function unitSize(entry) {
	const count = entry.units.length
	const tile = layout.value.tile
	if (count <= 1) return Math.round(tile * 0.46)
	if (count <= 4) return Math.round(tile * 0.38)
	return Math.round(tile * 0.28)
}
function unitIsTarget(unitId) {
	return highlights.value.units.has(unitId)
}
function tileIsTarget(entry) {
	return highlights.value.tiles.has(entry.index)
}
function isPreview(entry) {
	return highlights.value.previewTile === entry.index
}
function clickTile(entry) {
	if (!tileIsTarget(entry)) return
	interaction.clickTile(entry.index)
}
function clickUnit(unitId) {
	if (!unitIsTarget(unitId)) return
	interaction.clickUnit(unitId)
}
function unitLabel(unit) {
	let label = `${view.unitName(unit.unitId)}${unit.suppressed ? ` — ${t("und.board.hunker")}` : ""}`
	if (unitIsTarget(unit.unitId) && ["ATTACK", "SUPPRESS"].includes(store.selectedAction)) {
		label += ` — ${t("und.combat.preview", view.attackerDefenceText(state.value, highlights.value.previewTile, unit.unitId, store.selectedAction))}`
	}
	return label
}

function tileLabel(entry) {
	const parts = [entry.tile.name]
	if (entry.tile.vp) parts.push(t("und.board.objective", { vp: entry.tile.vp }))
	if (entry.tile.radio) parts.push(t("und.board.radio"))
	if (entry.units.length) parts.push(entry.units.map((u) => `${view.unitName(u.unitId)}${u.suppressed ? ` (${t("und.board.hunker")})` : ""}`).join(", "))
	if (tileIsTarget(entry) && store.selectedAction === "BLAST") {
		for (const unit of entry.units) parts.push(`${view.unitName(unit.unitId)}: ${t("und.combat.preview", view.attackerDefenceText(state.value, -1, unit.unitId, "BLAST"))}`)
	}
	return parts.join(" — ")
}
</script>

<template>
	<div id="mapArea" :aria-label="t('und.sections.map')">
		<div id="mapBoard" :style="{ width: layout.width + 'px', height: layout.height + 'px' }">
			<div
				v-for="entry in tiles"
				:key="entry.index"
				class="mapTile"
				:class="{ legal: tileIsTarget(entry), preview: isPreview(entry) }"
				:style="tileStyle(entry)"
				:role="tileIsTarget(entry) ? 'button' : undefined"
				:tabindex="tileIsTarget(entry) ? 0 : undefined"
				:aria-label="tileIsTarget(entry) ? `${entry.tile.name} — ${t('und.sections.actions')}` : undefined"
				:title="tileLabel(entry)"
				@click="clickTile(entry)"
				@keydown.enter.prevent="clickTile(entry)"
				@keydown.space.prevent="clickTile(entry)"
			>
				<div class="terrain" :style="terrainStyle(entry)">
					<PieceView kind="terrain" :id="entry.tile.name" />
				</div>
				<div v-if="hasObjective(entry)" class="vpMarker" :title="t('und.board.objective', { vp: entry.tile.vp })">
					<PieceView kind="marker" :id="vpMarkerId(entry)" />
					<span v-if="Number(entry.tile.vp) > 5" class="vpOverflow">{{ entry.tile.vp }}</span>
				</div>
				<div v-if="entry.tile.radio" class="radioMarker"><PieceView kind="marker" id="Radio" /></div>
				<div class="controlMarkers">
					<div v-for="marker in markerList(entry)" :key="marker" class="controlMarker">
						<PieceView kind="marker" :id="marker" />
					</div>
				</div>
				<div class="targetMarkers">
					<div v-for="marker in targetMarkers(entry)" :key="marker" class="targetMarker">
						<PieceView kind="marker" :id="marker" />
					</div>
				</div>
				<div class="spawnMarkers">
					<div v-for="marker in entry.tile.spawns" :key="marker" class="spawnMarker">
						<PieceView kind="marker" :id="marker" />
					</div>
				</div>
				<div class="unitLayer">
					<button
						v-for="unit in entry.units"
						:key="unit.unitId"
						v-show="true"
						:type="unitIsTarget(unit.unitId) ? 'button' : 'button'"
						class="unitToken"
						:class="{ selectable: unitIsTarget(unit.unitId) }"
						:style="{ width: unitSize(entry) + 'px', height: unitSize(entry) + 'px' }"
						:disabled="!unitIsTarget(unit.unitId)"
						:tabindex="unitIsTarget(unit.unitId) ? 0 : -1"
						:aria-label="unitLabel(unit)"
						:title="unitLabel(unit)"
						@click.stop="clickUnit(unit.unitId)"
					>
						<PieceView kind="unit" :id="unit.unitId" :suppressed="unit.suppressed" />
					</button>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
#mapArea {
	display: flex;
	justify-content: center;
	align-items: flex-start;
	padding: 2px;
}
#mapBoard { position: relative; flex: 0 0 auto; }
.mapTile {
	position: absolute;
	box-sizing: border-box;
	border: 2px solid #3a3428;
	border-radius: 4px;
	background: #d8c9a3;
	overflow: hidden;
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}
.mapTile.legal {
	cursor: pointer;
	outline: 3px solid #177daf;
	outline-offset: -3px;
	box-shadow: 0 0 8px rgba(23, 125, 175, 0.7);
}
.mapTile.legal:hover,
.mapTile.legal:focus-visible { outline-color: #0b4f73; filter: brightness(1.08); }
.mapTile.preview { box-shadow: 0 0 0 3px #ffd76a, 0 0 8px rgba(255, 215, 106, 0.8); }
.terrain { position: absolute; inset: 0; }
.vpMarker { position: absolute; top: 2%; left: 2%; width: 27%; aspect-ratio: 1; pointer-events: none; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.5)); }
.vpOverflow { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 12px; font-weight: bold; text-shadow: 0 1px 2px #000; }
.radioMarker { position: absolute; top: 30%; left: 2%; width: 22%; aspect-ratio: 1; pointer-events: none; }
.controlMarkers { position: absolute; top: 2%; right: 2%; display: flex; flex-direction: column; gap: 1px; width: 25%; pointer-events: none; }
.controlMarker { width: 100%; aspect-ratio: 1; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.45)); }
.targetMarkers { position: absolute; bottom: 2%; right: 2%; display: flex; flex-direction: column; gap: 1px; width: 27%; pointer-events: none; }
.targetMarker { width: 100%; aspect-ratio: 1; }
.spawnMarkers { position: absolute; bottom: 2%; left: 2%; display: flex; flex-wrap: wrap; gap: 1px; width: 34%; pointer-events: none; }
.spawnMarker { width: 46%; aspect-ratio: 1; opacity: 0.9; }
.unitLayer {
	position: absolute;
	inset: 9% 4% 12% 4%;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 1px;
	pointer-events: none;
}
.unitToken {
	padding: 0;
	margin: 0;
	border: 2px solid transparent;
	border-radius: 50%;
	background: transparent;
	overflow: visible;
	pointer-events: none;
	flex: 0 0 auto;
}
.unitToken.selectable {
	pointer-events: auto;
	cursor: pointer;
	border-color: #177daf;
	box-shadow: 0 0 5px #177daf;
}
.unitToken.selectable:hover,
.unitToken.selectable:focus-visible {
	outline: 2px solid #0b4f73;
	outline-offset: 1px;
}
.unitToken :deep(.pieceHost) { border-radius: 50%; overflow: hidden; }
</style>
