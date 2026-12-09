<script setup>
import { computed, ref, watch } from "vue";
import AmountPicker from "./AmountPicker.vue";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// Parliament vote: For/Against toggle, one amount picker, one confirm; coalition offers for the chosen amount follow as buttons.
const props = defineProps({ options: Array, label: Function, short: Function, disabled: Boolean });
const emit = defineEmits(["choose"]);
const casts = computed(() => props.options.filter((o) => "cast" in o).map((o) => o.cast));
const dirs = computed(() => ["for", "against"].filter((d) => casts.value.some((c) => c.dir === d)));
const dir = ref(dirs.value[0]);
watch(dirs, (list) => { if (!list.includes(dir.value)) dir.value = list[0]; });
const cashes = computed(() => casts.value.filter((c) => c.dir === dir.value).map((c) => c.cash).sort((a, b) => a - b));
const cash = ref(null);
const backing = computed(() => dir.value === "against" ? props.options.filter((o) => "coalition" in o && o.coalition.cash === cash.value) : []);
</script>

<template>
	<span v-if="dirs.length" class="voteControl">
		<span v-if="dirs.length > 1" class="dirToggle" role="group" :aria-label="t('Vote')">
			<button v-for="d in dirs" :key="d" type="button" class="actionsLineButton" :class="{ on: d === dir }" :aria-pressed="d === dir"
				:disabled="disabled" @click="dir = d">{{ d === "for" ? t("For") : t("Against") }}</button>
		</span>
		<AmountPicker :amounts="cashes" :disabled="disabled" :label="(n) => label({ cast: { dir, cash: n } })"
			@select="cash = $event" @choose="emit('choose', { cast: { dir, cash: $event } })" />
		<button v-for="(option, i) in backing" :key="i" type="button" class="actionsLineButton" :disabled="disabled" :title="label(option)" :aria-label="label(option)" @click="emit('choose', option)">
			<span class="seatMarker" :style="{ background: seatColours[option.coalition.to] }"></span> {{ short(option).text }}</button>
	</span>
</template>
