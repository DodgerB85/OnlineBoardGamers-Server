<script setup>
import { londonCard } from "../cardArt.js";
import { londonCardName, londonCardText } from "../labels.js";
import { t } from "../protocol.js";

// Blackmail cards other players let the viewer peek at.
defineProps({ entries: Array, playerName: Function, disabled: Boolean });
defineEmits(["dismiss"]);
</script>

<template>
	<div class="shownCards" :aria-label="t('Cards shown to you')" aria-live="polite">
		<article v-for="entry in entries" :key="entry.id" class="shownCardNotice">
			<div class="shownCard">
				<img :src="londonCard(entry.card)" :alt="londonCardName(entry.card)" />
				<div class="shownCardText">
					<b>{{ playerName(entry.by) }} {{ t("showed you") }} {{ londonCardName(entry.card) }} ({{ t("turn") }} {{ entry.turn }})</b>
					<span>{{ londonCardText(entry.card) }}</span>
					<small>{{ t("Only you can see this.") }}</small>
				</div>
			</div>
			<div class="shownCardButtons">
				<button type="button" class="actionsLineButton" :disabled="disabled" @click="$emit('dismiss', entry.id)">{{ t("Dismiss") }}</button>
			</div>
		</article>
	</div>
</template>

<style scoped>
.shownCards { flex: 1 1 100%; order: 1; display: grid; gap: 8px; margin: 8px 0; }
.shownCardNotice { display: flex; align-items: center; justify-content: space-between; gap: 8px 20px; padding: 10px 12px; border: 1px solid #c5d4e0; border-left: 4px solid #52718a; border-radius: 6px; background: #edf4f9; }
.shownCardText { display: grid; gap: 3px; }
.shownCard { flex: 1; display: flex; align-items: center; gap: 12px; text-align: left; font-size: 13px; }
.shownCard img { width: 72px; height: auto; border-radius: 4px; }
.shownCardText b { color: #334d62; font-size: 14px; }
small { color: #4a5a66; }
</style>
