<script setup>
import { computed } from "vue";
import { diceChoices, odds, percent } from "../odds.js";
import { t } from "../protocol.js";

// The chance of each result for every number of dice the player can choose: one column per choice.
const props = defineProps({ view: Object });
const columns = computed(() => {
	const all = diceChoices(props.view).map((choice) => ({ ...choice, odds: odds(choice.dice) })).filter((c) => c.odds);
	// Past 99% more dice change nothing worth a column.
	const enough = all.findIndex((c) => c.odds.success > 0.99);
	return enough < 0 || enough === all.length - 1 ? all : all.slice(0, enough + 1).map((c, i) => ({ ...c, more: i === enough ? "+" : "" }));
});
// A firm's trade only counts successes: anything else is simply no trade.
const firm = computed(() => props.view.decision.kind === "firmStrategy");
const rows = computed(() => firm.value
	? [{ key: "success", name: t("Trades"), of: (o) => o.success }, { key: "failure", name: t("Does not trade"), of: (o) => o.failure + o.catastrophe }]
	: [{ key: "success", name: t("Success"), of: (o) => o.success }, { key: "failure", name: t("Failure"), of: (o) => o.failure }, { key: "catastrophe", name: t("Catastrophe"), of: (o) => o.catastrophe }]);
</script>

<template>
	<div v-if="columns.length" class="odds">
		<table>
			<caption>{{ t("Odds of the roll") }}</caption>
			<thead>
				<tr v-if="columns.some((c) => c.pay != null)"><th scope="row">{{ t("Spend") }}</th><th v-for="(c, i) in columns" :key="i" scope="col">£{{ c.pay }}{{ c.more }}</th></tr>
				<tr><th scope="row">{{ t("Dice") }}</th><th v-for="(c, i) in columns" :key="i" scope="col" :class="{ now: c.now }">{{ c.dice }}{{ c.more }}<small v-if="c.now">&nbsp;{{ t("now") }}</small></th></tr>
			</thead>
			<tbody>
				<tr v-for="row in rows" :key="row.key" :class="row.key">
					<th scope="row">{{ row.name }}</th>
					<td v-for="(c, i) in columns" :key="i" :class="{ now: c.now }">{{ percent(row.of(c.odds)) }}</td>
				</tr>
			</tbody>
		</table>
	</div>
</template>

<style scoped>
.odds { flex: 0 1 auto; order: 1; max-width: 100%; overflow-x: auto; }
table { border-collapse: collapse; background: #fff; border: 1px solid #c9d6e2; font-size: 13px; }
caption { padding-bottom: 2px; font-size: 12px; font-weight: bold; color: #334d62; }
th, td { padding: 1px 7px; text-align: center; white-space: nowrap; }
th[scope="row"] { text-align: left; }
thead th { background: #e3edf5; }
.success td, .success th { color: #2a6a2a; font-weight: bold; }
.failure td, .failure th { color: #755c00; }
.catastrophe td, .catastrophe th { color: #a02020; }
.now { background: #fff2a8; }
</style>
