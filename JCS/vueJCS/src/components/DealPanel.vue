<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { dealItems, dealRows, itemKey, pickedFrom } from "../deal.js";
import { itemText, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import { transferArt } from "../transferArt.js";
import DealSummary from "./DealSummary.vue";

// Two-sided deals: incoming offers, your pending offers, then the form. `act` posts one step and returns an error text or "".
const props = defineProps({
	deals: Array, me: Number, transfers: Array, requestOptions: Array, view: Object, departed: Array,
	playerName: Function, disabled: Boolean, act: Function,
});

const open = ref(false);
const partner = ref(-1);
const picked = ref({ give: {}, receive: {} });
const note = ref("");
const countering = ref(null);
const error = ref("");
const receipt = ref(null); // the deal you just accepted
const form = ref(null);

const fill = (message, ...values) => { let i = 0; return t(message).replace(/%s/g, () => values[i++]); };
const other = (deal) => (deal.from === props.me ? deal.to : deal.from);
const gives = (deal) => (deal.from === props.me ? deal.give : deal.take);
const receives = (deal) => (deal.from === props.me ? deal.take : deal.give);
const incoming = computed(() => props.deals.filter((deal) => !deal.outcome && deal.to === props.me));
const pending = computed(() => props.deals.filter((deal) => !deal.outcome && deal.from === props.me));
const notices = computed(() => [...(receipt.value ? [receipt.value] : []), ...props.deals.filter((deal) => deal.outcome)]);
const NOTICES = {
	accepted: "%s accepted your offer.",
	rejected: "%s rejected your offer.",
	cancelled: "%s cancelled the offer they made you.",
	failed: "Your offer to %s was removed: something in it was no longer available.",
	done: "You accepted the offer from %s.",
};
const settled = (deal) => ["accepted", "done"].includes(deal.outcome);

const partners = computed(() => [...new Set([...props.transfers, ...props.requestOptions].flatMap((item) => Object.values(item).flatMap(({ from, to }) => [from, to])))]
	.filter((seat) => seat != null && seat !== props.me && !props.departed.includes(seat)).sort());
const giveRows = computed(() => dealRows(props.transfers, props.me, partner.value, props.view));
const receiveRows = computed(() => [
	...dealRows(props.requestOptions, partner.value, props.me, props.view),
	// facedown cards the offer you are countering already puts forward
	...(countering.value?.give ?? []).filter((item) => item.giveBlackmail).map((item) => ({ key: itemKey(item), item, amount: false, max: 1 })),
]);
const give = computed(() => dealItems(giveRows.value, picked.value.give));
const receive = computed(() => dealItems(receiveRows.value, picked.value.receive));
const sides = computed(() => [
	["give", t("Your goods"), giveRows.value],
	["receive", fill("%s's goods", props.playerName(partner.value)), receiveRows.value],
]);
const canPropose = computed(() => partner.value >= 0 && give.value.length + receive.value.length > 0 && !props.disabled);

function reset(seat = partners.value.length === 1 ? partners.value[0] : -1) {
	partner.value = seat;
	picked.value = { give: {}, receive: {} };
	note.value = "";
	countering.value = null;
	error.value = "";
}
function set(side, row, n) {
	picked.value[side][row.key] = Math.min(row.max, Math.max(0, Math.floor(Number(n) || 0)));
}
const count = (side, row) => Math.min(row.max, picked.value[side][row.key] ?? 0);

async function counter(deal) {
	reset(deal.from);
	countering.value = deal;
	picked.value = { give: pickedFrom(deal.take), receive: pickedFrom(deal.give) };
	if (give.value.length < deal.take.length || receive.value.length < deal.give.length) error.value = t("Some of this offer is no longer available and was left out.");
	await nextTick();
	form.value?.querySelector("select")?.focus();
	form.value?.scrollIntoView({ block: "nearest" });
}
async function propose() {
	if (!canPropose.value) return;
	const failure = await props.act("propose", {
		to: partner.value, give: give.value, take: receive.value, note: note.value.trim(), ...(countering.value ? { dealID: countering.value.id } : {}),
	});
	if (failure) error.value = failure;
	else reset();
}
async function settle(operation, deal) {
	error.value = await props.act(operation, { dealID: deal.id });
	// an offer that was cancelled or rejected meanwhile leaves its own notice instead
	if (operation === "accept" && !error.value && !props.deals.some((d) => d.id === deal.id)) receipt.value = { ...deal, outcome: "done" };
}
const dismiss = (deal) => (deal === receipt.value ? (receipt.value = null) : settle("dismiss", deal));

watch(partners, () => { if (partner.value < 0) reset(); }, { immediate: true }); // one possible partner needs no choosing
watch(() => props.me, () => { reset(); receipt.value = null; }); // practice: another seat's turn to act
watch(incoming, (list) => {
	if (countering.value && !props.disabled && !list.some((deal) => deal.id === countering.value.id)) {
		countering.value = null;
		error.value = t("The offer you were countering is gone. You can still send this as a new offer.");
	}
});
</script>

<template>
	<div v-if="notices.length" class="dealNotices" role="status">
		<article v-for="deal in notices" :key="deal.id" class="dealNotice" :class="deal.outcome">
			<div class="dealNoticeText">
				<b>{{ fill(NOTICES[deal.outcome], playerName(other(deal))) }}</b>
				<DealSummary :give="gives(deal)" :receive="receives(deal)" :player-name="playerName" :past="settled(deal)" />
			</div>
			<button type="button" class="actionsLineButton" :disabled="disabled" @click="dismiss(deal)">{{ t("OK") }}</button>
		</article>
	</div>
	<div class="gameUtilities">
		<button type="button" class="actionsLineButton" :class="{ dealsWaiting: incoming.length }" :aria-expanded="open" aria-controls="dealPanel" @click="open = !open">
			{{ t("Deals") }} {{ open ? "▲" : "▼" }}<span v-if="incoming.length" class="dealBadge" :aria-label="fill('%s incoming offers', incoming.length)">{{ incoming.length }}</span>
		</button>
	</div>
	<section v-if="open" id="dealPanel" class="dealPanel" :aria-label="t('Deals')" @keydown.esc.stop.prevent="open = false">
		<p v-if="error" class="errorText" role="alert">{{ error }}</p>
		<div v-if="incoming.length" class="dealSection">
			<h3>{{ t("Incoming offers") }}</h3>
			<article v-for="deal in incoming" :key="deal.id" class="dealEntry">
				<div class="dealWho">
					<span class="dealPlayer" :style="{ background: seatColours[deal.from] }">{{ playerName(deal.from) }}</span>
					{{ deal.counter ? t("makes a counteroffer") : t("offers you a deal") }}
				</div>
				<DealSummary :give="gives(deal)" :receive="receives(deal)" :player-name="playerName" />
				<p v-if="deal.note" class="dealNote">“{{ deal.note }}”</p>
				<div class="dealButtons">
					<button type="button" class="actionsLineButton" :disabled="disabled" @click="settle('accept', deal)">{{ t("Accept") }}</button>
					<button type="button" class="actionsLineButton" :disabled="disabled" @click="settle('reject', deal)">{{ t("Reject") }}</button>
					<button type="button" class="actionsLineButton" :disabled="disabled" @click="counter(deal)">{{ t("Counteroffer…") }}</button>
				</div>
			</article>
		</div>
		<div v-if="pending.length" class="dealSection">
			<h3>{{ t("Your pending offers") }}</h3>
			<article v-for="deal in pending" :key="deal.id" class="dealEntry">
				<div class="dealWho">
					{{ deal.counter ? t("Counteroffer to") : t("Offer to") }}
					<span class="dealPlayer" :style="{ background: seatColours[deal.to] }">{{ playerName(deal.to) }}</span>
				</div>
				<DealSummary :give="gives(deal)" :receive="receives(deal)" :player-name="playerName" />
				<p v-if="deal.note" class="dealNote">“{{ deal.note }}”</p>
				<div class="dealButtons">
					<button type="button" class="actionsLineButton" :disabled="disabled" @click="settle('cancel', deal)">{{ t("Cancel offer") }}</button>
				</div>
			</article>
		</div>
		<form ref="form" class="dealSection" @submit.prevent="propose">
			<h3>{{ countering ? t("Make a counteroffer") : t("Propose a deal") }}</h3>
			<div class="dealTop">
				<label>{{ t("Player") }}
					<select :value="partner" :disabled="!!countering" @change="reset(Number($event.target.value))">
						<option :value="-1">{{ t("Choose…") }}</option>
						<option v-for="seat in partners" :key="seat" :value="seat" :style="{ background: seatColours[seat] }">{{ playerName(seat) }}</option>
					</select>
				</label>
				<button v-if="countering" type="button" class="actionsLineButton" @click="reset()">{{ t("Discard counteroffer") }}</button>
				<span class="dealHelp">{{ t("Nothing is reserved. Play goes on while you wait, and the deal happens only if they accept.") }}</span>
			</div>
			<template v-if="partner >= 0">
				<div class="dealColumns">
					<fieldset v-for="[side, heading, rows] in sides" :key="side">
						<legend>{{ heading }}</legend>
						<p v-if="!rows.length" class="dealHelp">{{ t("Nothing to trade right now.") }}</p>
						<div class="dealAmounts">
							<span v-for="row in rows.filter((r) => r.amount)" :key="row.key" class="dealStepper">
								<img v-if="row.key === 'giveCash'" :src="transferArt(row.item, playerName).src" alt="" /><span v-else class="cube"></span>
								<button type="button" :disabled="!count(side, row)" :aria-label="t('Less')" @click="set(side, row, count(side, row) - 1)">−</button>
								<input type="number" min="0" :max="row.max" step="1" :value="count(side, row)" :aria-label="row.key === 'giveCash' ? t('Cash') : t('Promise cubes')"
									@change="set(side, row, $event.target.value); $event.target.value = count(side, row)" />
								<button type="button" :disabled="count(side, row) >= row.max" :aria-label="t('More')" @click="set(side, row, count(side, row) + 1)">+</button>
								<span class="dealHelp">{{ fill("of %s", row.key === "giveCash" ? `£${row.max}` : row.max) }}</span>
							</span>
						</div>
						<div class="dealPieces">
							<span v-for="row in rows.filter((r) => !r.amount)" :key="row.key" class="dealPiece" :class="[transferArt(row.item, playerName)?.size ?? 'text', { on: count(side, row) }]">
								<button type="button" :aria-pressed="count(side, row) > 0" :title="itemText(row.item, playerName)" :aria-label="itemText(row.item, playerName)" @click="set(side, row, count(side, row) ? 0 : 1)">
									<template v-if="transferArt(row.item, playerName)">
										<img :src="transferArt(row.item, playerName).src" alt="" />
										<span v-if="transferArt(row.item, playerName).caption" class="dealCaption">{{ transferArt(row.item, playerName).caption }}</span>
										<span v-if="transferArt(row.item, playerName).note" class="dealCaption">{{ transferArt(row.item, playerName).note }}</span>
									</template>
									<span v-else class="dealCaption">{{ itemText(row.item, playerName) }}</span>
								</button>
								<span v-if="row.max > 1" class="dealStepper">
									<button type="button" :disabled="!count(side, row)" :aria-label="t('Less')" @click="set(side, row, count(side, row) - 1)">−</button>
									{{ count(side, row) }}/{{ row.max }}
									<button type="button" :disabled="count(side, row) >= row.max" :aria-label="t('More')" @click="set(side, row, count(side, row) + 1)">+</button>
								</span>
							</span>
						</div>
					</fieldset>
				</div>
				<div class="dealSend">
					<DealSummary :give="give" :receive="receive" :player-name="playerName" />
					<label class="dealNoteField">{{ t("Private note (optional)") }}
						<input v-model="note" type="text" maxlength="300" autocomplete="off" />
					</label>
					<button type="submit" class="actionsLineButton" :disabled="!canPropose">{{ fill(countering ? "Send counteroffer to %s" : "Propose to %s", playerName(partner)) }}</button>
				</div>
			</template>
		</form>
	</section>
</template>

<style scoped>
.dealBadge { display: inline-block; min-width: 18px; margin-left: 5px; padding: 1px 5px; border-radius: 9px; background: #c4161c; color: #fff; font-size: 12px; line-height: 16px; }
.dealsWaiting { background: #fff3c4; border-color: #c4161c; }
.dealNotices { flex: 1 1 100%; order: 1; display: grid; gap: 6px; max-height: 210px; overflow-y: auto; }
.dealNotice { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 6px 12px; border: 1px solid #c5d4e0; border-left: 5px solid #52718a; border-radius: 6px; background: #f5f8fa; }
.dealNotice.accepted, .dealNotice.done { border-left-color: green; background: #eef7ea; }
.dealNotice.rejected, .dealNotice.failed { border-left-color: #a3191f; background: #fbeeee; }
.dealNoticeText { flex: 1; min-width: 0; text-align: left; }
.dealNotice .actionsLineButton, .dealPanel .actionsLineButton { margin: 0; }
.dealPanel { flex: 1 1 100%; order: 4; min-width: 0; display: grid; gap: 10px; padding: 10px 14px; background: #fff; border: 1px solid #888; border-radius: 6px; font-size: 14px; text-align: left; }
.dealSection { display: grid; gap: 8px; min-width: 0; }
.dealSection h3 { margin: 0; font-size: 14px; color: #334d62; border-bottom: 1px solid #c5d4e0; padding-bottom: 3px; }
.dealEntry { display: grid; gap: 6px; padding: 8px 12px; border: 1px solid #c5d4e0; border-radius: 6px; background: #edf4f9; }
.dealPlayer { display: inline-block; padding: 1px 8px; border: 1px solid #222; border-radius: 3px; font-weight: bold; }
.dealNote { margin: 0; font-style: italic; overflow-wrap: anywhere; }
.dealButtons, .dealTop { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.dealTop label { font-weight: bold; }
.dealTop select { height: 32px; margin-left: 6px; padding: 0 6px; font: inherit; font-weight: normal; border: 1px solid #888; border-radius: 4px; }
.dealHelp { margin: 0; font-size: 12px; color: #4a5a66; }
.dealColumns { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.dealColumns fieldset { min-width: 0; margin: 0; padding: 4px 10px 10px; border: 1px solid #c5d4e0; border-radius: 6px; background: #f8fafc; max-height: 330px; overflow-y: auto; }
.dealColumns legend { padding: 0 6px; font-weight: bold; color: #334d62; }
.dealAmounts { display: flex; flex-wrap: wrap; gap: 6px 20px; margin-bottom: 8px; }
.dealStepper { display: inline-flex; align-items: center; gap: 5px; }
.dealStepper img { height: 28px; }
.dealStepper button { width: 26px; height: 26px; padding: 0; border: 1px solid #888; border-radius: 4px; background: #eee; font: bold 15px Arial, sans-serif; }
.dealStepper input { width: 3.6rem; height: 28px; padding: 0 4px; text-align: center; font: inherit; border: 1px solid #888; border-radius: 4px; }
.dealPieces { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
.dealPiece { display: grid; justify-items: center; gap: 4px; font-size: 13px; }
.dealPiece > button { width: 100%; padding: 2px; border: 3px solid transparent; border-radius: 6px; background: none; color: inherit; font: inherit; line-height: 0; }
.dealPiece > button:hover { border-color: #f2c200; }
.dealPiece.on > button { border-color: #2e8b32; background: #cfe9cf; }
.dealPiece img { display: block; width: 100%; height: auto; border-radius: 3px; }
.dealPiece.wide { width: 118px; }
.dealPiece.tall { width: 78px; }
.dealPiece.share, .dealPiece.text { width: 104px; }
.dealPiece.share > button, .dealPiece.text > button { min-height: 76px; background: #edf2f6; }
.dealPiece.share.on > button, .dealPiece.text.on > button { background: #cfe9cf; }
.dealPiece.share img { width: auto; height: 34px; margin: 2px auto 4px; }
.dealCaption { display: block; font-size: 12px; line-height: 1.25; }
.dealSend { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto; align-items: end; gap: 14px; }
.dealNoteField { display: grid; gap: 3px; font-size: 12px; color: #334d62; }
.dealNoteField input { height: 32px; padding: 0 8px; font-size: 14px; border: 1px solid #888; border-radius: 4px; }
.cube { display: inline-block; width: 12px; height: 12px; background: #a3191f; border: 1px solid #000; }
</style>
