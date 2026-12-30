<script setup>
import { computed } from "vue";
import { uniqueBy } from "../labels.js";
import { t } from "../protocol.js";

// Choices that decide on emergency loans or on a firm's life: each button with what follows (computed by the engine, view.outlook).
const props = defineProps({ view: Object, label: Function, playerName: Function, disabled: Boolean });
const emit = defineEmits(["choose"]);
const f = (message, ...values) => { let i = 0; return t(message).replace(/%s/g, () => values[i++]); };
function lines(o) {
	if (o.firm == null) return {
		facts: [o.loans ? f(o.loans === 1 ? "%s emergency loan" : "%s emergency loans", o.loans) : t("No emergency loans"),
			f("Company Debt %s → %s", props.view.debt, o.debt) + (props.view.debt + o.loans > o.debt ? " " + t("(its limit)") : ""), f("Standing %s → %s", props.view.standing, o.standing), f("Balance £%s → £%s", props.view.balance, o.balance)],
		warning: o.fails ? t("The Company fails and the game ends.") : "",
	};
	const shares = props.view.firms[o.firm].shares.length;
	if (o.dissolved) return { facts: [f(shares === 1 ? "%s share goes to the Debtor's Prison and the ships return to their shipyards" : "%s shares go to the Debtor's Prison and the ships return to their shipyards", shares)], warning: f("%s's firm is dissolved.", props.playerName(o.firm)) };
	if (o.option.merge) return { facts: [t("Goes ahead only if every shareholder agrees")], warning: "" };
	return { facts: [...(o.short ? [f("The firm is still £%s short", o.short), t("The other families are asked next")]
		: [t("The firm can pay its expenses"), ...(o.value !== props.view.firms[o.firm].value ? [f("Firm value %s → %s", props.view.firms[o.firm].value, o.value)] : [])])], warning: "" };
}
const choices = computed(() => uniqueBy(props.view.outlook.map((o) => ({ ...o, ...lines(o), text: props.label(o.option) })), (choice) => choice.text)); // equal workshops read the same
</script>

<template>
	<div class="consequences">
		<div v-for="(choice, i) in choices" :key="i" class="choice" :class="{ danger: choice.warning }">
			<button type="button" class="actionsLineButton" :disabled="disabled" :aria-describedby="'consequence' + i" @click="emit('choose', choice.option)">{{ choice.text }}</button>
			<div :id="'consequence' + i">
				<strong v-if="choice.warning">⚠ {{ choice.warning }}</strong>
				<ul><li v-for="fact in choice.facts" :key="fact">{{ fact }}</li></ul>
			</div>
		</div>
	</div>
</template>

<style scoped>
.consequences { display: flex; flex-wrap: wrap; justify-content: center; align-items: stretch; gap: 10px; }
.choice { display: grid; align-content: start; justify-items: center; gap: 4px; max-width: 320px; padding: 8px 12px; border: 1px solid #c9d6e2; border-radius: 6px; background: #fff; font-size: 13px; }
.choice .actionsLineButton { margin: 0; }
.choice.danger { border: 2px solid #a02020; background: #fdeeee; }
strong { display: block; color: #a02020; text-align: center; }
ul { margin: 2px 0 0; padding-left: 18px; text-align: left; }
</style>
