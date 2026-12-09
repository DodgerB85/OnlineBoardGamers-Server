<script setup>
import { computed, ref, watch } from "vue";
import shareIcon from "../../../assets/icons/company-share.webp?url";
import { londonCard, luxuryCard, promiseCard, shipyardCard, workshopCard } from "../cardArt.js";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// Binding transfers: pick a recipient, then click what to give. Every option in `transfers` stays reachable.
const props = defineProps({ transfers: Array, label: Function, playerName: Function, disabled: Boolean });
const emit = defineEmits(["give"]);

const open = ref(false);
const to = ref(null);
const amount = ref(1);

const parts = (option) => Object.entries(option)[0];
const recipients = computed(() => [...new Set(props.transfers.map((o) => parts(o)[1].to).filter((s) => s != null))].sort());
const mine = computed(() => props.transfers.filter((o) => parts(o)[1].to === to.value));
const ofKind = (k) => mine.value.filter((o) => parts(o)[0] === k);
const cashes = computed(() => ofKind("giveCash").map((o) => parts(o)[1].amount));
const calls = computed(() => props.transfers.filter((o) => parts(o)[0] === "callPromise"));

watch(recipients, (list) => {
	if (!list.includes(to.value)) to.value = list[0] ?? null;
}, { immediate: true });

// The engine lists only £1 and all-in but accepts any amount in between, so build the option from the listed one.
const cashOption = computed(() => {
	const template = ofKind("giveCash")[0];
	const n = Number(amount.value);
	return template && Number.isInteger(n) && n >= 1 && n <= Math.max(...cashes.value) ? { giveCash: { ...parts(template)[1], amount: n } } : null;
});

function art(option) {
	const [key, v] = parts(option);
	if (key === "giveBlackmail") return londonCard(v.card);
	if (key === "giveShare") return shareIcon;
	if (key === "givePromise" || key === "callPromise") return promiseCard(v.guarantor, v.kind);
	const [[kind, n]] = Object.entries(v.item);
	return kind === "shipyard" ? shipyardCard(n) : kind === "workshop" ? workshopCard() : kind === "luxury" ? luxuryCard() : londonCard(n);
}
const cards = computed(() => mine.value.filter((o) => parts(o)[0] !== "giveCash"));
function give(option) {
	emit("give", option);
	open.value = false;
}
</script>

<template>
	<span class="transferPanel">
		<button type="button" class="actionsLineButton" :aria-expanded="open" @click="open = !open">{{ t("Give…") }}</button>
		<div v-if="open" class="transferPop" role="group" :aria-label="t('Binding transfers')" @keydown.esc="open = false">
			<div class="transferRow">
				<button v-for="seat in recipients" :key="seat" type="button" class="transferChip" :class="{ on: seat === to }"
					:aria-pressed="seat === to" :style="{ background: seatColours[seat] }" @click="to = seat">{{ playerName(seat) }}</button>
			</div>
			<form v-if="cashes.length" class="transferRow" @submit.prevent="cashOption && give(cashOption)">
				<label>£ <input v-model.number="amount" type="number" :min="1" :max="Math.max(...cashes)" step="1" :aria-label="t('Amount')" /></label>
				<button type="submit" class="actionsLineButton" :disabled="disabled || !cashOption" :title="cashOption ? label(cashOption) : ''">{{ t("Give") }}</button>
			</form>
			<div v-if="cards.length" class="transferRow">
				<button v-for="(option, index) in cards" :key="index" type="button" class="transferCard" :disabled="disabled"
					:title="label(option)" :aria-label="label(option)" @click="give(option)"><img :src="art(option)" alt="" /></button>
			</div>
			<div v-if="calls.length" class="transferRow">
				<button v-for="(option, index) in calls" :key="index" type="button" class="transferCard" :disabled="disabled"
					:title="label(option)" :aria-label="label(option)" @click="give(option)"><img :src="art(option)" alt="" /></button>
			</div>
		</div>
	</span>
</template>

<style scoped>
.transferPanel { position: relative; display: inline-block; }
.transferPop { position: absolute; top: 100%; right: 0; margin-top: 4px; z-index: 20; min-width: 14rem; width: 34rem; max-width: 90vw; padding: .5rem; display: grid; gap: .5rem; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; }
.transferRow { display: flex; flex-wrap: wrap; gap: .3rem; align-items: center; }
.transferChip { padding: .2rem .6rem; border: 2px solid transparent; border-radius: 999px; color: #222; cursor: pointer; }
.transferChip.on { border-color: #222; font-weight: bold; }
.transferCard { padding: 0; border: 1px solid #888; border-radius: 4px; background: none; cursor: pointer; }
.transferCard:hover:not(:disabled), .transferCard:focus-visible { outline: 2px solid #222; }
.transferCard img { display: block; height: 4rem; min-width: 2rem; }
.transferRow input { width: 4rem; }
</style>
