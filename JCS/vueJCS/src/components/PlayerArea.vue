<script setup>
import { computed } from "vue";
import { familyPiece } from "../cardArt.js";
import {
	back, deregulationCard, firmCard, lawCard, londonCard, luxuryCard, officeCard, promiseCard, shipyardCard, token, workshopCard,
} from "../cardArt.js";
import { OFFICES } from "../boardGeometry.js";
import { readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import vpIcon from "../../../assets/icons/victory-point.webp?url";
import shareIcon from "../../../assets/icons/company-share.webp?url";

const props = defineProps({ view: Object, playerName: Function, missing: Array, finished: Boolean, targets: Object });
const emit = defineEmits(["pick"]);

const legal = (key) => props.targets?.has(key);
const pick = (key) => emit("pick", key);
// Same aria-label as the board's hit shape for this key: "<name>: <options>".
const hit = (key, name) => ({
	class: { legalTarget: legal(key) },
	title: name,
	"aria-label": legal(key) ? `${name}: ${props.targets.get(key).map(({ label }) => label).join(", ")}` : name,
	role: legal(key) ? "button" : null,
	tabindex: legal(key) ? 0 : null,
	onClick: legal(key) ? (e) => { e.stopPropagation(); pick(key); } : null,
	onKeydown: legal(key) ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(key); } } : null,
});

const count = (list, seat) => list.filter((x) => x === seat).length;
const owned = (list, seat) => list.map((o, i) => (o === seat ? i : null)).filter((i) => i !== null);
const heldOffices = (seat) => props.view.offices.map((o, i) => (o.in_play && o.holder === seat ? i : null)).filter((i) => i !== null);
const london = (seat) => props.view.card_loc.map((loc, id) => {
	const mine = loc && typeof loc === "object";
	if (!mine) return null;
	if (loc.hand === seat) return { id, played: false };
	if (loc.played === seat) return { id, played: true };
	return null;
}).filter(Boolean);
const hiddenBlackmail = (seat) => Math.max(0, (props.view.bm_counts[seat] ?? 0)
	- london(seat).filter((c) => c.id < 10 && !c.played).length);
const promisesHeld = (seat) => props.view.promises.flatMap((row, owner) => row.map((holder, kind) => (holder === seat ? { owner, kind } : null))).filter(Boolean);
const decks = computed(() => [
	{ name: t("London deck"), art: back("london"), n: props.view.london_deck.length },
	{ name: t("Law deck"), art: back("law"), n: props.view.law_deck.length },
]);
const voteCards = computed(() => {
	const v = props.view.vote;
	const cards = (v.drawn ?? []).map((id) => ({ id, art: lawCard(id) }));
	if (v.law != null) cards.unshift({ id: v.law, art: lawCard(v.law) });
	return cards;
});
const cardName = (kind, id) => `${kind} ${id + 1}`;
</script>

<template>
	<section class="playerSection" :aria-label="t('Players')">
		<div class="shared">
			<div v-for="d in decks" :key="d.name" class="deck" :title="`${d.name}: ${d.n}`" :aria-label="`${d.name}: ${d.n}`">
				<img :src="d.art" alt="" /><b>{{ d.n }}</b>
			</div>
			<div v-for="c in voteCards" :key="c.id" class="miniCard" v-bind="hit(`law:${c.id}`, cardName(t('Law'), c.id))">
				<img :src="c.art" alt="" />
			</div>
		</div>
		<article v-for="(player, seat) in view.players" :key="seat" class="playerCard" v-bind="hit(`seat:${seat}`, playerName(seat))"
			:class="{ current: view.decision.seat === seat && !finished, gone: missing.includes(playerName(seat)) }"
			:style="{ '--seat': seatColours[seat] }">
			<header>
				<img :src="familyPiece(seat, 0)" :alt="playerName(seat)" :title="playerName(seat)" class="portrait" />
				<span class="stat" :title="t('Cash')"><img :src="token('coin1')" alt="" />{{ player.cash }}</span>
				<span class="stat" :title="t('VP')"><img :src="vpIcon" alt="" />{{ player.vp }}</span>
				<span v-if="count(view.court, seat)" class="stat" :title="t('Company shares')"><img :src="shareIcon" alt="" />{{ count(view.court, seat) }}</span>
				<span v-if="player.laws" class="stat" :title="t('Laws passed')"><img :src="token('passed-law')" alt="" />{{ player.laws }}</span>
				<span v-if="player.trophies" class="stat" :title="t('Trophies')"><img :src="token('trophy')" alt="" />{{ player.trophies }}</span>
				<span v-if="player.marker" class="stat" :title="`${t('Family action')}: ${readable(player.marker)}`">{{ readable(player.marker).slice(0, 3) }}</span>
				<b v-if="view.winner === seat" class="win">{{ t("Winner") }}</b>
			</header>
			<div class="cards">
				<div v-for="ix in heldOffices(seat)" :key="`o${ix}`" class="miniCard" v-bind="hit(`office:${ix}`, OFFICES[ix].name)">
					<img :src="officeCard(ix)" alt="" />
				</div>
				<div v-for="c in london(seat)" :key="`l${c.id}`" class="miniCard" :class="{ played: c.played }" v-bind="hit(`london:${c.id}`, cardName(t('London card'), c.id))">
					<img :src="londonCard(c.id)" alt="" />
				</div>
				<div v-for="n in hiddenBlackmail(seat)" :key="`b${n}`" class="miniCard" :title="t('Blackmail')" :aria-label="t('Blackmail')">
					<img :src="back('blackmail')" alt="" />
				</div>
				<div v-for="p in promisesHeld(seat)" :key="`p${p.owner}-${p.kind}`" class="miniCard" :title="`${t('Promise')} ${playerName(p.owner)}`" :aria-label="`${t('Promise')} ${playerName(p.owner)}`">
					<img :src="promiseCard(p.owner, p.kind)" alt="" />
				</div>
				<div v-for="i in owned(view.sy_owner, seat)" :key="`s${i}`" class="miniCard" v-bind="hit(`ent:shipyard:${i}`, `${t('Shipyard')} ${i + 1}`)">
					<img :src="shipyardCard(i)" alt="" />
				</div>
				<div v-for="i in owned(view.ws_owner, seat)" :key="`w${i}`" class="miniCard" v-bind="hit(`ent:workshop:${i}`, `${t('Workshop')} ${i + 1}`)">
					<img :src="workshopCard()" alt="" />
				</div>
				<div v-for="i in owned(view.lux_owner, seat)" :key="`x${i}`" class="miniCard" v-bind="hit(`ent:luxury:${i}`, `${t('Luxury')} ${i + 1}`)">
					<img :src="luxuryCard()" alt="" />
				</div>
				<div v-if="view.firms[seat]" class="miniCard" v-bind="hit(`firm:${seat}`, t('Firm'))">
					<img :src="firmCard(seat, view.firms[seat].strategy?.zone)" alt="" /><b class="badge">{{ view.firms[seat].value }}</b>
				</div>
			</div>
		</article>
	</section>
</template>

<style scoped>
.playerSection { display: grid; gap: 4px; align-content: start; max-height: calc(100dvh - 150px); overflow: auto; }
.shared { display: flex; gap: 4px; align-items: flex-end; flex-wrap: wrap; padding: 4px; background: #e4eef8; border: 1px solid #9ab; }
.deck { position: relative; width: 40px; }
.deck img, .miniCard img { display: block; width: 100%; border-radius: 3px; }
.deck b, .badge { position: absolute; right: 1px; bottom: 1px; min-width: 16px; padding: 0 3px; font-size: 11px; line-height: 15px; text-align: center; color: #fff; background: #252219cc; border-radius: 8px; }
.playerCard { padding: 4px 6px; border: 2px solid var(--seat); background: #edf5fc; border-radius: 4px; }
.playerCard.current { box-shadow: 0 0 0 3px #16649a; }
.playerCard.gone { opacity: .55; }
header { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; }
.portrait { width: 36px; height: 36px; object-fit: contain; }
.stat { display: inline-flex; gap: 2px; align-items: center; font-weight: bold; }
.stat img { width: 18px; height: 18px; object-fit: contain; }
.win { color: #145826; }
.cards { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
.miniCard { position: relative; width: 38px; border-radius: 3px; }
.miniCard.played { opacity: .6; }
.legalTarget { cursor: pointer; outline: 2px solid #f2c200; box-shadow: 0 0 6px 2px #f2c200; }
.playerCard.legalTarget { outline-offset: 1px; }
</style>
