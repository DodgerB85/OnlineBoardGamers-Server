<script setup>
import { computed } from "vue";
import { londonCard } from "../cardArt.js";
import { londonCardName, londonCardText } from "../labels.js";
import { t } from "../protocol.js";

// A blackmail question answered on the cards: play one of mine, or stop another player's with Man on the Inside.
const props = defineProps({ view: Object, playerName: Function, disabled: Boolean });
defineEmits(["choose"]);
const MAN_ON_THE_INSIDE = 9; // engine London card index
const cards = computed(() => {
	const [card, player] = props.view.bm_attempt ?? [];
	if (props.view.decision.kind === "blackmailCancel") return [
		{ id: card, owner: `${props.playerName(player)} ${t("plays")}`, text: t("Let it stand"), option: "no" },
		{ id: MAN_ON_THE_INSIDE, owner: t("Your card"), text: t("Cancel it"), option: "yes" }];
	return props.view.options.filter((option) => option.play != null).map((option) => ({ id: option.play, owner: t("Your card"), text: t("Play it"), option }));
});
</script>

<template>
	<div class="blackmailChoice">
		<article v-for="card in cards" :key="card.id">
			<span>{{ card.owner }}</span>
			<img :src="londonCard(card.id)" :alt="londonCardName(card.id) + ': ' + londonCardText(card.id)" />
			<button type="button" class="actionsLineButton" :disabled="disabled" @click="$emit('choose', card.option)">{{ card.text }}</button>
		</article>
		<button v-if="view.decision.kind === 'blackmailWindow'" type="button" class="actionsLineButton" :disabled="disabled" @click="$emit('choose', 'done')">{{ t("Not now") }}</button>
	</div>
</template>

<style scoped>
.blackmailChoice { display: flex; justify-content: center; align-items: center; gap: 24px; }
article { display: grid; justify-items: center; gap: 4px; font-size: 13px; font-weight: bold; }
img { width: 150px; height: auto; border-radius: 6px; box-shadow: 0 0 8px 2px #ffd34a; }
.actionsLineButton { margin: 0; }
</style>
