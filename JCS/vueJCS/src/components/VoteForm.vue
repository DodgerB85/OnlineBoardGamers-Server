<script setup>
import { computed, ref, watch } from "vue";
import { ballotActions } from "../ballot.js";
import { ent, officeIndex, officeName, seatColours, votePrice } from "../labels.js";
import { lawEffects } from "../lawEffects.js";
import { t } from "../protocol.js";

// Parliament on one screen: who voted what and can still vote, what each result brings, and (on your turn) one ballot.
const props = defineProps({ view: Object, playerName: Function, voting: Boolean, disabled: Boolean });
const emit = defineEmits(["submit"]);
const f = (message, ...values) => { let i = 0; return t(message).replace(/%s/g, () => values[i++]); };
const table = computed(() => props.view.voteTable.map(({ cash, items }, seat) => {
	const held = items.filter((item) => item.owner === seat).reduce((sum, item) => sum + item.votes, 0);
	return { seat, for: props.view.vote.for_cast[seat] ?? 0, against: props.view.vote.against[seat] ?? 0, cash, held };
}));
const effects = computed(() => lawEffects(props.view.vote));

const target = computed(() => { // the officeholder an impeachment is about
	const office = props.view.vote.impeach;
	return office == null ? "" : f("Impeached: %s, %s", officeName(officeIndex(office)), props.playerName(props.view.offices[officeIndex(office)].holder));
});

const seat = computed(() => props.view.decision.seat);
const options = computed(() => (props.voting ? props.view.options : []));
const key = (e) => JSON.stringify(e);
const casts = computed(() => options.value.filter((o) => o.cast).map((o) => o.cast));
const voters = computed(() => options.value.filter((o) => o.useVoter).map((o) => ({ dir: o.useVoter[0], ent: o.useVoter[1].ent })));
const dirs = computed(() => ["for", "against"].filter((d) => casts.value.some((c) => c.dir === d) || voters.value.some((v) => v.dir === d)));
const chosen = ref(null), cash = ref(0), ticked = ref([]), partner = ref(null);
const dir = computed(() => (dirs.value.includes(chosen.value) ? chosen.value : dirs.value.length === 1 ? dirs.value[0] : null));
const most = computed(() => Math.max(0, ...casts.value.filter((c) => c.dir === dir.value).map((c) => c.cash)));
// Your own enterprises, and those of a family whose promise you hold: only one such family per vote.
const items = computed(() => (props.view.voteTable[seat.value]?.items ?? []).filter((item) => voters.value.some((v) => v.dir === dir.value && key(v.ent) === key(item.ent))));
const promisedBy = computed(() => items.value.find((item) => item.owner !== seat.value && ticked.value.includes(key(item.ent)))?.owner);
const blocked = (item) => item.owner !== seat.value && promisedBy.value != null && promisedBy.value !== item.owner;
const chosenItems = computed(() => items.value.filter((item) => ticked.value.includes(key(item.ent))));
const partners = computed(() => (dir.value !== "against" ? [] : [...new Set(options.value.filter((o) => o.coalition).map((o) => o.coalition.to))]));
const spend = computed(() => Math.min(cash.value, most.value));
const backing = computed(() => (partners.value.includes(partner.value) ? partner.value : null));
const votes = computed(() => spend.value + chosenItems.value.reduce((sum, item) => sum + item.votes, 0));
watch(dir, () => { ticked.value = []; partner.value = null; });
const cast = () => emit("submit", ballotActions({ dir: dir.value, cash: spend.value, partner: backing.value, items: chosenItems.value, seat: seat.value }));
const taxNote = computed(() => { const { tax } = props.view.voteTable[seat.value] ?? {}; return tax ? f("If this passes you owe £%s in tax. What you cannot pay for is lost.", tax) : ""; });
const side = (d) => (d === "for" ? t("For") : t("Against"));
</script>

<template>
	<div class="voteForm">
		<p v-if="target"><b>{{ target }}</b></p>
		<p v-if="view.crown != null && view.pm === view.crown">{{ t("Crown Handbook: the Crown votes by its own rules, even against its own law.") }}</p>
		<table>
			<thead><tr><th>{{ t("Family") }}</th><th>{{ t("For") }}</th><th>{{ t("Against") }}</th><th>{{ t("Votes left") }}</th></tr></thead>
			<tbody>
				<tr v-for="row in table" :key="row.seat" :class="{ deciding: row.seat === seat }">
					<th scope="row"><span class="seatMarker" :style="{ background: seatColours[row.seat] }"></span> {{ playerName(row.seat) }}<small v-if="row.seat === view.pm">&nbsp;{{ t("(PM)") }}</small></th>
					<td>{{ row.for || "–" }}</td><td>{{ row.against || "–" }}</td>
					<td :title="t('Cash and faceup enterprises')"><b>{{ row.cash + row.held }}</b> <small>({{ row.cash }} {{ t("cash") }} + {{ row.held }} {{ t("cards") }})</small></td>
				</tr>
			</tbody>
		</table>
		<dl class="effects">
			<div class="passed"><dt>{{ t("If passed (support 0 or more)") }}</dt><dd>{{ effects.passed }}</dd></div>
			<div class="failed"><dt>{{ t("If failed") }}</dt><dd>{{ effects.failed }}</dd></div>
		</dl>
		<form v-if="voting" class="ballot" :aria-label="t('Your ballot')" @submit.prevent="cast">
			<div v-if="dirs.length" class="line">
				<span class="dirToggle" role="group" :aria-label="t('Vote')">
					<button v-for="d in dirs" :key="d" type="button" class="actionsLineButton" :class="{ on: d === dir }" :aria-pressed="d === dir" :disabled="disabled" @click="chosen = d">{{ side(d) }}</button>
				</span>
				<span v-if="dir && most" class="stepper">
					{{ t("Cash votes") }}
					<button type="button" class="actionsLineButton" :disabled="disabled || !spend" :aria-label="t('Less')" @click="cash = spend - 1">−</button>
					<output :aria-label="t('Cash votes')">{{ spend }}<small v-if="spend"> (£{{ spend * votePrice(view) }})</small></output>
					<button type="button" class="actionsLineButton" :disabled="disabled || spend >= most" :aria-label="t('More')" @click="cash = spend + 1">+</button>
				</span>
			</div>
			<fieldset v-if="items.length" :disabled="disabled">
				<legend>{{ t("Vote with enterprises") }}</legend>
				<label v-for="item in items" :key="key(item.ent)" class="tick">
					<input v-model="ticked" type="checkbox" :value="key(item.ent)" :disabled="blocked(item)" />
					{{ ent(item.ent) }}<template v-if="item.owner !== seat"> ({{ f("promised by %s", playerName(item.owner)) }})</template> +{{ item.votes }}</label>
			</fieldset>
			<fieldset v-if="partners.length" :disabled="disabled || !spend">
				<legend :title="t('If the law fails, the player with the most votes against becomes Prime Minister')">{{ t("Your cash votes against count for") }}</legend>
				<label class="tick"><input v-model="partner" type="radio" name="partner" :value="null" /> {{ t("You") }}</label>
				<label v-for="to in partners" :key="to" class="tick"><input v-model="partner" type="radio" name="partner" :value="to" />
					<span class="seatMarker" :style="{ background: seatColours[to] }"></span> {{ playerName(to) }}</label>
				<small v-if="backing != null">{{ f("%s must agree first. Then you can vote again or pass.", playerName(backing)) }}</small>
			</fieldset>
			<p v-if="taxNote">{{ taxNote }}</p>
			<div class="line">
				<button v-if="dirs.length" type="submit" class="actionsLineButton" :disabled="disabled || !dir || !votes">{{ dir && votes ? f("Cast my vote: %s %s", votes, side(dir).toLowerCase()) : t("Cast my vote") }}</button>
				<button type="button" class="actionsLineButton" :disabled="disabled" @click="emit('submit', ['done'])">{{ t("Pass") }}</button>
			</div>
		</form>
	</div>
</template>

<style scoped>
.voteForm { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 14px; }
.voteForm .actionsLineButton { margin: 0; }
table { border-collapse: collapse; background: #fff; border: 1px solid #c9d6e2; }
th, td { padding: 2px 8px; text-align: center; white-space: nowrap; }
tbody th { text-align: left; }
thead th { background: #e3edf5; font-size: 12px; }
tbody tr + tr { border-top: 1px solid #e3edf5; }
.deciding { background: #fff8d6; }
.effects { display: grid; gap: 4px; flex: 0 1 240px; margin: 0; text-align: left; }
.effects div { padding: 3px 8px; border-left: 4px solid; background: #fff; }
.passed { border-color: #2a7a2a !important; }
.failed { border-color: #a02020 !important; }
dt { font-weight: bold; }
dd { margin: 0; font-size: 12px; }
.ballot { display: grid; justify-items: center; gap: 6px; flex: 0 1 370px; padding: 6px 8px; border: 2px solid green; border-radius: 6px; background: #fff; }
.line { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 14px; }
.stepper .actionsLineButton { min-width: 28px; padding: 1px 6px; }
.stepper output { display: inline-block; min-width: 56px; text-align: center; font-weight: bold; }
fieldset { display: grid; grid-template-columns: repeat(auto-fit, minmax(158px, 1fr)); justify-self: stretch; gap: 2px 12px; margin: 0; padding: 2px 8px 5px; border: 1px solid #c9d6e2; border-radius: 4px; }
legend { font-size: 12px; font-weight: bold; }
.tick { cursor: pointer; }
</style>
