<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// A bubble at the spot that was clicked: one chip per follow-up choice (seat dot and name, a verb, an amount). The question is the page's instruction.
const props = defineProps({ chips: Array, question: String, at: Object, below: Boolean, disabled: Boolean });
const emit = defineEmits(["choose", "close"]);
const box = ref(null);
const above = computed(() => props.at.y > (props.below ? window.innerHeight * 0.6 : 130));
// The bubble is up to 380px wide and centred on the click; keep it fully inside the viewport.
const margin = computed(() => Math.min(202, window.innerWidth / 2));
const style = computed(() => ({ left: Math.max(margin.value, Math.min(window.innerWidth - margin.value, props.at.x)) + "px", top: props.at.y + "px", maxHeight: (above.value ? props.at.y : window.innerHeight - props.at.y) - 24 + "px" }));
let opener = null;
onMounted(() => {
	const active = document.activeElement;
	opener = active && active !== document.body ? active : null;
	nextTick(() => box.value?.querySelector("button")?.focus());
});
onBeforeUnmount(() => {
	if (opener?.isConnected) opener.focus?.();
});
</script>

<template>
	<div ref="box" class="chooser" :class="{ below: !above }" role="group" :style="style" :aria-label="question" @keydown.esc.stop="emit('close')">
		<button v-for="(chip, i) in chips" :key="i" type="button" class="chooserChip" :disabled="disabled" :title="chip.label" :aria-label="chip.label" @click="emit('choose', chip.option)">
			<span v-if="chip.seat != null" class="seatMarker" :style="{ background: seatColours[chip.seat] }"></span>{{ chip.text }}
		</button>
		<button type="button" class="chooserChip cancel" @click="emit('close')">{{ t("Cancel") }}</button>
	</div>
</template>

<style scoped>
.chooser { position: fixed; z-index: 40; transform: translate(-50%, calc(-100% - 14px)); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; max-width: 380px; box-sizing: border-box; overflow: auto; padding: 10px; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; }
.chooser.below { transform: translate(-50%, 14px); }
.chooserChip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; background: #fff; color: #222; border: 2px solid #222; border-radius: 999px; font: bold 14px Arial, sans-serif; filter: drop-shadow(0 3px 3px #0005); }
.chooserChip:hover:not(:disabled), .chooserChip:focus-visible { background: #fff2a8; border-color: #b07800; }
.chooserChip.cancel { border-color: #888; font-weight: normal; }
</style>
