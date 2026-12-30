<script setup>
import { computed } from "vue";
import { groupItems } from "../deal.js";
import { itemText } from "../labels.js";
import { t } from "../protocol.js";
import { transferArt } from "../transferArt.js";

// What changes hands, always from the viewer's side.
const props = defineProps({ give: Array, receive: Array, playerName: Function, past: Boolean });
const sides = computed(() => [
	[props.past ? t("You gave") : t("You give"), groupItems(props.give)],
	[props.past ? t("You received") : t("You receive"), groupItems(props.receive)],
]);
</script>

<template>
	<div class="dealSummary">
		<div v-for="[heading, groups] in sides" :key="heading" class="dealSide">
			<strong>{{ heading }}</strong>
			<span v-if="!groups.length" class="dealNothing">{{ t("Nothing") }}</span>
			<span v-for="{ key, item, n } in groups" :key="key" class="dealThing">
				<img v-if="transferArt(item, playerName)" :src="transferArt(item, playerName).src" alt="" />{{ itemText(item, playerName, n) }}
			</span>
		</div>
	</div>
</template>

<style scoped>
.dealSummary { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; text-align: left; font-size: 13px; }
.dealSide { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
.dealSide strong { flex: 0 0 90px; color: #334d62; }
.dealThing { display: inline-flex; align-items: center; gap: 5px; min-height: 32px; }
.dealThing img { height: 32px; width: auto; border-radius: 2px; }
.dealNothing { color: #4a5a66; min-height: 32px; line-height: 32px; }
</style>
