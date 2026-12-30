<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { rollText } from "../labels.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
const props = defineProps({ rolls: Array, notes: Array });
const open = ref(false);
const root = ref(null);
const toggle = ref(null);
const count = computed(() => (props.rolls?.length ?? 0) + (props.notes?.length ?? 0));
// New dice show themselves beside the button that rolled them; a page load does not reopen old ones.
watch(() => JSON.stringify(props.rolls ?? []), (rolls) => { open.value = rolls !== "[]"; });
function close() {
	open.value = false;
	toggle.value?.focus();
}
const outside = (event) => { if (!root.value?.contains(event.target)) open.value = false; };
onMounted(() => document.addEventListener("pointerdown", outside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", outside));
</script>

<template>
	<span v-if="count" ref="root" class="resultControl" @keydown.esc.stop.prevent="close()">
		<button ref="toggle" type="button" class="actionsLineButton" :aria-expanded="open" aria-controls="latestResults" @click="open = !open">{{ t("Results") }} · {{ count }}</button>
		<section v-if="open" id="latestResults" class="rollResult" :aria-label="t('Latest result')">
			<div class="resultHeading"><strong>{{ t("Latest results") }}</strong><button type="button" @click="close()">{{ t("Close") }}</button></div>
			<p v-for="(note, index) in notes" :key="'n' + index" class="note">{{ note }}</p>
			<p v-for="(roll, index) in rolls" :key="index" class="roll" :class="roll.result.toLowerCase()">
				<Dice :dice="roll.dice" />
				<span class="text">{{ rollText(roll, false, rolls[index - 1]) }}</span>
			</p>
		</section>
	</span>
</template>

<style scoped>
.resultControl { position: relative; }
.resultControl > button { margin: 0; }
.rollResult { position: absolute; z-index: 40; top: calc(100% + 8px); right: 0; width: 440px; max-height: calc(100vh - 90px); overflow: auto; box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid #718a9d; border-radius: 6px; background: #f5f8fa; color: #233844; box-shadow: 0 4px 16px #0005; white-space: normal; font-size: 13px; }
.resultHeading { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.resultHeading button { font: inherit; }
.rollResult p { margin: 0; }
.roll { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 8px; background: #fff; border: 1px solid #c9d6e2; }
.text { margin-left: 2px; font-weight: bold; }
.success .text { color: #2a6a2a; }
.failure .text { color: #8a6d00; }
.catastrophe .text { color: #a02020; }
.note { font-weight: bold; }
</style>
