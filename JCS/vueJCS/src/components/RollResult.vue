<script setup>
import { computed, ref, watch } from "vue";
import { noteText, rollText, withoutEmptyPhases } from "../labels.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
const props = defineProps({ results: Array, playerName: Function });
const open = ref(false);
const toggle = ref(null);
// In the order they happened, under a heading per phase.
const lines = computed(() => withoutEmptyPhases(props.results ?? []).map((line, i, all) => line.dice
	? { roll: line, text: rollText(line, false, all.slice(0, i).findLast(({ dice }) => dice), null, props.playerName) }
	: { heading: line.note === "phase", text: noteText(line, props.playerName) }).filter(({ text }) => text));
const count = computed(() => lines.value.filter(({ heading }) => !heading).length);
// New results show themselves; a page load does not reopen old ones.
watch(() => JSON.stringify(props.results ?? []), () => { open.value = count.value > 0; });
function close() {
	open.value = false;
	toggle.value?.focus();
}
</script>

<template>
	<div v-if="count" class="resultControl" :class="{ open }" @keydown.esc.stop.prevent="close()">
		<button ref="toggle" type="button" class="actionsLineButton" :aria-expanded="open" aria-controls="latestResults" @click="open = !open">{{ t("Results") }} · {{ count }} {{ open ? "▲" : "▼" }}</button>
		<section v-if="open" id="latestResults" class="rollResult" :aria-label="t('Latest result')">
			<p v-for="(line, index) in lines" :key="index" :class="line.heading ? 'heading' : line.roll ? ['roll', line.roll.result.toLowerCase()] : 'note'">
				<Dice v-if="line.roll" :dice="line.roll.dice" /><span class="text">{{ line.text }}</span>
			</p>
		</section>
	</div>
</template>

<style scoped>
.resultControl { flex: none; order: 3; }
.resultControl.open { flex: 1 1 100%; order: 4; display: grid; justify-items: center; gap: 6px; }
.resultControl > button { margin: 0; font-size: 13px; }
.rollResult { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 8px; max-height: 26dvh; overflow: auto; color: #233844; font-size: 13px; }
.rollResult p { margin: 0; }
.roll { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 8px; background: #fff; border: 1px solid #c9d6e2; }
.roll .text { margin-left: 2px; font-weight: bold; }
.rollResult .heading { flex: 1 1 100%; margin-top: 2px; text-align: center; font-weight: bold; color: #334d62; }
.success .text { color: #2a6a2a; }
.failure .text { color: #8a6d00; }
.catastrophe .text { color: #a02020; }
.note { padding: 2px 8px; border-radius: 8px; background: #fff; border: 1px solid #c9d6e2; }
</style>
