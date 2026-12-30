<script setup>
import { ref } from "vue";
import { token } from "../cardArt.js";
import { policyName, targetName } from "../labels.js";
import { t } from "../protocol.js";

// The Prime Minister's policy dial (punchboard art, 14 spaces). Space 2 is printed at the top; the arm points at `position`.
// Legal stops (keys "dial:<space>") are the spaces to click when the Prime Minister turns the arm.
const props = defineProps({ position: Number, targets: { type: Map, default: () => new Map() }, disabled: Boolean });
const emit = defineEmits(["pick"]);
const C = 745, SPACES = 14;
const angle = (space) => ((space - 2) * 360) / SPACES;
const at = (deg, r) => `${(C + r * Math.sin((deg * Math.PI) / 180)).toFixed(1)},${(C - r * Math.cos((deg * Math.PI) / 180)).toFixed(1)}`;
const wedge = (space) => {
	const [a, b] = [angle(space) - 180 / SPACES, angle(space) + 180 / SPACES];
	return `M${at(a, 690)} A690 690 0 0 1 ${at(b, 690)} L${at(b, 330)} A330 330 0 0 0 ${at(a, 330)} Z`;
};
const legal = (space, interactive = true) => interactive && !props.disabled && props.targets.has("dial:" + space);
const pick = (space, interactive = true) => legal(space, interactive) && emit("pick", "dial:" + space);
const stops = () => [...props.targets.keys()].filter((key) => key.startsWith("dial:")).map((key) => Number(key.slice(5)));
const choosing = () => stops().length > 0;
const stopLabel = (stop) => {
	const options = props.targets.get("dial:" + stop) ?? [];
	const cost = options[0]?.option.buyFavor?.cubes;
	if (cost) return `${policyName(stop)} · ${cost === 1 ? t("1 cube") : t("%s cubes").replace("%s", cost)}`;
	const dirs = [...new Set(options.map(({ option }) => option?.policy))];
	if (dirs.length === 1 && dirs[0] != null) {
		const direction = dirs[0] ? t("Counter-clockwise") : t("Clockwise");
		return `${direction}: ${policyName(stop)}`;
	}
	return policyName(stop);
};
const big = ref(false); // hover/focus shows a large copy, like the player-board card magnifier
</script>

<template>
	<div class="dialBlock">
		<span class="dialWrap" @mouseenter="big = true" @mouseleave="big = false" @focusin="big = true" @focusout="big = false">
			<svg v-for="size in (big ? ['small', 'peek'] : ['small'])" :key="size" class="dial" :class="[size, { choosing: choosing() }]" viewBox="0 0 1490 1490" :role="size === 'small' ? 'group' : undefined" :aria-hidden="size === 'peek' ? 'true' : undefined" :aria-label="size === 'small' ? t('Prime Minister dial') : undefined">
				<image :href="token('dial')" width="1490" height="1490" />
				<image :href="token('dial-arm')" :x="C - 125" :y="C - 565" width="250" height="676" :transform="`rotate(${angle(position)} ${C} ${C})`" />
				<path v-for="space in SPACES" :key="space" :d="wedge(space - 1)" class="stop" :class="{ legalTarget: legal(space - 1, size === 'small') }"
					:role="legal(space - 1, size === 'small') ? 'button' : undefined" :tabindex="legal(space - 1, size === 'small') ? 0 : undefined"
					:aria-label="legal(space - 1, size === 'small') ? targetName(policyName(space - 1), targets.get('dial:' + (space - 1)).map((c) => c.label)) : policyName(space - 1)"
					@click="pick(space - 1, size === 'small')" @keydown.enter.space.prevent="pick(space - 1, size === 'small')"><title>{{ policyName(space - 1) }}</title></path>
			</svg>
		</span>
		<div class="dialText">
			<div><span class="dialLabel">{{ t("Dial now") }}</span> <strong>{{ policyName(position) }}</strong></div>
			<template v-if="choosing()">
				<span class="dialLabel">{{ t("Turn the arm to") }}</span>
				<button v-for="stop in stops()" :key="stop" type="button" class="actionsLineButton legalTarget" :disabled="disabled"
					:title="stopLabel(stop)" :aria-label="stopLabel(stop)" @click="pick(stop)">{{ stopLabel(stop) }}</button>
			</template>
		</div>
	</div>
</template>

<style scoped>
.dialBlock { display: flex; align-items: center; gap: 10px; }
.dialWrap { display: block; }
.dial.small { height: 96px; width: 96px; flex: none; } /* the wedges are clickable here; hover shows the big copy */
.dial.peek { position: fixed; right: 12px; top: 80px; z-index: 30; width: min(60dvh, 480px); height: min(60dvh, 480px); background: #edf5fc; border: 2px solid #252219; border-radius: 6px; box-shadow: 0 4px 16px #0008; pointer-events: none; }
.dial.peek .stop { pointer-events: none; }
.dialText { display: grid; gap: 4px; justify-items: start; max-width: 230px; text-align: left; }
.dialLabel { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #4a5a66; }
.dialText .actionsLineButton { margin: 0; }
.dialText .legalTarget { cursor: pointer; outline: 2px solid #f2c200; box-shadow: 0 0 6px 2px #f2c200; }
.stop { fill: #fff; fill-opacity: 0; pointer-events: none; }
.stop.legalTarget { fill: #ffe14a; fill-opacity: .3; stroke: #e0a800; stroke-width: 22; stroke-linejoin: round; cursor: pointer; pointer-events: all; filter: drop-shadow(0 0 30px #ffd34a); }
.stop.legalTarget:hover, .stop.legalTarget:focus { fill-opacity: .55; stroke: #fff2a8; }
.stop.legalTarget:focus-visible { outline: 3px solid #16649a; outline-offset: 2px; }
</style>
