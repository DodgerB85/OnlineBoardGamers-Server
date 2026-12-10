<script setup>
import { computed, ref, watch } from "vue";
import AmountPicker from "./AmountPicker.vue";
import { t } from "../protocol.js";

// Firm Strategy: one sea (toggle), one amount of cash for the trade, or Hobnob (stay home, no cash) as its own button.
const props = defineProps({ options: Array, label: Function, zoneName: Function, disabled: Boolean });
const emit = defineEmits(["choose"]);
const trades = computed(() => props.options.filter((o) => o.strategy.zone != null).map((o) => o.strategy));
const hobnob = computed(() => props.options.find((o) => o.strategy.zone == null));
const zones = computed(() => [...new Set(trades.value.map((s) => s.zone))]);
const zone = ref(zones.value[0]);
watch(zones, (list) => { if (!list.includes(zone.value)) zone.value = list[0]; });
const cashes = computed(() => trades.value.filter((s) => s.zone === zone.value).map((s) => s.cash).sort((a, b) => a - b));
</script>

<template>
	<span class="voteControl">
		<template v-if="zones.length">
			<span v-if="zones.length > 1" class="dirToggle" role="group" :aria-label="t('Sea')">
				<button v-for="z in zones" :key="z" type="button" class="actionsLineButton" :class="{ on: z === zone }" :aria-pressed="z === zone"
					:disabled="disabled" @click="zone = z">{{ zoneName(z) }}</button>
			</span>
			<AmountPicker :amounts="cashes" :disabled="disabled" :label="(n) => label({ strategy: { zone, cash: n } })"
				@choose="emit('choose', { strategy: { zone, cash: $event } })" />
		</template>
		<button v-if="hobnob" type="button" class="actionsLineButton" :disabled="disabled" @click="emit('choose', hobnob)">{{ label(hobnob) }}</button>
	</span>
</template>
