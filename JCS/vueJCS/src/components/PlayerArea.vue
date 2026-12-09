<script setup>
import { familyPortrait } from "../art.js";
import { officeName, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ view: Object, playerName: Function, missing: Array, finished: Boolean });
const offices = (seat) => props.view.offices
	.map((office, index) => (office.in_play && office.holder === seat ? index : null))
	.filter((index) => index !== null);
</script>

<template>
	<section class="playerSection" :aria-label="t('Players')">
		<article v-for="(player, seat) in view.players" :key="seat" class="playerCard"
			:class="{ current: view.decision.seat === seat && !finished, gone: missing.includes(playerName(seat)) }"
			:style="{ '--seat': seatColours[seat] }">
			<img :src="familyPortrait(seat)" alt="" class="portrait" />
			<div>
				<h3>{{ playerName(seat) }}<span v-if="view.winner === seat"> · {{ t("Winner") }}</span></h3>
				<p>£{{ player.cash }} · {{ player.vp }} {{ t("VP") }} · {{ t("Blackmail") }} {{ view.bm_counts[seat] ?? 0 }}</p>
				<p v-if="offices(seat).length">{{ t("Offices") }}: {{ offices(seat).map(officeName).join(", ") }}</p>
				<p v-if="player.marker">{{ t("Family action") }}: {{ readable(player.marker) }}</p>
			</div>
		</article>
	</section>
</template>

<style scoped>
.playerSection { display: grid; gap: 6px; align-content: start; }
.playerCard { display: flex; gap: 8px; align-items: center; padding: 6px; border: 2px solid var(--seat); background: #edf5fc; }
.playerCard.current { box-shadow: 0 0 0 3px #16649a; }
.playerCard.gone { opacity: .55; }
.playerCard h3 { margin: 0; font-size: 15px; }
.playerCard p { margin: 2px 0 0; font-size: 13px; }
.portrait { width: 44px; height: 44px; object-fit: contain; }
</style>
