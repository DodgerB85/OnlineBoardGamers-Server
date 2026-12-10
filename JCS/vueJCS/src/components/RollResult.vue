<script setup>
import { rollText } from "../labels.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
defineProps({ rolls: Array, notes: Array });
</script>

<template>
	<section v-if="rolls?.length || notes?.length" class="rollResult" :aria-label="t('Latest result')">
		<p v-for="(note, index) in notes" :key="'n' + index" class="note">{{ note }}</p>
		<p v-for="(roll, index) in rolls" :key="index" class="roll" :class="roll.result.toLowerCase()">
			<Dice :dice="roll.dice" />
			<span class="text">{{ rollText(roll, false, rolls[index - 1]) }}</span>
		</p>
	</section>
</template>

<style scoped>
/* Compact, inside the action strip: dice and one line per roll, left of the buttons. */
.rollResult { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; order: 1; max-width: 520px; padding-right: 12px; border-right: 1px solid #abc2d2; font-size: 13px; }
.rollResult p { margin: 0; }
.roll { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 8px; background: #fff; border: 1px solid #c9d6e2; }
.text { margin-left: 2px; font-weight: bold; }
.success .text { color: #2a6a2a; }
.failure .text { color: #8a6d00; }
.catastrophe .text { color: #a02020; }
.note { font-weight: bold; }
</style>
