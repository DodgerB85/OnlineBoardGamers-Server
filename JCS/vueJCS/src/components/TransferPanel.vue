<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import coinIcon from "../../../assets/icons/coin.webp?url";
import shareIcon from "../../../assets/icons/company-share.webp?url";
import { familyPiece, londonCard, luxuryCard, promiseCard, shipyardCard, workshopCard } from "../cardArt.js";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// Binding transfers: pick a recipient, then click what to give. Every option in `transfers` stays reachable.
// 2 players: the Crown's chip offers the favors on its family board, each marked with the promise cubes it moves.
const props = defineProps({ transfers: Array, label: Function, playerName: Function, disabled: Boolean, requestDisabled: Boolean, crown: Number, requestOptions: { type: Array, default: () => [] } });
const emit = defineEmits(["give", "ask"]);

const open = ref(false);
const root = ref(null);
const toggle = ref(null);
const pop = ref(null);
const to = ref(null);
const asking = ref(false);
let restoreFocus = true;
const unavailable = computed(() => props.disabled || (asking.value && props.requestDisabled));
function close(restore = true) {
	if (!open.value) return;
	restoreFocus = restore;
	open.value = false;
}
const onOutside = (event) => {
	if (open.value && !root.value?.contains(event.target)) close(false);
};
onMounted(() => document.addEventListener("pointerdown", onOutside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", onOutside));
watch(open, async (isOpen, wasOpen) => {
	if (isOpen) {
		await nextTick();
		pop.value?.querySelector("button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]")?.focus();
	} else if (wasOpen) {
		if (restoreFocus) {
			await nextTick();
			toggle.value?.focus();
		}
		restoreFocus = true;
	}
});
const options = computed(() => asking.value ? props.requestOptions : props.transfers);
const amounts = ref({ giveCash: 1, giveCubes: 1 });

const parts = (option) => Object.entries(option)[0];
// A favor names the player who makes it; it is always made with the Crown.
const recipient = (option) => (parts(option)[0] === "crownTrade" ? props.crown : parts(option)[1][asking.value ? "from" : "to"]);
const recipients = computed(() => [...new Set(options.value.map(recipient).filter((s) => s != null))].sort());
const mine = computed(() => options.value.filter((o) => recipient(o) === to.value));
const ofKind = (k) => mine.value.filter((o) => parts(o)[0] === k);
const calls = computed(() => options.value.filter((o) => parts(o)[0] === "callPromise"));
const buttonGift = computed(() => ofKind("giveButton")[0]);

watch(recipients, (list) => {
	if (!list.includes(to.value)) to.value = list[0] ?? null;
}, { immediate: true });

// The engine lists only 1 and all-in but accepts any amount in between, so build each option from a listed one.
const amountKinds = computed(() => ["giveCash", "giveCubes"].filter((k) => ofKind(k).length));
const maxAmount = (kind) => Math.max(...ofKind(kind).map((o) => parts(o)[1].amount));
const amountOptions = computed(() => Object.fromEntries(amountKinds.value.map((kind) => {
	const n = Number(amounts.value[kind]);
	const valid = Number.isInteger(n) && n >= 1 && n <= maxAmount(kind);
	return [kind, valid ? { [kind]: { ...parts(ofKind(kind)[0])[1], amount: n } } : null];
})));

// Mini cards (promises, enterprises) are landscape and wide; London cards are tall and narrower; a share or coin is an icon.
function entArt(item) {
	const [[kind, n]] = Object.entries(item);
	return kind === "shipyard" ? { src: shipyardCard(n), size: "wide" } : kind === "workshop" ? { src: workshopCard(), size: "wide" }
		: kind === "luxury" ? { src: luxuryCard(), size: "wide" } : { src: londonCard(n), size: "tall" };
}
function art(option) {
	const [key, v] = parts(option);
	if (key === "giveBlackmail") return { src: londonCard(v.card), size: "tall" };
	if (key === "giveFirmShare") return { src: familyPiece(v.manager, 0), size: "share", caption: `${props.playerName(v.manager)} · ${t("Firm share")}` };
	if (["giveShare", "giveImmatureShare"].includes(key)) return { src: shareIcon, size: "share", caption: t("Company share"), note: key === "giveImmatureShare" ? t("New this turn") : null };
	if (key === "givePromise" || key === "callPromise") return { src: promiseCard(v.guarantor, v.kind), size: "wide" };
	if (key !== "crownTrade") return entArt(v.item);
	if (v.trade === "cash" || v.trade === "pound") return { src: coinIcon, size: "icon" };
	if (["giveShare", "takeShare", "giveImmatureShare", "takeImmatureShare"].includes(v.trade)) return { src: shareIcon, size: "share", caption: t("Company share"), note: v.trade.includes("Immature") ? t("New this turn") : null };
	const [[kind, x]] = Object.entries(v.trade);
	return kind === "removePromise" ? { src: promiseCard(x.guarantor, x.kind), size: "wide" } : entArt(x);
}
const cards = computed(() => mine.value.filter((o) => !["giveCash", "giveCubes", "giveButton"].includes(parts(o)[0])));
const takes = (o) => o.crownTrade?.trade.take != null || ["takeShare", "takeImmatureShare"].includes(o.crownTrade?.trade);
const groups = computed(() => [[asking.value ? t("Ask for") : t("Give"), cards.value.filter((o) => !takes(o))], [t("Take"), cards.value.filter(takes)], [t("Call in"), calls.value]]);
const signed = (n) => (n > 0 ? `+${n}` : String(n));
function give(option) {
	emit(asking.value ? "ask" : "give", option);
	close();
}
</script>

<template>
	<span ref="root" class="transferPanel" @keydown.esc.stop.prevent="close()">
		<button ref="toggle" type="button" class="actionsLineButton" :aria-expanded="open" aria-controls="transferPop" @click="open ? close() : (open = true)">{{ open ? t("Close") : t("Give / ask…") }}</button>
		<div v-if="open" id="transferPop" ref="pop" class="transferPop" role="group" :aria-label="t('Binding transfers')">
			<div class="transferMode" role="group" :aria-label="t('Negotiation')">
				<button type="button" class="actionsLineButton" :aria-pressed="!asking" @click="asking = false">{{ t("Give") }}</button>
				<button type="button" class="actionsLineButton" :aria-pressed="asking" @click="asking = true">{{ t("Ask for") }}</button>
				<span>{{ asking ? t("They choose whether to give. Play continues while you wait.") : t("Choose a player, then what to give.") }}</span>
			</div>
			<div class="transferTop">
				<div class="transferRow">
					<button v-for="seat in recipients" :key="seat" type="button" class="transferChip" :class="{ on: seat === to }"
						:aria-pressed="seat === to" :style="{ background: seatColours[seat] }" @click="to = seat">{{ playerName(seat) }}</button>
				</div>
				<form v-for="kind in amountKinds" :key="kind" class="transferRow" @submit.prevent="amountOptions[kind] && give(amountOptions[kind])">
					<label>
						<span v-if="kind === 'giveCubes'" class="cube"></span><template v-else>£</template>
						<input v-model.number="amounts[kind]" type="number" :min="1" :max="maxAmount(kind)" step="1" :aria-label="kind === 'giveCubes' ? t('Promise cubes') : t('Amount')" />
					</label>
					<button type="submit" class="actionsLineButton" :disabled="unavailable || !amountOptions[kind]" :title="amountOptions[kind] ? label(amountOptions[kind]) : ''">{{ asking ? t("Ask") : t("Give") }}</button>
				</form>
				<button v-if="buttonGift" type="button" class="actionsLineButton" :disabled="unavailable" :title="label(buttonGift)" @click="give(buttonGift)">{{ asking ? t("Ask for the Player Button") : t("Give the Player Button") }}</button>
			</div>
			<p v-if="!recipients.length" class="transferEmpty">{{ t("Nothing is available right now.") }}</p>
			<div class="transferScroll">
				<div v-for="[heading, list] in groups" :key="heading" v-show="list.length" class="transferGroup">
					<h3>{{ heading }}</h3>
					<div class="transferRow">
						<button v-for="(option, index) in list" :key="index" type="button" class="transferCard" :class="art(option).size" :disabled="unavailable"
							:title="label(option)" :aria-label="label(option)" @click="give(option)"><img :src="art(option).src" alt="" />
							<span v-if="art(option).caption" class="transferCaption">{{ art(option).caption }}</span>
							<span v-if="art(option).note" class="transferNote">{{ art(option).note }}</span>
							<span v-if="option.crownTrade" class="cubeBadge">{{ signed(option.crownTrade.cubes) }}<span class="cube"></span></span></button>
					</div>
				</div>
			</div>
		</div>
	</span>
</template>

<style scoped>
.transferPanel { position: relative; display: inline-block; }
.transferPop { position: absolute; top: 100%; right: 0; margin-top: 4px; z-index: 20; width: 38rem; max-width: calc(100vw - 16px); padding: 10px; display: grid; gap: 10px; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; }
.transferMode { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; border-bottom: 1px solid #c5d4e0; padding-bottom: 8px; }
.transferMode [aria-pressed="true"] { background: #dce8f1; border-color: #52718a; font-weight: bold; }
.transferMode span, .transferEmpty { color: #4a5a66; font-size: 12px; margin: 0; }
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
.transferCard { position: relative; padding: 0; border: 1px solid #888; border-radius: 4px; background: none; cursor: pointer; line-height: 0; }
.transferCard:hover:not(:disabled), .transferCard:focus-visible { outline: 2px solid #222; }
.transferCard img { width: 100%; height: auto; display: block; border-radius: 3px; }
.transferCard.wide { width: 128px; }
.transferCard.tall { width: 90px; }
.transferCard.icon { width: 48px; padding: 6px; }
.transferCard.share { width: 110px; min-height: 100px; padding: 8px; align-self: stretch; background: #f5f8fa; }
.transferCard.share img { width: auto; height: 38px; margin: 0 auto 6px; }
.transferCaption { display: block; font-size: 12px; line-height: 1.3; color: #334d62; }
.transferNote { display: block; margin-top: 4px; font-size: 11px; line-height: 1.2; color: #75530d; }
/* The promise cubes a favor gains (+) or pays (-); the cube matches the player area's. */
.cubeBadge { position: absolute; right: 2px; bottom: 2px; display: flex; gap: 2px; align-items: center; padding: 1px 4px; border-radius: 3px; background: #fffe; color: #a3191f; font-weight: bold; font-size: 12px; line-height: 1.2; }
.cube { display: inline-block; width: 0.72em; height: 0.72em; background: #a3191f; border: 1px solid #000; }
</style>
