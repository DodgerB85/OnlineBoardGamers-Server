<script setup>
import { computed, ref, watch } from "vue";
import { resultRows, seatColours } from "../labels.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
const props = defineProps({ results: Array, playerName: Function });
const open = ref(false);
const toggle = ref(null);
// Names come back as "\u0001seat\u0001", so each is drawn with its seat's dot.
const rows = computed(() => resultRows(props.results ?? [], (seat) => `\u0001${seat}\u0001`)
	.map(({ phase, lines }) => ({ phase, lines: lines.map(({ text, roll }) => ({ roll, parts: text.split("\u0001") })) })));
const count = computed(() => rows.value.reduce((sum, { lines }) => sum + lines.length, 0));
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
			<template v-for="(row, index) in rows" :key="index">
				<h3>{{ row.phase }}</h3>
				<div>
					<p v-for="(line, i) in row.lines" :key="i" :class="line.roll?.result.toLowerCase()">
						<Dice v-if="line.roll" :dice="line.roll.dice" />
						<template v-for="(part, k) in line.parts" :key="k"><b v-if="k % 2"><span class="seatMarker" :style="{ background: seatColours[part] }"></span>{{ playerName(Number(part)) }}</b><template v-else>{{ part }}</template></template>
					</p>
				</div>
			</template>
		</section>
	</div>
</template>

<style scoped>
.resultControl { flex: none; order: 3; }
.resultControl.open { flex: 1 1 100%; order: 4; display: grid; justify-items: center; gap: 6px; }
.resultControl > button { margin: 0; font-size: 13px; }
.rollResult { display: grid; grid-template-columns: auto auto; gap: 3px 12px; max-height: 26dvh; overflow: auto; padding: 6px 14px; background: #fff; border-radius: 6px; color: #233844; font-size: 13px; line-height: 1.45; }
.rollResult h3 { margin: 0; text-align: right; font: inherit; color: #6b7f90; }
.rollResult p { margin: 0; }
.rollResult b { white-space: nowrap; }
.seatMarker { width: 10px; height: 10px; margin-right: 3px; border-color: #5b6b78; vertical-align: -1px; }
.success { color: #2a6a2a; }
.failure { color: #8a6d00; }
.catastrophe { color: #a02020; }
</style>
