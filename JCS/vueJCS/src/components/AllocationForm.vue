<script setup>
import { computed, reactive } from "vue";
import { allocationActions } from "../ballot.js";
import { debtNote, seatColours, treasuryName } from "../labels.js";
import { t } from "../protocol.js";

// The Chairman's allocation on one screen: the engine asks office by office, this submits those answers together.
const props = defineProps({ view: Object, playerName: Function, disabled: Boolean });
const emit = defineEmits(["submit", "debt"]);
const amounts = reactive({}); // office index -> £
const rows = computed(() => props.view.allocateOffices.map((ix) => {
	const name = treasuryName(ix, props.view), holder = props.view.offices[ix === 1 && props.view.offices[7].in_play ? 7 : ix].holder;
	return { ix, name, holder, treasury: props.view.treasury[ix], amount: amounts[ix] ?? 0 };
}));
const left = computed(() => props.view.balance - rows.value.reduce((sum, row) => sum + row.amount, 0));
const canBorrow = computed(() => props.view.options.includes("takeDebt"));
const add = (row, n) => { amounts[row.ix] = row.amount + n; };
</script>

<template>
	<form class="allocation" :aria-label="t('Allocate the Company Balance')" @submit.prevent="emit('submit', allocationActions(rows.map((row) => row.amount)))">
		<table>
			<thead><tr><th>{{ t("Office") }}</th><th>{{ t("Treasury now") }}</th><th>{{ t("Give") }}</th><th>{{ t("Treasury after") }}</th><th></th></tr></thead>
			<tbody>
				<tr v-for="row in rows" :key="row.ix">
					<th scope="row">{{ row.name }}
						<span v-if="row.holder != null" class="holder"><span class="seatMarker" :style="{ background: seatColours[row.holder] }"></span> {{ playerName(row.holder) }}</span>
						<span v-else class="holder">{{ t("vacant") }}</span></th>
					<td>£{{ row.treasury }}</td>
					<td class="stepper">
						<button type="button" class="actionsLineButton" :disabled="disabled || !row.amount" :aria-label="t('Less') + ': ' + row.name" @click="add(row, -1)">−</button>
						<output :aria-label="t('Give') + ': ' + row.name">£{{ row.amount }}</output>
						<button type="button" class="actionsLineButton" :disabled="disabled || left <= 0" :aria-label="t('More') + ': ' + row.name" @click="add(row, 1)">+</button>
					</td>
					<td><b>£{{ row.treasury + row.amount }}</b></td>
					<td><button type="button" class="actionsLineButton rest" :disabled="disabled || left <= 0" :aria-label="t('Give the rest') + ': ' + row.name" @click="add(row, left)">{{ t("Give the rest") }}</button></td>
				</tr>
			</tbody>
		</table>
		<div class="summary">
			<p class="left" role="status"><b>£{{ left }}</b> {{ t("left to allocate") }}</p>
			<button type="submit" class="actionsLineButton" :disabled="disabled || left !== 0">{{ t("Confirm allocation") }}</button>
			<div v-if="canBorrow" class="debt">
				<button type="button" class="actionsLineButton" :disabled="disabled" @click="emit('debt')">{{ t("Raise 1 more Company Debt (+£5)") }}</button>
				<small>{{ t("Company Debt is %s now.").replace("%s", view.debt) }} {{ debtNote(view) }}</small>
			</div>
		</div>
	</form>
</template>

<style scoped>
.allocation { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 28px; font-size: 14px; }
.allocation .actionsLineButton { margin: 0; }
table { border-collapse: collapse; background: #fff; border: 1px solid #c9d6e2; }
th, td { padding: 2px 10px; text-align: center; }
tbody th { text-align: left; }
tbody tr + tr { border-top: 1px solid #e3edf5; }
thead th { background: #e3edf5; font-size: 12px; }
.holder { margin-left: 6px; font-size: 12px; font-weight: normal; color: #4a5a66; }
.stepper { white-space: nowrap; }
.stepper .actionsLineButton { min-width: 28px; padding: 1px 6px; }
.stepper output { display: inline-block; min-width: 44px; font-weight: bold; }
.allocation .rest { padding: 1px 6px; font-size: 12px; }
.summary { display: grid; justify-items: center; gap: 6px; max-width: 340px; text-align: center; }
.left { margin: 0; font-size: 16px; }
.left b { font-size: 22px; }
.debt { display: grid; justify-items: center; gap: 3px; padding-top: 6px; border-top: 1px solid #c9d6e2; }
</style>
