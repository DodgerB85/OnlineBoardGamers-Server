<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { londonCard } from "../cardArt.js";
import { londonCardText, seatColours } from "../labels.js";
import { momentLabel } from "../blackmail.js";
import { t } from "../protocol.js";

// The viewer's own facedown blackmail: when to be asked about each card, and whom to show it to.
const props = defineProps({ cards: Array, shown: Array, players: Array, playerName: Function, disabled: Boolean, pauseLocked: Boolean });
const emit = defineEmits(["pause", "show"]);

const open = ref(false);
const root = ref(null);
const toggle = ref(null);
const pop = ref(null);
const showing = ref(null); // card whose "Show to…" players are listed
const unset = computed(() => props.cards.some((card) => card.unset));
const shownTo = (id) => props.shown.filter((entry) => entry.card === id);
async function close(restore = true) {
	open.value = false;
	if (!restore) return;
	await nextTick();
	toggle.value?.focus();
}
const onOutside = (event) => { if (open.value && !root.value?.contains(event.target)) close(false); };
onMounted(() => document.addEventListener("pointerdown", onOutside));
onBeforeUnmount(() => document.removeEventListener("pointerdown", onOutside));
watch(open, async (isOpen) => {
	showing.value = null;
	if (!isOpen) return;
	await nextTick();
	pop.value?.querySelector("input:not([disabled]), button:not([disabled])")?.focus();
});
function tick(card, moment, on) {
	emit("pause", card.id, card.moments.filter((m) => (m === moment ? on : card.armed.includes(m))));
}
function show(card, seat) {
	showing.value = null;
	emit("show", card.id, seat);
}
</script>

<template>
	<span ref="root" class="blackmailPanel" @keydown.esc.stop.prevent="close()">
		<button ref="toggle" type="button" class="actionsLineButton" :aria-expanded="open" aria-controls="blackmailPop" @click="open ? close() : (open = true)">{{ t("Blackmail") }} {{ open ? "▲" : "▼" }}</button>
		<span v-if="unset && !open" class="noPause">{{ t("No pause set") }}</span>
		<div v-if="open" id="blackmailPop" ref="pop" class="blackmailPop" role="group" :aria-label="t('Your blackmail cards')">
			<p>{{ t("Play stops for you at the ticked moments, every turn. The others are not told who is asked.") }}</p>
			<p v-if="pauseLocked" class="locked">{{ t("Finish or reset your current choices before changing pauses.") }}</p>
			<article v-for="card in cards" :key="card.id">
				<img :src="londonCard(card.id)" :alt="card.name" />
				<div>
					<h3>{{ card.name }} <span v-if="card.unset" class="noPause">{{ t("No pause set") }}</span></h3>
					<p>{{ londonCardText(card.id) }}</p>
					<fieldset v-if="card.moments.length" :disabled="disabled || pauseLocked">
						<legend>{{ t("Pause and ask me") }}</legend>
						<div class="moments">
							<label v-for="moment in card.moments" :key="moment">
								<input type="checkbox" :checked="card.armed.includes(moment)" @change="tick(card, moment, $event.target.checked)" />{{ momentLabel(card.id, moment) }}
							</label>
						</div>
					</fieldset>
					<p v-else>{{ t("No pause needed: you are offered this card with your own decision.") }}</p>
					<div v-if="players.length" class="showRow">
						<button type="button" class="actionsLineButton" :disabled="disabled" :aria-expanded="showing === card.id" @click="showing = showing === card.id ? null : card.id">{{ t("Show to…") }}</button>
						<template v-if="showing === card.id">
							<button v-for="seat in players" :key="seat" type="button" class="playerChip" :style="{ background: seatColours[seat] }" :disabled="disabled"
								:aria-label="`${t('Show')} ${card.name}: ${playerName(seat)}`" @click="show(card, seat)">{{ playerName(seat) }}</button>
						</template>
						<span v-else-if="shownTo(card.id).length">{{ t("Shown to") }} {{ shownTo(card.id).map((entry) => `${playerName(entry.to)} (${t("turn")} ${entry.turn})`).join(", ") }}</span>
					</div>
				</div>
			</article>
		</div>
	</span>
</template>

<style scoped>
.blackmailPanel { position: relative; display: inline-flex; align-items: center; gap: 6px; }
.noPause { padding: 0 6px; border: 1px dashed #8a7a4a; border-radius: 9px; color: #75530d; font-size: 11px; font-weight: normal; line-height: 16px; white-space: nowrap; }
.blackmailPop { position: absolute; top: 100%; right: 0; margin-top: 4px; z-index: 20; width: 40rem; max-height: min(70dvh, 620px); overflow-y: auto; padding: 10px; display: grid; gap: 10px; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; text-align: left; }
.blackmailPop p { margin: 0; color: #4a5a66; font-size: 12px; line-height: 1.35; }
.blackmailPop .locked { color: #75530d; font-weight: bold; }
article { display: grid; grid-template-columns: 110px 1fr; gap: 12px; padding-top: 10px; border-top: 1px solid #c5d4e0; }
article img { width: 110px; height: auto; border-radius: 4px; }
article > div { display: grid; gap: 6px; align-content: start; min-width: 0; }
h3 { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 14px; color: #1a2f42; }
fieldset { margin: 0; padding: 0; border: 0; }
.moments { columns: 2; column-gap: 12px; }
fieldset:disabled { opacity: .55; }
legend { padding: 0 0 2px; font-size: 12px; font-weight: bold; color: #334d62; }
label { display: flex; align-items: center; gap: 6px; font-size: 13px; line-height: 22px; break-inside: avoid; }
input { margin: 0; accent-color: green; }
.showRow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: #4a5a66; }
.blackmailPanel .actionsLineButton { margin: 0; }
.playerChip { height: 28px; padding: 0 12px; border: 1px solid #0005; border-radius: 999px; color: #222; font: inherit; cursor: pointer; }
.playerChip:hover:not(:disabled) { border-color: #222; }
</style>
