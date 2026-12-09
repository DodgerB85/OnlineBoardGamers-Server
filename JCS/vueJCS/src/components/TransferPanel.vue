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

// Mini cards (promises, enterprises) are landscape and wide; London cards are tall and narrower; a share is an icon.
function art(option) {
	const [key, v] = parts(option);
	if (key === "giveBlackmail") return { src: londonCard(v.card), size: "tall" };
	if (key === "giveShare") return { src: shareIcon, size: "icon" };
	if (key === "givePromise" || key === "callPromise") return { src: promiseCard(v.guarantor, v.kind), size: "wide" };
	const [[kind, n]] = Object.entries(v.item);
	return kind === "shipyard" ? { src: shipyardCard(n), size: "wide" } : kind === "workshop" ? { src: workshopCard(), size: "wide" }
		: kind === "luxury" ? { src: luxuryCard(), size: "wide" } : { src: londonCard(n), size: "tall" };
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
			<div class="transferTop">
				<div class="transferRow">
					<button v-for="seat in recipients" :key="seat" type="button" class="transferChip" :class="{ on: seat === to }"
						:aria-pressed="seat === to" :style="{ background: seatColours[seat] }" @click="to = seat">{{ playerName(seat) }}</button>
				</div>
				<form v-if="cashes.length" class="transferRow" @submit.prevent="cashOption && give(cashOption)">
					<label>£ <input v-model.number="amount" type="number" :min="1" :max="Math.max(...cashes)" step="1" :aria-label="t('Amount')" /></label>
					<button type="submit" class="actionsLineButton" :disabled="disabled || !cashOption" :title="cashOption ? label(cashOption) : ''">{{ t("Give") }}</button>
				</form>
			</div>
			<div class="transferScroll">
				<div v-for="[heading, list] in [[t('Give'), cards], [t('Call in'), calls]]" :key="heading" v-show="list.length" class="transferGroup">
					<h3>{{ heading }}</h3>
					<div class="transferRow">
						<button v-for="(option, index) in list" :key="index" type="button" class="transferCard" :class="art(option).size" :disabled="disabled"
							:title="label(option)" :aria-label="label(option)" @click="give(option)"><img :src="art(option).src" alt="" /></button>
					</div>
				</div>
			</div>
		</div>
	</span>
</template>

<style scoped>
.transferPanel { position: relative; display: inline-block; }
.transferPop { position: absolute; top: 100%; right: 0; margin-top: 4px; z-index: 20; width: 38rem; max-width: calc(100vw - 16px); padding: 10px; display: grid; gap: 10px; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; }
.transferTop { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; }
.transferRow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.transferTop .transferRow:first-child { gap: 6px; }
.transferTop form { flex-wrap: nowrap; }
.transferPop .actionsLineButton { margin: 0; height: 32px; }
.transferChip { height: 32px; padding: 0 12px; border: 2px solid transparent; border-radius: 999px; color: #222; font: inherit; cursor: pointer; }
.transferChip.on { border-color: #222; font-weight: bold; }
.transferPop label { display: flex; align-items: center; gap: 4px; font-weight: bold; }
.transferPop input { width: 4.5rem; height: 32px; padding: 0 6px; font: inherit; border: 1px solid #888; border-radius: 4px; }
.transferScroll { display: grid; gap: 10px; max-height: min(50dvh, 420px); overflow-y: auto; padding: 2px; }
.transferGroup h3 { margin: 0 0 4px; font-size: 11px; font-weight: normal; text-transform: uppercase; letter-spacing: .04em; color: #4a5a66; border-bottom: 1px solid #c5d4e0; }
.transferCard { padding: 0; border: 1px solid #888; border-radius: 4px; background: none; cursor: pointer; line-height: 0; }
.transferCard:hover:not(:disabled), .transferCard:focus-visible { outline: 2px solid #222; }
.transferCard img { width: 100%; height: auto; display: block; border-radius: 3px; }
.transferCard.wide { width: 128px; }
.transferCard.tall { width: 90px; }
.transferCard.icon { width: 48px; padding: 6px; }
</style>
