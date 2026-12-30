<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { familyPiece } from "../cardArt.js";
import {
	aiBack, aiFront, back, deregulationCard, firmBack, firmCard, lawCard, londonCard, luxuryCard, officeCard, promiseCard, shipyardCard, regionTile, tileBack, token, workshopCard,
} from "../cardArt.js";
import { OFFICES } from "../boardGeometry.js";
import FirmCharter from "./FirmCharter.vue";
import { decidingSeats, aiCardText, CLIMATES, londonCardName, readable, seatColours, targetName } from "../labels.js";
import { t } from "../protocol.js";
import vpIcon from "../../../assets/icons/victory-point.webp?url";
import shareIcon from "../../../assets/icons/company-share.webp?url";

const props = defineProps({ view: Object, playerName: Function, missing: Array, finished: Boolean, targets: Object, previewTargets: { type: Array, default: () => [] }, glow: { type: Array, default: () => [] }, you: { type: Number, default: -1 }, unsetCards: { type: Array, default: () => [] } });
const emit = defineEmits(["pick"]);

const legal = (key) => props.targets?.has(key);
const preview = (key) => !legal(key) && props.previewTargets.includes(key);
const isGlow = (key) => props.glow?.includes(key);
const pick = (key) => emit("pick", key);
// Same aria-label as the board's hit shape for this key: "<name>: <options>".
const hit = (key, name, inspect = false) => ({
	class: { legalTarget: legal(key), previewTarget: preview(key), historyGlow: isGlow(key) },
	title: name,
	"aria-label": legal(key) ? targetName(name, props.targets.get(key).map(({ label }) => label)) : name,
	role: legal(key) ? "button" : null,
	tabindex: legal(key) || inspect ? 0 : null,
	onClick: legal(key) ? (e) => { e.stopPropagation(); pick(key); } : null,
	onKeydown: legal(key) ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(key); } } : null,
});
// Every mini card is inspectable by keyboard; target cards keep their button semantics.
const cardHit = (card) => card.attrs ? { ...card.attrs, tabindex: 0 } : hit(card.target, card.name, true);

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
// A card traded to the Crown (Easy) stays with its guarantor, out of play.
const removed = (owner, kind) => props.view.removed_promises.some(([g, k]) => g === owner && k === kind);
const promisesHeld = (seat) => seat === props.view.crown ? [] : props.view.promises.flatMap((row, owner) => row.map((holder, kind) => (holder === seat && !removed(owner, kind) ? { owner, kind } : null))).filter(Boolean);
const decks = computed(() => {
	const v = props.view;
	return [
		{ name: t("London deck"), art: back("london"), n: v.london_deck.length },
		{ name: t("Law deck"), art: back("law"), n: v.law_deck.length },
		v.law_discard.length && { name: t("Law discard"), art: lawCard(v.law_discard.at(-1)), n: v.law_discard.length },
		// event tiles: the stack shows its top tile's region side (view.tileTop), the discard its event side
		v.tile_stack.length && { name: t("Event tiles"), art: regionTile(v.tileTop), n: v.tile_stack.length },
		v.tile_discard.length && { name: t("Event discard"), art: tileBack(v.tile_discard.at(-1)), n: v.tile_discard.length },
		v.deregulated && { name: t("Deregulated"), art: deregulationCard() },
	].filter(Boolean);
});
const voteCards = computed(() => {
	const v = props.view.vote;
	const cards = (v.drawn ?? []).map((id) => ({ id, art: lawCard(id) }));
	if (v.law != null) cards.unshift({ id: v.law, art: lawCard(v.law) });
	return cards;
});
const peek = ref(null);
const bigCharter = ref(null); // seat whose firm charter is shown large, like the card inspector
// A card replaced under the pointer never sends mouseleave: close the inspector once the pointer is on anything else.
const leave = (event) => { if (!event.target.closest?.(".miniCard, .deck, .firmBox")) peek.value = bigCharter.value = null; };
onMounted(() => document.addEventListener("mouseover", leave));
onBeforeUnmount(() => document.removeEventListener("mouseover", leave));
const stats = (seat) => {
	const p = props.view.players[seat];
	const shares = count(props.view.court, seat);
	const imm = props.view.immature[seat] ?? 0;
	return [
		{ key: "cash", name: t("Cash"), icon: token("coin1"), n: p.cash },
		{ key: "vp", name: t("VP"), icon: vpIcon, n: p.vp },
		shares && { key: "shares", name: imm ? t("Company shares (new ones cannot be invested this turn)") : t("Company shares"), icon: shareIcon, n: imm ? `${shares} (${imm} ${t("new")})` : shares },
		p.laws && { key: "laws", name: t("Laws passed"), icon: token("passed-law"), n: p.laws },
		p.trophies && { key: "trophies", name: t("Trophies"), icon: token("trophy"), n: p.trophies },
	].filter(Boolean);
};
// Markers held in this player's area (rulebook p.3): the Prime Minister dial, the Chairman and Opposition Leader markers.
const titles = (seat) => [
	props.view.pm === seat && { key: "pm", name: t("Prime Minister"), icon: token("dial") },
	props.view.chair_marker_seat === seat && { key: "chair", name: t("Chairman marker"), icon: token("chairman") },
	props.view.opp_leader === seat && { key: "opp", name: t("Opposition Leader"), icon: token("opposition-leader") },
].filter(Boolean);
const labelled = (name) => ({ title: name, "aria-label": name });
// The back of the Crown's AI deck and the faceup card, side by side as on the table: the card's arrows and finger point at the back.
const aiCards = ({ ai_face, aiCard }) => {
	const pair = [aiBack(aiCard.back), aiFront(ai_face)];
	return pair.map((art, i) => ({ key: `ai${i}`, attrs: labelled(aiCardText(aiCard)), art, pair }));
};
const groups = (seat) => {
	const f = props.view.firms[seat];
	return [
		[t("AI cards"), props.view.crown === seat && props.view.aiCard ? aiCards(props.view) : []],
		[t("Offices"), heldOffices(seat).map((ix) => ({ key: `o${ix}`, target: `office:${ix}`, name: OFFICES[ix].name, art: officeCard(ix), fatigue: props.view.offices[ix].fatigue }))],
		[t("London cards"), [
			...london(seat).map((c) => ({ key: `l${c.id}`, target: `london:${c.id}`, name: londonCardName(c.id), art: londonCard(c.id), played: c.played, unset: !c.played && props.unsetCards.includes(c.id) })),
			...Array.from({ length: hiddenBlackmail(seat) }, (_, n) => ({ key: `blk${n}`, attrs: labelled(t("Blackmail")), art: back("blackmail") })),
		]],
		[t("Promises"), promisesHeld(seat).map((p) => ({ key: `p${p.owner}-${p.kind}`, attrs: labelled(`${t("Promise")} ${props.playerName(p.owner)}`), art: promiseCard(p.owner, p.kind) }))],
		[t("Enterprises"), [
			...owned(props.view.sy_owner, seat).map((i) => ({ key: `s${i}`, target: `ent:shipyard:${i}`, name: `${t("Shipyard")} ${i + 1}`, art: shipyardCard(i) })),
			...owned(props.view.ws_owner, seat).map((i) => ({ key: `w${i}`, target: `ent:workshop:${i}`, name: `${t("Workshop")} ${i + 1}${props.view.ws_invested[i] ? ` (${t("in your firm")})` : ""}`, art: workshopCard(), invested: props.view.ws_invested[i] })),
			...owned(props.view.lux_owner, seat).map((i) => ({ key: `x${i}`, target: `ent:luxury:${i}`, name: `${t("Luxury")} ${i + 1}`, art: luxuryCard() })),
		]],
		[t("Firm"), f ? [{ key: "f", target: `firm:${seat}`, name: t("Firm"), art: !f.strategy || f.strategy.zone === 255 ? firmBack(seat) : firmCard(seat, f.strategy.zone) }] : []],
	].filter(([, cards]) => cards.length).map(([name, cards]) => ({ name, cards, fan: name === t("Promises") }));
};
const cardName = (kind, id) => `${kind} ${id + 1}`;
</script>

<template>
	<section class="playerSection" :style="{ '--n': view.players.length }" :aria-label="t('Players')">
		<div class="shared">
			<h3>{{ t("Supply") }}</h3>
			<div class="supplyCards">
				<div v-for="d in decks" :key="d.name" class="deck" :title="d.n != null ? `${d.name}: ${d.n}` : d.name" :aria-label="d.n != null ? `${d.name}: ${d.n}` : d.name" role="img" tabindex="0" @mouseenter="peek = d" @mouseleave="peek = null" @focusin="peek = d" @focusout="peek = null">
					<img :src="d.art" alt="" /><b v-if="d.n != null">{{ d.n }}</b>
				</div>
				<div v-for="c in voteCards" :key="c.id" class="deck" v-bind="hit(`law:${c.id}`, cardName(t('Law'), c.id), true)" @mouseenter="peek = c" @mouseleave="peek = null" @focusin="peek = c" @focusout="peek = null">
					<img :src="c.art" alt="" />
				</div>
			</div>
		</div>
		<article v-for="(player, seat) in view.players" :key="seat" class="playerCard" v-bind="hit(`seat:${seat}`, playerName(seat))"
			:class="{ current: decidingSeats(view).includes(seat) && !finished, mine: you === seat, gone: missing.includes(playerName(seat)) }"
			:style="{ '--seat': seatColours[seat] }">
			<header>
				<img :src="familyPiece(seat, 0)" alt="" class="portrait" />
				<div class="who">
					<span class="name">{{ playerName(seat) }}</span>
					<span v-if="you === seat" class="tag you">{{ t("You") }}</span>
					<span v-if="decidingSeats(view).includes(seat) && !finished" class="tag acting">{{ view.firmPlanning ? t("Planning") : t("To decide") }}</span>
					<span v-if="view.winner === seat" class="tag win">{{ t("Winner") }}</span>
					<span v-if="view.button === seat" class="tag button" :title="t('Decides for the Crown when it must choose')">{{ t("Player Button") }}</span>
				</div>
				<div class="stats">
					<span v-for="s in stats(seat)" :key="s.key" class="stat" role="img" :title="s.name" :aria-label="`${s.name}: ${s.n}`"><img :src="s.icon" alt="" />{{ s.n }}</span>
					<span v-for="m in titles(seat)" :key="m.key" class="stat title" :title="m.name"><img :src="m.icon" alt="" />{{ m.name }}</span>
					<span v-if="player.marker" class="stat marker" :title="`${t('Family action')}: ${readable(player.marker)}`">{{ readable(player.marker) }}</span>
					<span v-if="view.crown != null" class="stat cubes" :title="t('Crown promise cubes')">{{ view.cubes[seat] }}<span class="cube"></span></span>
					<span v-if="view.crown === seat" class="stat climate">{{ t("Crown Climate") }}: {{ t(readable(CLIMATES[view.climate])) }}</span>
				</div>
			</header>
			<div v-for="g in groups(seat)" :key="g.name" class="group">
				<h3>{{ g.name }}<span>{{ g.cards.length }}</span></h3>
				<div v-if="g.name === t('Firm')" class="firmBox" tabindex="0" @mouseenter="bigCharter = seat" @mouseleave="bigCharter = null" @focusin="bigCharter = seat" @focusout="bigCharter = null">
					<FirmCharter :firm="view.firms[seat]" :seat="seat" :marker="player.marker" :player-name="playerName" />
					<p v-if="view.firms[seat].strategy" class="strategyBid">{{ view.firms[seat].strategy.zone === 255 && !view.strategyBidsRevealed ? t("Bid sealed") : t("Trade bid") + ': £' + view.firms[seat].strategy.cash }}</p>
				</div>
				<div class="cards" :class="{ fan: g.fan }">
					<div v-for="(c, i) in g.cards" :key="c.key" class="miniCard" :class="{ played: c.played }" :style="g.fan ? { '--i': i, '--c': i % 3, '--r': Math.floor(i / 3) } : null" v-bind="cardHit(c)"
						@mouseenter="peek = c" @mouseleave="peek = null" @focusin="peek = c" @focusout="peek = null">
						<img :src="c.art" alt="" />
						<span v-if="c.unset" class="noPause" :title="t('Play will not stop for this card. Set a pause under Blackmail, beside Deals.')">{{ t("No pause set") }}</span>
						<span v-if="c.invested" class="noPause" :title="t('Flipped to found or fund a firm: no bonus and no vote')">{{ t("In a firm") }}</span>
						<span v-if="c.fatigue" class="fatigue" role="img" v-bind="labelled(`${t('fatigue')}: ${c.fatigue}`)"><i v-for="n in c.fatigue" :key="n"></i></span>
					</div>
				</div>
			</div>
		</article>
		<div v-if="peek" class="peek"><img v-for="art in peek.pair ?? [peek.art]" :key="art" :src="art" alt="" /></div>
		<FirmCharter v-if="bigCharter != null && view.firms[bigCharter]" class="peekCharter" :firm="view.firms[bigCharter]" :seat="bigCharter" :marker="view.players[bigCharter].marker" :player-name="playerName" />
	</section>
</template>

<style scoped>
/* Supply first, then one equal-width board per player, all in one row (6 boards still fit at 1440px). */
.playerSection { display: grid; grid-template-columns: 96px repeat(var(--n), minmax(0, 1fr)); gap: 8px; align-items: stretch; }
.shared { align-self: start; display: flex; flex-direction: column; gap: 4px; padding: 4px 8px 8px; background: #e4eef8; border: 1px solid #9ab; border-radius: 4px; }
.supplyCards { display: flex; flex-wrap: wrap; gap: 6px; }
.deck { position: relative; width: 52px; }
.deck img, .miniCard img { display: block; width: 100%; border-radius: 4px; }
.deck b { position: absolute; right: 2px; bottom: 2px; min-width: 18px; padding: 0 4px; font-size: 12px; line-height: 17px; text-align: center; color: #fff; background: #252219cc; border-radius: 9px; }
.playerCard { padding: 6px 8px 8px; border: 2px solid var(--seat); background: #edf5fc; border-radius: 4px; min-width: 0; }
.playerCard.current { box-shadow: 0 0 0 3px #16649a; }
.playerCard.gone { opacity: .55; }
header { display: grid; grid-template-columns: 40px 1fr; grid-template-areas: "portrait who" "portrait stats"; gap: 2px 8px; align-items: center; font-size: 14px; }
.portrait { grid-area: portrait; width: 40px; height: 40px; object-fit: contain; }
.who { grid-area: who; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; }
.name { padding: 1px 8px; border-radius: 3px; background: var(--seat); color: #1a2f42; font-weight: bold; font-size: 14px; line-height: 20px; border: 1px solid #0003; }
.tag { padding: 0 6px; border-radius: 9px; font-size: 11px; font-weight: bold; line-height: 18px; text-transform: uppercase; letter-spacing: .03em; }
.tag.you { background: #1a2f42; color: #fff; }
.tag.acting { background: #16649a; color: #fff; }
.tag.win { background: #145826; color: #fff; }
.tag.button { background: #8a5a12; color: #fff; }
.stat.cubes { color: #a3191f; }
.cube { display: inline-block; width: 0.72em; height: 0.72em; background: #a3191f; border: 1px solid #000; }
.stats { grid-area: stats; display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: center; }
.stat { display: inline-flex; gap: 3px; align-items: center; font-weight: bold; }
.stat img { width: 18px; height: 18px; object-fit: contain; }
.stat.title { font-size: 12px; font-weight: normal; padding: 0 6px 0 2px; border: 1px solid #9ab; border-radius: 9px; background: #fff8; }
.stat.title img { width: auto; height: 18px; }
.stat.marker { font-weight: normal; padding: 0 6px; border: 1px solid #9ab; border-radius: 9px; font-size: 12px; background: #fff8; }
.group h3, .shared h3 { margin: 6px 0 3px; display: flex; justify-content: space-between; font-size: 11px; font-weight: normal; text-transform: uppercase; letter-spacing: .04em; color: #4a5a66; border-bottom: 1px solid #c5d4e0; }
.strategyBid { margin: 4px 0; color: #334d62; font-size: 12px; }
.shared h3 { margin-top: 2px; }
.cards { display: flex; flex-wrap: wrap; gap: 4px; }
.miniCard { position: relative; width: 72px; border-radius: 4px; }
.miniCard.played { opacity: .6; }
.noPause { position: absolute; left: 2px; right: 2px; bottom: 2px; padding: 1px 2px; border-radius: 3px; background: #fffdf2e8; color: #75530d; font-size: 10px; line-height: 13px; text-align: center; }
/* Fatigue cubes on an office card, in the lower left of its portrait (the top half), clear of the card's text. */
.fatigue { position: absolute; left: 4px; bottom: calc(50% + 3px); display: flex; flex-wrap: wrap; gap: 2px; }
.fatigue i { width: 10px; height: 10px; background: #b2511d; border: 1px solid #fff; }
/* Promises: an overlapping fan that opens over the board on hover or focus; each card stays inspectable. */
.fan { position: relative; display: block; height: 48px; }
.fan:hover, .fan:focus-within { z-index: 6; }
.fan .miniCard { position: absolute; top: 0; left: calc(var(--i) * 22px); z-index: 1; box-shadow: 0 0 3px #0006; transition: left .12s, top .12s; }
.fan:hover::before, .fan:focus-within::before { content: ""; position: absolute; left: -4px; top: -4px; width: 236px; height: 108px; background: #edf5fc; border: 1px solid #9ab; border-radius: 4px; box-shadow: 0 3px 10px #0005; }
.fan:hover .miniCard, .fan:focus-within .miniCard { left: calc(var(--c) * 76px); top: calc(var(--r) * 52px); }
.legalTarget { cursor: pointer; outline: 2px solid #f2c200; box-shadow: 0 0 6px 2px #f2c200; }
.previewTarget { outline: 3px dashed #1f78b4; outline-offset: 1px; box-shadow: 0 0 8px 1px #6ec6ff; }
.deck:focus-visible, .miniCard:focus-visible { outline: 3px solid #16649a; outline-offset: 2px; }
.historyGlow { outline: 3px solid #ffd700; outline-offset: 1px; box-shadow: 0 0 10px 2px #ffd700; animation: historyGlow 0.6s infinite alternate; }
@keyframes historyGlow { to { opacity: .35; } }
.playerCard.legalTarget { outline-offset: 1px; }
/* Inspector never takes pointer events, so choosing a legal card still works. */
.peekCharter { position: fixed; right: 12px; top: 80px; z-index: 30; width: min(70vw, 960px) !important; background: #fff; border: 2px solid #252219; border-radius: 6px; box-shadow: 0 4px 16px #0008; pointer-events: none; }
.peek { position: fixed; right: 12px; top: 80px; z-index: 30; display: flex; height: min(60dvh, 480px); border: 2px solid #252219; border-radius: 6px; overflow: hidden; box-shadow: 0 4px 16px #0008; pointer-events: none; }
.peek img { height: 100%; }
</style>
