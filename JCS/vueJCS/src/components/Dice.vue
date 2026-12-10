<script setup>
import { t } from "../protocol.js";

// Drawn dice (1s and 2s, the winning faces, get a green rim). Pip positions on a 0..30 die face.
defineProps({ dice: Array });
const PIPS = { 1: [[15, 15]], 2: [[8, 8], [22, 22]], 3: [[8, 8], [15, 15], [22, 22]], 4: [[8, 8], [22, 8], [8, 22], [22, 22]], 5: [[8, 8], [22, 8], [15, 15], [8, 22], [22, 22]], 6: [[8, 7], [22, 7], [8, 15], [22, 15], [8, 23], [22, 23]] };
</script>

<template>
	<svg v-for="(d, i) in dice" :key="i" class="die" :class="{ win: d <= 2 }" viewBox="-2 -2 34 34" :aria-label="t('Die') + ' ' + d" role="img">
		<rect x="0" y="0" width="30" height="30" rx="6" />
		<circle v-for="([x, y], k) in PIPS[d]" :key="k" :cx="x" :cy="y" r="3" />
	</svg>
</template>

<style scoped>
.die { width: 20px; height: 20px; vertical-align: middle; filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.35)); }
.die rect { fill: #b3262a; stroke: #3a0d0e; stroke-width: 1.5; }
.die circle { fill: #fff; }
.die.win rect { stroke: #2a7a2a; stroke-width: 3; }
</style>
