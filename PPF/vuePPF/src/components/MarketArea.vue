<script setup>
import GameCard from "./GameCard.vue";
import { backURL, icons } from "../art.js";
import { empireColours, empireName, empires, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ view: Object, targets: Map, glow: { type: Array, default: () => [] }, playerName: Function });

// What a topple would do now under each regime; the engine's toppleOutcomes mirrors its own topple.
const modes = ["military", "intelligence", "political", "economic"];
function outcome(o) {
	if (!o) return t("No winner");
	if (o.ends || "tieBreak" in o || ("player" in o && !o.gains)) {
		const winner = "tieBreak" in o ? o.tieBreak : o.player;
		return winner == null ? t("Draw") : `${props.playerName(winner)} · ${t("wins")}`;
	}
	return o.honeymoon ? t("Honeymoon") : "";
}
defineEmits(["peek", "pick"]);
</script>

<template>
	<section aria-labelledby="marketTitle" class="marketSection">
		<h2 id="marketTitle">{{ t("Market") }}</h2>
		<div class="supply">
			<span class="pile" :title="t('Deck')"><span class="stack"><img :src="backURL" alt="" /></span>{{ t("Deck") }} · {{ view.deck }}</span>
			<span class="pile" :title="t('Discard')"><span class="stack dim"><img :src="backURL" alt="" /></span>{{ t("Discard") }} · {{ view.discard }}</span>
			<span :title="t('Topples left')">
				<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l3-10 3 3 3-5 3 12z" fill="#8a3b2a" /></svg>{{ t("Topples left") }} · {{ view.topplesLeft }}
			</span>
			<span v-if="view.flags.badal">{{ t("Badal bank") }} · {{ view.badalBank }}</span>
			<span v-if="view.lastSupremacy">{{ t("Last supremacy") }} · {{ empireName(view.lastSupremacy) }}</span>
		</div>
		<section v-if="view.toppleOutcomes && !view.over" class="outcomes" :aria-label="t('If toppled now')">
			<h3>{{ t("If toppled now") }}</h3>
			<div v-for="mode in modes" :key="mode" class="outcome" :class="{ current: mode === view.regime }"
				:style="{ borderColor: empireColours[empires.indexOf(view.toppleOutcomes[mode]?.empire)] }"
				:title="mode === view.regime ? t('Current regime') : null">
				<img :src="icons['suit-' + mode]" alt="" />
				<span class="mode">{{ readable(mode) }}</span>
				<b v-if="view.toppleOutcomes[mode]?.empire" :style="{ color: empireColours[empires.indexOf(view.toppleOutcomes[mode].empire)] }">{{ empireName(view.toppleOutcomes[mode].empire) }}</b>
				<span v-if="outcome(view.toppleOutcomes[mode])" class="who">{{ outcome(view.toppleOutcomes[mode]) }}</span>
				<span v-if="view.toppleOutcomes[mode]?.gains" class="gains">{{ t("VP gained") }} · {{ view.toppleOutcomes[mode].gains.map((gain, seat) => playerName(seat) + ' +' + gain).join(' / ') }}</span>
			</div>
		</section>
		<details v-if="view.scoreHistory?.length" class="scoreHistory">
			<summary>{{ t("Victory point awards") }}</summary>
			<div v-for="(award, index) in view.scoreHistory" :key="index">
				<img :src="icons['faction-' + award.empire]" :alt="empireName(award.empire)" :title="empireName(award.empire)" class="ico" />
				<span v-for="(gain, seat) in award.gains" :key="seat" class="award" role="img" :title="playerName(seat)" :aria-label="playerName(seat) + ' +' + gain + ' (' + award.vp[seat] + ')'">
					<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span> +{{ gain }} ({{ award.vp[seat] }})
				</span>
			</div>
		</details>
		<p v-if="view.regime === 'military'" class="struggleTag" role="status"><img :src="icons['suit-military']" alt="" class="ico" />{{ t("Military Struggle: market costs doubled") }}</p>
		<div class="marketGrid" :class="{ struggle: view.regime === 'military' }">
			<span v-for="col in view.market[0]?.length ?? 0" :key="'cost' + col" class="cost">{{ (col - 1) * (view.regime === 'military' ? 2 : 1) }} ₹</span>
			<template v-for="(row, rowIndex) in view.market" :key="rowIndex">
				<div v-for="(slot, col) in row" :key="col" class="marketSlot">
					<GameCard v-if="slot" :card="slot.card" :legal="targets.has('card:' + slot.card.id)" :glow="glow?.includes('card:' + slot.card.id)" :rupees="slot.rupees"
						@peek="$emit('peek', $event)" @pick="$emit('pick', 'card:' + $event.id)">
						<span v-if="slot.blocked && !view.over && view.decision.kind === 'turn'" class="blockedBadge"
							:title="t('You put rupees here this turn: you cannot buy it')" :aria-label="t('You put rupees here this turn: you cannot buy it')" role="img">
							<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#b3261e" stroke="#fff" stroke-width="1.5" /><path d="M3.8 12.2l8.4-8.4" stroke="#fff" stroke-width="2" /></svg>
						</span>
					</GameCard>
					<div v-else class="emptySlot" :aria-label="t('Empty market slot')">–</div>
				</div>
			</template>
		</div>
	</section>
</template>

<style scoped>
.pile, .supply > span { display: inline-flex; align-items: center; gap: 4px; }
.stack { display: inline-block; width: 18px; box-shadow: 2px 2px 0 #74644e, 4px 4px 0 #74644e; border-radius: 2px; margin-right: 4px; }
.stack.dim { opacity: .6; }
.stack img { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; display: block; }
.ico { width: 14px; height: 14px; }
/* One tile per regime; the left edge takes the dominant empire's colour, the current regime is lifted. */
.outcomes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; font: 14px/1.25 Georgia, "Times New Roman", serif; }
.outcomes h3 { grid-column: 1 / -1; margin: 0; font-size: 13px; font-variant: small-caps; letter-spacing: .04em; color: #56636c; }
.outcome { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 6px; align-items: center; padding: 4px 8px; border-left: 4px solid #c9c2b0; border-radius: 6px; background: #f7f3e8; opacity: .8; }
.outcome img { grid-row: span 3; width: 26px; height: 26px; }
.outcome .mode { font-variant: small-caps; font-weight: 600; }
.outcome .who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.outcome .gains { grid-column: 1 / -1; margin-top: 3px; font-size: 11px; }
.outcome:not(.current) { filter: grayscale(1); opacity: .55; }
.outcome.current { opacity: 1; background: #fffdf5; outline: 2px solid #8a3b2a; box-shadow: 0 1px 6px #0006; }
.struggleTag { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; padding: 4px 8px; border-radius: 6px; background: #8a3b2a; color: #fff; font-weight: bold; }
.marketGrid.struggle { background: none; padding: 0; outline: 2px solid #8a3b2a; outline-offset: 3px; border-radius: 4px; }
.cost { text-align: center; font-size: 12px; font-weight: bold; color: #56636c; }
.marketGrid.struggle .cost { color: #8a3b2a; }
.blockedBadge { position: absolute; top: 2px; right: 2px; z-index: 2; display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px #0006; pointer-events: none; }
.blockedBadge svg { width: 14px; height: 14px; }
.scoreHistory { margin-bottom: 8px; font-size: 13px; }
.scoreHistory summary { cursor: pointer; }
.scoreHistory div { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding: 3px 0; }
.scoreHistory .ico { width: 20px; height: 20px; }
</style>
