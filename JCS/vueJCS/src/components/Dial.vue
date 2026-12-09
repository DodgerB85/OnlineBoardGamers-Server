<script setup>
import { token } from "../cardArt.js";
import { policyName } from "../labels.js";
import { t } from "../protocol.js";

// The Prime Minister's policy dial (punchboard art, 14 spaces). Space 2 is printed at the top; the arm points at `position`.
// Legal stops (keys "dial:<space>") are the spaces to click when the Prime Minister turns the arm.
const props = defineProps({ position: Number, targets: { type: Map, default: () => new Map() } });
const emit = defineEmits(["pick"]);
const C = 745, SPACES = 14;
const angle = (space) => ((space - 2) * 360) / SPACES;
const at = (deg, r) => `${(C + r * Math.sin((deg * Math.PI) / 180)).toFixed(1)},${(C - r * Math.cos((deg * Math.PI) / 180)).toFixed(1)}`;
const wedge = (space) => {
	const [a, b] = [angle(space) - 180 / SPACES, angle(space) + 180 / SPACES];
	return `M${at(a, 690)} A690 690 0 0 1 ${at(b, 690)} L${at(b, 330)} A330 330 0 0 0 ${at(a, 330)} Z`;
};
const legal = (space) => props.targets.has("dial:" + space);
const pick = (space) => legal(space) && emit("pick", "dial:" + space);
const choosing = () => [...props.targets.keys()].some((key) => key.startsWith("dial:"));
</script>

<template>
	<svg class="dial" :class="{ choosing: choosing() }" viewBox="0 0 1490 1490" role="group" :aria-label="t('Prime Minister dial')">
		<image :href="token('dial')" width="1490" height="1490" />
		<image :href="token('dial-arm')" :x="C - 125" :y="C - 565" width="250" height="676" :transform="`rotate(${angle(position)} ${C} ${C})`" />
		<path v-for="space in SPACES" :key="space" :d="wedge(space - 1)" class="stop" :class="{ legalTarget: legal(space - 1) }"
			:role="legal(space - 1) ? 'button' : undefined" :tabindex="legal(space - 1) ? 0 : undefined"
			:aria-label="legal(space - 1) ? targets.get('dial:' + (space - 1)).map((c) => c.label).join(', ') : undefined"
			@click="pick(space - 1)" @keydown.enter.space.prevent="pick(space - 1)"><title>{{ policyName(space - 1) }}</title></path>
	</svg>
</template>

<style scoped>
.dial { height: 104px; width: 104px; flex: none; }
.dial.choosing { height: 180px; width: 180px; } /* big enough to hit one of 14 wedges */
.stop { fill: #fff; fill-opacity: 0; pointer-events: none; }
.stop.legalTarget { fill: #ffe14a; fill-opacity: .3; stroke: #e0a800; stroke-width: 22; stroke-linejoin: round; cursor: pointer; pointer-events: all; filter: drop-shadow(0 0 30px #ffd34a); }
.stop.legalTarget:hover, .stop.legalTarget:focus { fill-opacity: .55; stroke: #fff2a8; outline: none; }
</style>
