<script setup>
import { computed, ref } from "vue";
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
const peek = ref(null);
const labelled = (name) => ({ title: name, "aria-label": name });
const groups = (seat) => {
	const f = props.view.firms[seat];
	return [
		[t("Offices"), heldOffices(seat).map((ix) => ({ key: `o${ix}`, target: `office:${ix}`, name: OFFICES[ix].name, art: officeCard(ix) }))],
		[t("London cards"), [
			...london(seat).map((c) => ({ key: `l${c.id}`, target: `london:${c.id}`, name: cardName(t("London card"), c.id), art: londonCard(c.id), played: c.played })),
			...Array.from({ length: hiddenBlackmail(seat) }, (_, n) => ({ key: `blk${n}`, attrs: labelled(t("Blackmail")), art: back("blackmail") })),
		]],
		[t("Promises"), promisesHeld(seat).map((p) => ({ key: `p${p.owner}-${p.kind}`, attrs: labelled(`${t("Promise")} ${props.playerName(p.owner)}`), art: promiseCard(p.owner, p.kind) }))],
		[t("Enterprises"), [
			...owned(props.view.sy_owner, seat).map((i) => ({ key: `s${i}`, target: `ent:shipyard:${i}`, name: `${t("Shipyard")} ${i + 1}`, art: shipyardCard(i) })),
			...owned(props.view.ws_owner, seat).map((i) => ({ key: `w${i}`, target: `ent:workshop:${i}`, name: `${t("Workshop")} ${i + 1}`, art: workshopCard() })),
			...owned(props.view.lux_owner, seat).map((i) => ({ key: `x${i}`, target: `ent:luxury:${i}`, name: `${t("Luxury")} ${i + 1}`, art: luxuryCard() })),
		]],
		[t("Firm"), f ? [{ key: "f", target: `firm:${seat}`, name: t("Firm"), art: firmCard(seat, f.strategy?.zone), badge: f.value }] : []],
	].filter(([, cards]) => cards.length).map(([name, cards]) => ({ name, cards }));
};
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
				<span v-if="player.marker" class="stat" :title="`${t('Family action')}: ${readable(player.marker)}`">{{ readable(player.marker) }}</span>
				<b v-if="view.winner === seat" class="win">{{ t("Winner") }}</b>
			</header>
			<div v-for="g in groups(seat)" :key="g.name" class="group">
				<h3>{{ g.name }}</h3>
				<div class="cards">
					<div v-for="c in g.cards" :key="c.key" class="miniCard" :class="{ played: c.played }" v-bind="c.attrs ?? hit(c.target, c.name)"
						@mouseenter="peek = c" @mouseleave="peek = null" @focusin="peek = c" @focusout="peek = null">
						<img :src="c.art" alt="" /><b v-if="c.badge != null" class="badge" :title="t('Firm value')">{{ c.badge }}</b>
					</div>
				</div>
			</div>
		</article>
		<img v-if="peek" class="peek" :src="peek.art" alt="" />
	</section>
</template>

<style scoped>
.playerSection { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 6px; align-items: start; }
.shared { grid-column: 1 / -1; display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap; padding: 4px; background: #e4eef8; border: 1px solid #9ab; }
.deck { position: relative; width: 56px; }
.deck img, .miniCard img { display: block; width: 100%; border-radius: 4px; }
.deck b, .badge { position: absolute; right: 2px; bottom: 2px; min-width: 18px; padding: 0 4px; font-size: 12px; line-height: 17px; text-align: center; color: #fff; background: #252219cc; border-radius: 9px; }
.playerCard { padding: 4px 6px 6px; border: 2px solid var(--seat); background: #edf5fc; border-radius: 4px; }
.playerCard.current { box-shadow: 0 0 0 3px #16649a; }
.playerCard.gone { opacity: .55; }
header { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; font-size: 14px; }
.portrait { width: 40px; height: 40px; object-fit: contain; }
.stat { display: inline-flex; gap: 3px; align-items: center; font-weight: bold; }
.stat img { width: 20px; height: 20px; object-fit: contain; }
.win { color: #145826; }
.group h3 { margin: 6px 0 2px; font-size: 11px; font-weight: normal; text-transform: uppercase; letter-spacing: .04em; color: #4a5a66; border-bottom: 1px solid #c5d4e0; }
.cards { display: flex; flex-wrap: wrap; gap: 4px; }
.miniCard { position: relative; width: 72px; border-radius: 4px; }
.miniCard.played { opacity: .6; }
.legalTarget { cursor: pointer; outline: 2px solid #f2c200; box-shadow: 0 0 6px 2px #f2c200; }
.playerCard.legalTarget { outline-offset: 1px; }
/* Inspector never takes pointer events, so choosing a legal card still works. */
.peek { position: fixed; right: 12px; top: 80px; z-index: 30; height: min(60dvh, 480px); border: 2px solid #252219; border-radius: 6px; box-shadow: 0 4px 16px #0008; pointer-events: none; }
</style>
