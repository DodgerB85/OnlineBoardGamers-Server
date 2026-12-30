<script setup>
import { computed } from "vue";
import { failedStepText, firmStep } from "../labels.js";
import { t } from "../protocol.js";

// Everyone plans firm investments at once: what became of my last plan, and my sealed one.
const props = defineProps({ planning: Object, draft: Array, seat: Number, failed: Array, view: Object, playerName: Function, disabled: Boolean });
defineEmits(["redo"]);
const steps = computed(() => (props.planning?.plan ?? props.draft ?? []).filter((action) => action !== "done" && action.seat == null).map((action) => firmStep(action, props.seat, props.playerName, props.view, props.seat)).join(" → ") || t("no firm action"));
</script>

<template>
	<section class="firmPlans" :aria-label="t('Firm investments')">
		<ul v-if="failed.length" class="failed" role="status">
			<li v-for="(step, index) in failed" :key="index">{{ failedStepText(step, playerName, view, step.seat) }}</li>
		</ul>
		<p v-if="planning?.plan" role="status">
			<b>{{ t("Your turn is done.") }}</b> {{ t("Your plan:") }} {{ steps }}
			<button type="button" class="actionsLineButton" :disabled="disabled" @click="$emit('redo')">{{ t("Change plan") }}</button>
		</p>
		<p v-else-if="draft?.length"><b>{{ t("Your plan so far:") }}</b> {{ steps }}</p>
	</section>
</template>

<style scoped>
.firmPlans { flex: 1 1 100%; display: grid; gap: 6px; font-size: 14px; text-align: center; }
.firmPlans p, .failed { margin: 0; }
.failed { list-style: none; padding: 6px 10px; border: 1px solid #d9b26a; border-radius: 6px; background: #fff6e0; }
</style>
