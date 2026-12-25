<script setup>
import { ref, watch } from "vue";
import { t } from "../protocol.js";

// A stepper + slider over the legal amounts (sorted, maybe with gaps); the button says what confirming does.
const props = defineProps({ amounts: Array, label: Function, disabled: Boolean });
const emit = defineEmits(["choose", "select"]);
const index = ref(0);
// Reset only when the legal amounts really change: polling rebuilds the array every few seconds.
watch(() => props.amounts.join(), () => { index.value = 0; });
watch([index, () => props.amounts.join()], () => emit("select", props.amounts[index.value]), { immediate: true });
const step = (by) => { index.value = Math.max(0, Math.min(props.amounts.length - 1, index.value + by)); };
</script>

<template>
	<span class="amountPicker">
		<template v-if="amounts.length > 1">
			<button type="button" class="actionsLineButton" :disabled="disabled || index === 0" :aria-label="t('Less')" @click="step(-1)">−</button>
			<input v-model.number="index" type="range" min="0" :max="amounts.length - 1" :aria-label="t('Amount')" />
			<button type="button" class="actionsLineButton" :disabled="disabled || index === amounts.length - 1" :aria-label="t('More')" @click="step(1)">+</button>
		</template>
		<button type="button" class="actionsLineButton amountConfirm" :disabled="disabled" @click="emit('choose', amounts[index])">{{ label(amounts[index]) }}</button>
	</span>
</template>
