<script setup>
import { computed, useId } from "vue";
import { icons } from "../art.js";
import armyIcon from "../../../assets/icons/unit-cannon.webp?url";
import roadIcon from "../../../assets/icons/unit-stone-path.webp?url";
import tribeIcon from "../../../assets/icons/unit-cube.webp?url";

const props = defineProps({
	type: { type: String, required: true },
	colour: { type: String, required: true },
	unitArt: { type: String, default: "icons" },
	size: { type: Number, default: 20 },
	count: { type: Number, default: 1 },
	rotation: { type: Number, default: 0 },
});

const id = useId();
const iconByType = { army: armyIcon, road: roadIcon, tribe: tribeIcon, spy: tribeIcon };
const cardIconByType = { army: "suit-military", road: "suit-economic", tribe: "suit-political", spy: "suit-intelligence" };
// Two rings on every unit: a dark one hugging the shape, a light one outside it, so any colour reads on any background.
const rings = [{ r: 2, fill: "#fff" }, { r: 1, fill: "#1a1a1a" }];
const offsets = (r) => [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]];
const strokes = [{ stroke: "#fff", width: 4 }, { stroke: "#1a1a1a", width: 2.4 }, { stroke: "none", width: 0 }];
const pale = computed(() => {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(props.colour.slice(i, i + 2), 16));
	return 0.3 * r + 0.59 * g + 0.11 * b > 140;
});
const detail = computed(() => (pale.value ? "#1a1a1a88" : "#ffffff88"));
const artRotation = computed(() => (props.type === "road" ? props.rotation + 90 : 0)); // the stone-path icon is drawn vertically
</script>

<template>
	<svg :width="size" :height="size" viewBox="0 0 20 20" overflow="visible" aria-hidden="true" focusable="false">
		<template v-if="unitArt === 'physical'">
			<defs>
				<g :id="id" :fill="colour">
					<path v-if="type === 'road'" d="M5 5h10a3.5 5 0 0 1 0 10H5a3.5 5 0 0 1 0-10z" />
					<template v-else-if="type === 'army'"><path d="M4 6v9a6 3 0 0 0 12 0V6z" /><ellipse cx="10" cy="6" rx="6" ry="3" /></template>
					<path v-else d="M10 2 18 6v9l-8 4-8-4V6z" />
				</g>
			</defs>
			<g :transform="type === 'road' ? `rotate(${rotation} 10 10)` : null">
				<use v-for="s in strokes" :key="s.stroke" :href="`#${id}`" :stroke="s.stroke" :stroke-width="s.width" stroke-linejoin="round" />
				<ellipse v-if="type === 'road'" cx="15" cy="10" rx="3.5" ry="5" fill="#ffffff40" :stroke="detail" stroke-width=".8" />
				<ellipse v-else-if="type === 'army'" cx="10" cy="6" rx="3" ry="1.3" fill="#ffffff66" />
				<path v-else d="M2 6l8 4 8-4M10 10v9" fill="none" :stroke="detail" stroke-width=".8" />
			</g>
		</template>
		<template v-else-if="unitArt === 'cards'">
			<circle cx="10" cy="10" r="10" fill="#fff" />
			<circle cx="10" cy="10" r="9" fill="#1a1a1a" />
			<circle cx="10" cy="10" r="8" :fill="colour" />
			<circle cx="10" cy="10" r="5.6" fill="#1a1a1a" />
			<circle cx="10" cy="10" r="5" fill="#f4f1ea" />
			<image :href="icons[cardIconByType[type]]" x="5" y="5" width="10" height="10" />
		</template>
		<template v-else>
			<defs>
				<mask :id="id" maskUnits="userSpaceOnUse" x="-3" y="-3" width="26" height="26" style="mask-type: luminance">
					<image :href="iconByType[type]" width="20" height="20" />
				</mask>
			</defs>
			<g :transform="`rotate(${artRotation} 10 10)`">
				<template v-for="ring in rings" :key="ring.r">
					<rect v-for="([dx, dy], i) in offsets(ring.r)" :key="i" width="20" height="20" :fill="ring.fill" :transform="`translate(${dx} ${dy})`" :mask="`url(#${id})`" />
				</template>
				<rect width="20" height="20" :fill="colour" :mask="`url(#${id})`" />
			</g>
		</template>
		<g v-if="count > 1">
			<circle cx="15.5" cy="4.5" r="4" fill="#252219" stroke="#fff" stroke-width=".75" />
			<text x="15.5" y="4.5" text-anchor="middle" dominant-baseline="central" :font-size="count > 9 ? 4.5 : 6" font-weight="bold" fill="#fff">{{ count }}</text>
		</g>
	</svg>
</template>
