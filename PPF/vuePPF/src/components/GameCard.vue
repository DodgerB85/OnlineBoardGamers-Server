<script setup>
import { cardArt } from "../art.js";
import { readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

defineProps({ card: Object, spies: Object, playerName: Function });
defineEmits(["inspect"]);
</script>

<template>
	<button type="button" class="gameCard" @click="$emit('inspect', card)"
		:aria-label="`${t('Inspect')} ${card.name} (#${card.number})`">
		<img :src="cardArt(card)" alt="" loading="lazy" decoding="async" />
		<span class="cardLabel">{{ card.name }}</span>
	</button>
	<div v-if="spies" class="spies" :aria-label="t('Spies')">
		<template v-for="zone in ['center', 'patriot', 'prize']" :key="zone">
			<span v-for="(count, seat) in spies[zone]" v-show="count" :key="seat"
				:style="{ backgroundColor: seatColours[seat] }"
				:title="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`">
				{{ readable(zone)[0] }} {{ count }}
			</span>
		</template>
	</div>
</template>

<style scoped>
.gameCard { display: grid; width: 100%; padding: 0; overflow: hidden; text-align: center; background: #f7f0dd; border: 1px solid #74644e; border-radius: 5px; color: #252219; cursor: zoom-in; }
.gameCard:hover { border-color: #145826; }
.gameCard img { width: 100%; aspect-ratio: 0.7; object-fit: cover; display: block; }
.cardLabel { font-size: 12px; line-height: 1.15; padding: 3px; overflow-wrap: anywhere; }
.spies { display: flex; gap: 2px; flex-wrap: wrap; margin-top: 2px; }
.spies span { color: white; border-radius: 4px; padding: 2px 3px; font-size: 11px; }
</style>
