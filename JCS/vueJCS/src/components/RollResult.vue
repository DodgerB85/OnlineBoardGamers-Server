<script setup>
import { rollText } from "../labels.js";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
defineProps({ rolls: Array, notes: Array });
// Pip positions on a 0..30 die face.
const PIPS = { 1: [[15, 15]], 2: [[8, 8], [22, 22]], 3: [[8, 8], [15, 15], [22, 22]], 4: [[8, 8], [22, 8], [8, 22], [22, 22]], 5: [[8, 8], [22, 8], [15, 15], [8, 22], [22, 22]], 6: [[8, 7], [22, 7], [8, 15], [22, 15], [8, 23], [22, 23]] };
</script>

<template>
	<section v-if="rolls?.length || notes?.length" class="rollResult" :aria-label="t('Latest result')">
		<p v-for="(note, index) in notes" :key="'n' + index" class="note">{{ note }}</p>
		<p v-for="(roll, index) in rolls" :key="index" class="roll" :class="roll.result.toLowerCase()">
			<svg v-for="(d, i) in roll.dice" :key="i" class="die" :class="{ win: d <= 2 }" viewBox="-2 -2 34 34" :aria-label="t('Die') + ' ' + d" role="img">
				<rect x="0" y="0" width="30" height="30" rx="6" />
				<circle v-for="([x, y], k) in PIPS[d]" :key="k" :cx="x" :cy="y" r="3" />
			</svg>
			<span class="text">{{ rollText(roll) }}</span>
		</p>
	</section>
</template>

<style scoped>
.rollResult { display: flex; flex-direction: column; align-items: center; gap: 4px; margin: 4px 0; font-size: 0.95rem; }
.rollResult p { margin: 0; }
.roll { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 8px; background: #fff; border: 1px solid #c9d6e2; }
.die { width: 26px; height: 26px; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35)); }
.die rect { fill: #b3262a; stroke: #3a0d0e; stroke-width: 1.5; }
.die circle { fill: #fff; }
.die.win rect { stroke: #2a7a2a; stroke-width: 3; }
.text { margin-left: 4px; font-weight: bold; }
.success .text { color: #2a6a2a; }
.failure .text { color: #8a6d00; }
.catastrophe .text { color: #a02020; }
.note { font-weight: bold; }
</style>
