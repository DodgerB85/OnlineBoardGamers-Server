<script setup>
import { rollText } from "../labels.js";
import { t } from "../protocol.js";

// What the latest action did: outcome notes (law passed or failed, loot) and its dice checks (1s and 2s succeed; the lowest die decides).
defineProps({ rolls: Array, notes: Array });
const faces = (n) => String.fromCodePoint(0x267f + n);
</script>

<template>
	<section v-if="rolls?.length || notes?.length" class="rollResult" :aria-label="t('Latest result')">
		<p v-for="(note, index) in notes" :key="'n' + index" class="note">{{ note }}</p>
		<p v-for="(roll, index) in rolls" :key="index" :class="roll.result.toLowerCase()">
			<span class="dice" aria-hidden="true"><span v-for="(d, i) in roll.dice" :key="i" :class="{ win: d <= 2 }">{{ faces(d) }}</span></span>
			{{ rollText(roll) }}
		</p>
	</section>
</template>

<style scoped>
.rollResult { margin: 0.25rem 0; font-size: 0.9rem; }
.rollResult p { margin: 0; }
.dice { font-size: 1.6rem; vertical-align: middle; margin-right: 0.4rem; }
.dice .win { color: #2a7a2a; }
.note { font-weight: bold; }
.failure { color: #8a6d00; }
.catastrophe { color: #a02020; }
</style>
