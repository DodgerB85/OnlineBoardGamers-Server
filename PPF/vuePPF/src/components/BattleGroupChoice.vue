<script setup>
import { computed, ref } from "vue";
import UnitMark from "./UnitMark.vue";
import { t } from "../protocol.js";

const props = defineProps({ entries: Array, disabled: Boolean, armyColour: String, tribeColour: String, unitArt: String });
const emit = defineEmits(["choose"]);
const groups = computed(() => props.entries.map(({ option }) => option.battleGroup));
const armies = ref(groups.value[0].armies);
const tribes = ref(groups.value[0].tribes);
const armyCounts = computed(() => [...new Set(groups.value.map((group) => group.armies))].sort((a, b) => a - b));
const tribeCounts = computed(() => groups.value.filter((group) => group.armies === armies.value).map((group) => group.tribes).sort((a, b) => a - b));
const choice = computed(() => props.entries.find(({ option }) => option.battleGroup.armies === armies.value && option.battleGroup.tribes === tribes.value));
const rows = computed(() => [
	{ type: "army", label: t("Armies"), value: armies.value, counts: armyCounts.value, set: setArmies },
	{ type: "tribe", label: t("Tribes"), value: tribes.value, counts: tribeCounts.value, set: (count) => { tribes.value = count; } },
]);
const next = (row, step) => row.counts[row.counts.indexOf(row.value) + step];
function setArmies(count) {
	armies.value = count;
	// keep the tribe count if it is still legal, else the nearest legal one
	tribes.value = tribeCounts.value.reduce((best, count) => Math.abs(count - tribes.value) < Math.abs(best - tribes.value) ? count : best);
}
</script>

<template>
	<div class="battleGroup">
		<div v-for="row in rows" :key="row.type" class="row" role="group" :aria-label="row.label">
			<span :title="row.label"><UnitMark :type="row.type" :colour="row.type === 'army' ? armyColour : tribeColour" :unit-art="unitArt" :size="28" /></span>
			<button type="button" class="actionsLineButton" :disabled="disabled || next(row, -1) === undefined" :aria-label="t('Fewer') + ' ' + row.label" @click="row.set(next(row, -1))">−</button>
			<output>{{ row.value }}</output>
			<button type="button" class="actionsLineButton" :disabled="disabled || next(row, 1) === undefined" :aria-label="t('More') + ' ' + row.label" @click="row.set(next(row, 1))">+</button>
		</div>
		<button type="button" class="actionsLineButton" :disabled="disabled || !choice" @click="emit('choose', choice.option)">{{ t("Confirm battle group") }}</button>
	</div>
</template>

<style scoped>
.battleGroup { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 12px; }
.row { display: flex; align-items: center; gap: 4px; }
.row > span { display: inline-flex; width: 28px; height: 28px; }
.row output { min-width: 1.5em; text-align: center; font-weight: bold; font-size: 18px; }
.row .actionsLineButton { margin: 3px; min-width: 32px; }
</style>
