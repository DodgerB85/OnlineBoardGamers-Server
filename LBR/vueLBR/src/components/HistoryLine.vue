<script setup>
import { cellName, catastropheStyle, leaderStyle, monumentStyle, tileStyle } from "../js/LBRview.js";

defineProps({
	parts: { type: Array, default: () => [] },
	size: { type: Number, default: 18 },
});
</script>

<template>
	<span class="history-line">
		<template v-for="(part, index) in parts" :key="index">
			<span v-if="part.text">{{ part.text }}</span>
			<span v-else-if="part.tile" class="inline-tile" :style="tileStyle(part.tile, size)" aria-hidden="true"></span>
			<span
				v-else-if="part.leader"
				class="inline-leader"
				:style="leaderStyle(part.leader.seat, part.leader.colour, size)"
				aria-hidden="true"
			></span>
			<span v-else-if="part.monument" class="inline-monument" :style="monumentStyle(part.monument, size)" aria-hidden="true"></span>
			<span v-else-if="part.catastrophe" class="inline-catastrophe" :style="catastropheStyle(size)" aria-hidden="true"></span>
			<span v-else-if="part.treasure" class="inline-treasure" aria-hidden="true"></span>
			<span v-else-if="part.cell != null && part.cell >= 0" class="inline-cell">{{ cellName(part.cell) }}</span>
		</template>
	</span>
</template>

<style scoped>
.inline-tile,
.inline-leader,
.inline-monument,
.inline-catastrophe {
	display: inline-block;
	vertical-align: -3px;
	margin: 0 1px;
	background-repeat: no-repeat;
}
.inline-cell {
	display: inline-block;
	padding: 0 3px;
	font-size: 0.85em;
	font-weight: bold;
	line-height: 1.2;
	border: 1px solid rgba(102, 57, 49, 0.5);
	border-radius: 3px;
	vertical-align: 1px;
}
.inline-treasure {
	display: inline-block;
	width: 16px;
	height: 16px;
	margin: 0 2px;
	vertical-align: -3px;
	border: 1px solid #663931;
	border-radius: 3px;
	background: radial-gradient(circle at 30% 30%, #fff6d8, #fbf236 50%, #b98151);
}
</style>
