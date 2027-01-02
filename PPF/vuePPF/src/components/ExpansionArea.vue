<script setup>
import GameCard from "./GameCard.vue";
import { t } from "../protocol.js";

defineProps({ view: Object, cards: Map, playerName: Function, targets: Map, glow: { type: Array, default: () => [] } });
defineEmits(["peek", "pick"]);
</script>

<template>
	<section v-if="view.wazirs?.length || (view.flags.khyberKnives && view.eventEffects)" class="expansionArea" :aria-label="t('Khyber Knives')">
		<div v-if="view.eventEffects" class="eventEffects">
			<span v-if="view.eventEffects.famine" class="effect">{{ t("Famine in India: Punjab Tax and Wazir actions suspended until after the next Topple") }}</span>
			<span v-for="(isolated, location) in view.eventEffects.isolated" v-show="isolated" :key="location" class="effect">{{ view.locations[location].name }} · {{ t("Isolationism: cards of this location cannot be played until after the next Topple") }}</span>
			<span v-if="view.eventEffects.weather" class="effect">{{ t("Bad Weather") }} · {{ view.eventEffects.weather }} {{ t("Headlines remaining") }}</span>
			<span v-for="(pot, index) in view.eventEffects.pots" :key="index" class="effect">{{ t("Resurgent pot") }} · <span class="rupee">{{ pot.amount }}</span></span>
		</div>
		<template v-if="view.wazirs?.length">
			<h2>{{ t("Wazirs") }}</h2>
			<div class="wazirs">
				<article v-for="card in view.wazirs" :key="card.id">
					<GameCard :card="card" :targets="targets" :legal="targets.has('card:' + card.id)" :glow="glow?.includes('card:' + card.id)" @pick="$emit('pick', $event)" @peek="$emit('peek', $event)" />
					<span>{{ card.owner == null ? t("No ruler") : playerName(card.owner) }}</span>
					<small v-if="card.host != null">{{ t("Host") }} · {{ cards.get(card.host)?.name }}</small>
				</article>
			</div>
		</template>
	</section>
</template>

<style scoped>
.expansionArea { padding: 10px 12px; background: #edf5fc; }
h2 { font-size: 17px; margin: 0 0 6px; }
.wazirs { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }
.wazirs article { width: 120px; text-align: center; font-size: 12px; }
.wazirs article > span, .wazirs small { display: block; margin-top: 3px; }
.eventEffects { display: flex; flex-wrap: wrap; gap: 8px; }
.eventEffects:not(:empty) { margin-bottom: 10px; }
.effect { padding: 4px 8px; background: #fff3da; border-left: 3px solid #b94b38; font-size: 13px; }
</style>
