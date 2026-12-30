<script setup>
import { computed, nextTick, ref, watch } from "vue";
import AmountPicker from "./AmountPicker.vue";
import { boardURL } from "../art.js";
import { back, dome, elephant, familyPiece, flag, londonCard, officeCard, pawn, token, tokenBack, towerLevel, upsideDown, vpMarker } from "../cardArt.js";
import {
	ARMIES, BALANCE, CHINA_PANEL, DEBT, DISPLAY_SLOTS, COURT, EXCHANGE, OFFICES, ORDERS, PENSIONERS, PHASE_RIBBON, POWER, PRIZES, REGIONS, RIBBON, STANDING,
	TURN, VACANT_OFFICES, VIEWBOX, VOTE, VP, VP_NEGATIVE, ZONES,
} from "../boardGeometry.js";
import { ALLY_ARMY, amountOffice, optionAmount, shortOption, exchangeName, londonCardName, officeName, prizeName, seatColours, targetName } from "../labels.js";
import { t } from "../protocol.js";

// No printed art for these: small squares. Change the colours here.
const UNREST_COLOUR = "#b2511d"; // rulebook p.2 orange cube
const FATIGUE_COLOUR = "#b2511d";
const FIRM_ORDER_COLOUR = "#6a5acd";
const PRES_REGION = [3, 7, 2]; // presidency -> its home region (control token = that region's governor overlay)
const POWER_TOKENS = ["power-social", "power-shares", "power-shipping", "power-manufacturing"];

const props = defineProps({ view: Object, zoom: Number, playerName: Function, disabled: Boolean, targets: { type: Map, default: () => new Map() }, previewTargets: { type: Array, default: () => [] }, glow: { type: Array, default: () => [] }, texts: { type: Map, default: () => new Map() } });
const emit = defineEmits(["pick", "choose"]);
const peek = ref(null); // a London card on the board shown large on hover/focus, like the player-board cards

// Drag the zoomed-in map with the mouse (touch already scrolls natively). A drag of more than a few pixels
// swallows the click that ends it, so panning never picks a target.
let drag = null;
function panStart(event) {
	if (event.pointerType !== "mouse" || event.button !== 0) return;
	const box = event.currentTarget;
	drag = { box, x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
}
function panMove(event) {
	if (!drag) return;
	const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
	if (!drag.moved && Math.hypot(dx, dy) < 5) return;
	drag.moved = true;
	drag.box.classList.add("panning");
	drag.box.scrollLeft = drag.left - dx;
	drag.box.scrollTop = drag.top - dy;
}
function panEnd() {
	if (!drag) return;
	drag.box.classList.remove("panning");
	if (drag.moved) {
		const swallow = (e) => e.stopPropagation();
		window.addEventListener("click", swallow, { capture: true, once: true });
		setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
	}
	drag = null;
}

// Regions already toggled into the list the engine is building (Trade declare).
const selected = computed(() => new Set(props.view.decision.kind === "tradeDeclare" ? (props.view.ctx?.list ?? []).map((r) => `region:${r}`) : []));
const isTarget = (key) => props.targets.has(key);
const isPreview = (key) => !isTarget(key) && props.previewTargets.includes(key);
const isGlow = (key) => props.glow.includes(key);
const pick = (key, opener = null) => isTarget(key) && (key.startsWith("spend:") ? openSpend(opener) : emit("pick", key));
const hit = (key, name, inspect = false) => {
	const target = isTarget(key);
	return {
		class: { hit: true, legalTarget: target, previewTarget: !target && isPreview(key), selected: selected.value.has(key), historyGlow: isGlow(key), peekable: inspect },
		role: target ? "button" : undefined,
		tabindex: target || inspect ? 0 : undefined,
		"aria-label": target ? targetName(name, props.targets.get(key).map((c) => c.label)) : inspect ? name : undefined,
		onClick: target ? (event) => pick(key, event.currentTarget) : undefined,
		onKeydown: target ? (event) => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); pick(key, event.currentTarget); } } : undefined,
	};
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Amount choices on the board. Chips: a fan above the office box being funded. Debt: the next spaces of the Company Debt track.
// Spend: a popover with the amount stepper, opened by clicking the highlighted office box (too many amounts for chips).
const keysWith = (prefix) => [...new Set([...props.targets.keys(), ...props.previewTargets, ...props.glow])].filter((key) => key.startsWith(prefix));
const targetKeysWith = (prefix) => [...props.targets.keys()].filter((key) => key.startsWith(prefix));
const CHIP_STEP = 112;
const chips = computed(() => {
	const keys = keysWith("chip:"), office = amountOffice(props.view);
	if (!keys.length || office == null) return [];
	const [bx, by, bw] = OFFICES[office].box, mid = (keys.length - 1) / 2;
	return keys.map((key, i) => ({ key, n: Number(key.slice(5)), label: props.targets.get(key)?.[0]?.label ?? t("Amount"), x: bx + bw / 2 + (i - mid) * CHIP_STEP, y: by - 85 + (i - mid) ** 2 * 8 }));
});
const fundBox = computed(() => (chips.value.length ? OFFICES[amountOffice(props.view)].box : null));
const debtSteps = computed(() => keysWith("debt:").map((key) => Number(key.slice(5))));
const debtAt = (n) => DEBT[clamp(props.view.debt + n, 0, DEBT.length - 1)];
const debtHover = ref(null); // steps being hovered (0 = no new debt)
const debtText = (n) => n === 0 ? t("No new debt") : `${n} ${t(n === 1 ? "step" : "steps")} · +£${5 * n}`; // each step adds £5 to the balance
const spendKey = computed(() => targetKeysWith("spend:")[0]);
const spendAmounts = computed(() => (spendKey.value ? props.targets.get(spendKey.value).map((c) => optionAmount(c.option)).sort((a, b) => a - b) : []));
const spendChoice = (n) => props.targets.get(spendKey.value).find((c) => optionAmount(c.option) === n);
const section = ref(null), svg = ref(null), pop = ref(null), popEl = ref(null);
let spendOpener = null;
watch(spendKey, () => closeSpend(false));
watch(pop, async (value) => {
	if (!value) return;
	await nextTick();
	popEl.value?.querySelector("input, button:not([disabled]), [tabindex]")?.focus();
});
watch(() => debtSteps.value.join(), () => { debtHover.value = null; });
function openSpend(opener = null) {
	spendOpener = opener ?? (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
	const [x, y, w] = OFFICES[Number(spendKey.value.slice(6))].box;
	const p = svg.value.createSVGPoint();
	[p.x, p.y] = [x + w / 2, y];
	const at = p.matrixTransform(svg.value.getScreenCTM()), box = section.value.getBoundingClientRect();
	pop.value = { left: at.x - box.left + "px", top: at.y - box.top + "px" };
}
function closeSpend(restore = true) {
	pop.value = null;
	if (restore && spendOpener?.isConnected) spendOpener.focus?.();
	spendOpener = null;
}
// i-th slot of a rect, laid out in rows of `step` pixels.
const slot = ([x, y, w], i, step) => {
	const cols = Math.max(1, Math.floor(w / step));
	return [x + step / 2 + (i % cols) * step, y + step / 2 + Math.floor(i / cols) * step];
};
// seats listed with repeats -> [[seat, count]]
const countSeats = (list) => [...list.reduce((m, s) => m.set(s, (m.get(s) ?? 0) + 1), new Map())];

// Vacant offices with a printed card (not Governors): [office index, slot].
const vacantOffices = (v) => v.offices.flatMap((o, i) => (i < 9 && o.in_play && o.holder == null ? [i] : [])).map((i, k) => [i, k]);
const slotOrigin = (k) => slot(VACANT_OFFICES, k, 120).map((c) => c - 60);

const chinaOpen = computed(() => props.view.offices[8].in_play);
const marks = computed(() => {
	const v = props.view;
	const out = [];
	const add = (x, y, s, title, m) => out.push({ x, y, s, title, ...m });
	const family = (seat, x, y, s, title, count) => add(x, y, s, `${props.playerName(seat)} · ${title}`, { href: familyPiece(seat, 0), count });
	const square = (x, y, s, fill, title, count) => add(x, y, s, title, { fill, count });
	const stackIn = (rect, list, step, title) => countSeats(list).forEach(([seat, n], i) => family(seat, ...slot(rect, i, step), step - 10, title, n));

	// Offices: holder's piece on the seat, fatigue cubes beside it, treasury as a number.
	v.offices.forEach((o, i) => {
		const g = OFFICES[i];
		if (o.holder != null) family(o.holder, g.seat[0], g.seat[1], 90, g.name);
		// Fatigue sits just above the holder's oval: below it there is no room before the Balance track.
		if (o.fatigue) square(g.seat[0], g.seat[1] - 62, 44, FATIGUE_COLOUR, `${g.name} · ${t("fatigue")}: ${o.fatigue}`, o.fatigue);
		if (g.treasury && v.treasury[i]) {
			const title = `${g.name} · ${t("treasury")}: ${v.treasury[i]}`;
			add(g.treasury[0], g.treasury[1], 110, title, { href: tokenBack("coin1") }); // the coin's plain heart side, so only our amount shows
			add(g.treasury[0], g.treasury[1], 0, title, { text: `£${v.treasury[i]}` });
		}
	});
	vacantOffices(v).forEach(([i, k]) => {
		add(...slot(VACANT_OFFICES, k, 120), 110, `${OFFICES[i].name} · ${t("vacant")}`, { href: officeCard(i) });
	});
	// Company share VP token in the Court, in its empty lower corner: the printed -1/1 is under the members. Art is portrait and its two sides are printed in opposite directions: turn each so -N sits left. Front 2/-2, back 3/-3.
	if (v.share_vp > 1) add(1220, 2080, 150, `${t("Company share value")}: ±${v.share_vp} ${t("VP")}`, { href: v.share_vp === 3 ? tokenBack("share-vp") : token("share-vp"), rot: v.share_vp === 3 ? 90 : -90 });
	stackIn(COURT, v.court, 100, t("Court of Directors"));
	stackIn(PENSIONERS, v.pensioners, 100, t("pensioner"));
	v.prizes.forEach((seats, i) => stackIn(PRIZES[i], seats, 100, t("prize")));
	v.exchange.forEach((seat, i) => seat != null && family(seat, ...EXCHANGE[i], 70, t("Exchange")));
	v.writers.forEach((seats, p) => seats.forEach((seat, k) => family(seat, OFFICES[4 + p].writers[0] + k * 50, OFFICES[4 + p].writers[1] - 45, 46, t("writer"))));

	// Orders.
	v.orders.forEach((o, i) => {
		const [x, y] = ORDERS[i].at;
		if (o.closed) add(x, y, 110, `${ORDERS[i].id} · ${t("closed")}`, { href: token("order-closed") });
		else if (o.filled === 1) add(x, y, 110, `${ORDERS[i].id} · ${t("filled by the Company")}`, { href: token("order-filled") });
		else if (o.filled === 2) square(x, y, 60, FIRM_ORDER_COLOUR, `${ORDERS[i].id} · ${t("filled by a firm")}`);
		if (o.writer) family(o.writer[0], x - 45, y + 55, 55, `${ORDERS[i].id} · ${t("writer")}`);
	});

	// Regions.
	v.regions.forEach((r, i) => {
		const g = REGIONS[i];
		const [tx, ty] = g.tower;
		for (let k = 0; k < r.tower; k++) add(tx, ty - k * 28, 90, `${g.name} · ${t("tower")}: ${r.tower}`, { href: towerLevel() });
		if (r.dome) add(tx, ty - r.tower * 28 - 15, 90, `${g.name} · ${t("dome")}`, { href: dome() });
		if (r.flag != null) add(tx, ty - r.tower * 28 - 70, 80, `${g.name} · ${t("flag")}`, { href: flag(r.flag, v.cap[r.flag] === i) });
		if (r.unrest) square(g.unrest[0], g.unrest[1], 56, UNREST_COLOUR, `${g.name} · ${t("unrest")}: ${r.unrest}`, r.unrest);
		if (r.loot_up) add(g.heart[0], g.heart[1], 100, `${g.name} · ${t("loot")}`, { href: token(`loot-${i}`) });
		if (r.ctrl != null) add(g.heart[0], g.heart[1] + 95, 80, `${g.name} · ${t("Company control")}`, { href: token(`governor-${PRES_REGION[r.ctrl]}`) });
		if (r.ship) add(g.heart[0] + 100, g.heart[1], 80, `${g.name} · ${t("ship")}`, { href: token("company-ship") });
	});
	const { head, tail } = v.elephant;
	// Invasion: on the border, between the two regions. Rebellion: in the region, beside its tower stack.
	const [tx, ty] = REGIONS[tail].centre;
	const invading = head != null && head !== tail;
	const [hx, hy] = invading ? REGIONS[head].centre : [tx, ty];
	const [ex, ey] = invading ? [(tx + hx) / 2, (ty + hy) / 2] : [tx + (tx > REGIONS[tail].tower[0] ? 150 : -150), ty];
	// Face the invaded region (screen y grows downwards); a looming rebellion faces west.
	const heading = invading ? (Math.round(Math.atan2(ty - hy, hx - tx) / (Math.PI / 4)) + 8) % 8 : 4;
	add(ex, ey, 170, `${t("Elephant")}: ${REGIONS[tail].name} → ${head == null ? t("looming Rebellion") : REGIONS[head].name}`, { href: elephant(heading) });

	// Armies.
	ARMIES.forEach((g, a) => {
		const army = { ...v.armies[a], officers: v.armies[a].officers.map((piece) => [...piece]) };
		const selected = v.defence_ask?.army === a ? v.defence_ask.selected ?? [] : [];
		for (const unit of selected) {
			if (unit === "regiment") { army.regiments--; army.exhausted_regiments++; }
			else if (unit.officer != null) {
				const officer = army.officers.find(([seat, spent]) => seat === unit.officer && !spent);
				if (officer) officer[1] = true;
			}
		}
		const rows = { active: [], exhausted: [] };
		if (army.commander != null) family(army.commander, ...g.commander, 90, `${g.name} · ${t("commander")}`);
		army.officers.forEach(([seat, spent]) => rows[spent ? "exhausted" : "active"].push({ seat, title: t("officer") }));
		const regs = (n, row) => n && rows[row].push({ href: token("regiment"), count: n, title: t("regiments") });
		regs(army.regiments, "active");
		regs(army.exhausted_regiments, "exhausted");
		for (const row of ["active", "exhausted"]) {
			rows[row].forEach((p, i) => {
				const [x, y] = slot(g[row], i, 80);
				if (p.seat != null) family(p.seat, x, y, 70, `${g.name} · ${p.title}`);
				else add(x, y, 70, `${g.name} · ${p.title}: ${p.count}`, p);
			});
		}
		let waiting = 0;
		v.ally_active.forEach((state, i) => {
			if (ALLY_ARMY[i] !== a) return;
			if (selected.some((unit) => unit.ally === i)) state = 2;
			if (state === 0) add(g.allyBox[0] - 50 * waiting++, g.allyBox[1], 80, `${g.name} · ${t("ally")}`, { href: token(`ally-${i}`), key: `ally:${i}` });
			else add(...slot(g[state === 1 ? "active" : "exhausted"], rows[state === 1 ? "active" : "exhausted"].length + i % 3, 80), 70, `${g.name} · ${t("ally")}`, { href: token(`ally-${i}`), faded: state === 2, key: `ally:${i}` });
		});
	});

	// Ships at sea: Company, extra, then shipyard ships.
	ZONES.forEach((z, zi) => {
		const ships = [
			...Array(v.company_ships[zi]).fill({ href: token("company-ship"), title: t("Company ship") }),
			...Array(v.extra_ships[zi]).fill({ href: token("extra-ship"), title: t("extra ship") }),
			...v.ships.flatMap((s, i) => (s.loc.zone === zi ? [{ href: (s.fatigued ? tokenBack : token)(`ship-${i}`), title: t("ship"), rot: upsideDown.has(`ship-${i}`) ? 180 : 0 }] : [])),
		];
		if (zi === 3 && !chinaOpen.value) return;
		ships.forEach((s, k) => add(z.ships[0] + (k % z.cols) * z.step, z.ships[1] + Math.floor(k / z.cols) * z.step, z.size, `${z.name} · ${s.title}`, s));
	});

	// Tracks.
	v.players.forEach((p, seat) => {
		// Above 20 the marker flips to its +20 side and goes round the track again.
		const overTwenty = p.vp > 20;
		const [x, y] = p.vp < 0 ? VP_NEGATIVE[clamp(-p.vp - 1, 0, 2)] : VP[overTwenty ? Math.min(p.vp - 20, 20) : p.vp];
		const marker = overTwenty ? { href: vpMarker(seat) } : { fill: seatColours[seat], disc: true };
		add(x + (seat - 2.5) * 12, y + (seat % 2 ? 12 : -12), 56, `${props.playerName(seat)} · ${t("Victory points")}: ${p.vp}`, marker);
	});
	const pawnAt = (name, [x, y], title) => add(x, y, 70, title, { href: pawn(name) });
	pawnAt("red", BALANCE[clamp(v.balance, 0, 40)], `${t("Balance")}: ${v.balance}`);
	// Each firm's dividend cube (on the lower part of the space, spread per seat, drawn over the balance pawn's base) records its total dividends on the Balance track (rulebook p.43).
	v.firms.forEach((f, seat) => {
		if (f?.dividend == null) return;
		const [x, y] = BALANCE[clamp(f.dividend, 0, 40)];
		add(x + (seat - 2.5) * 12, y + 24, 30, `${props.playerName(seat)} · ${t("Firm dividends")}: £${f.dividend}`, { fill: seatColours[seat] });
	});
	pawnAt("red", STANDING[clamp(v.standing, 0, 7)], t("Standing"));
	pawnAt("red", DEBT[clamp(v.debt, 0, 8)], `${t("Debt")}: ${v.debt}`);
	pawnAt("black", TURN[clamp(v.turn - 1, 0, 7)], `${t("Turn")}: ${v.turn}`);
	pawnAt("black", VOTE[10 - clamp(v.vote.support, -10, 10)], `${t("Vote support")}: ${v.vote.support}`);
	if (RIBBON[PHASE_RIBBON[v.phase]]) pawnAt("silver", RIBBON[PHASE_RIBBON[v.phase]], `${t("Phase")}: ${v.phase}`);
	v.power_pos.forEach((pos, i) => add(POWER[pos][0] + (i - 1.5) * 14, POWER[pos][1] + (i - 1.5) * 14, 80, t("Power"), { href: token(POWER_TOKENS[i]) }));

	// London display: real cards show their art; facedown blackmail cards (250+) show their back;
	// 255 is an emptied fixed display slot (after a card is taken/discarded).
	(v.display ?? []).forEach((id, i) => {
		if (typeof id !== "number" || id === 255) return;
		add(DISPLAY_SLOTS[i][0] + 220, DISPLAY_SLOTS[i][1] + 250, 440,
			id < 30 ? londonCardName(id) : t("Facedown blackmail card"), { href: id < 30 ? londonCard(id) : back("blackmail"), card: true });
	});
	return out;
});

// The name of each lit sea area, drawn in it, so the three areas read apart.
const zoneLabels = computed(() => hits.value.filter((h) => h.zone && (isTarget(h.key) || isPreview(h.key))).map((h) => {
	const z = ZONES[Number(h.key.slice(5))];
	return { key: h.key, text: h.name, at: z.label ?? [CHINA_PANEL[0] + CHINA_PANEL[2] / 2, CHINA_PANEL[1] + 100] };
}));
// What a click does, printed on the lit place (App targetTexts); a sea zone already carries its name, so the text goes under it.
const hitTexts = computed(() => {
	const seen = new Set();
	return hits.value.filter((h) => props.texts.has(h.key) && isTarget(h.key) && !seen.has(h.key) && !h.key.startsWith("ally:") && seen.add(h.key)).map((h) => {
		const points = h.poly?.split(" ").map((p) => p.split(",").map(Number));
		const zone = h.zone && zoneLabels.value.find((z) => z.key === h.key);
		const at = zone ? [zone.at[0], zone.at[1] + 56] : h.rect ? [h.rect[0] + h.rect[2] / 2, h.rect[1] + h.rect[3] / 2]
			: h.ellipse ?? [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / points.length);
		return { key: h.key, text: props.texts.get(h.key), x: at[0], y: at[1] };
	});
});
const hits = computed(() => {
	const v = props.view;
	const out = [];
	REGIONS.forEach((g, i) => out.push({ key: `region:${i}`, name: g.name, poly: g.poly.map((p) => p.join(",")).join(" ") }));
	// ~40px on screen at the default zoom: the printed oval is smaller than a fingertip.
	ORDERS.forEach((o, i) => out.push({ key: `order:${i}`, name: o.id, ellipse: [...o.at, 100, 100] }));
	EXCHANGE.forEach(([x, y], i) => out.push({ key: `exchange:${i}`, name: exchangeName(i), ellipse: [x, y, 72, 66] }));
	PRIZES.forEach((r, i) => out.push({ key: `prize:${i}`, name: prizeName(i), rect: r }));
	marks.value.filter((m) => m.key).forEach((m, i) => out.push({ key: m.key, id: `m${i}`, name: m.title, rect: [m.x - 80, m.y - 80, 160, 160] }));
	ZONES.forEach((z, i) => (i < 3 || chinaOpen.value) && out.push({ key: `zone:${i}`, name: z.name, rect: z.rect, rx: 26, poly: z.poly?.map((p) => p.join(",")).join(" "), zone: true }));
	ARMIES.forEach((a, i) => out.push({ key: `army:${i}`, name: a.name, rect: a.box }));
	OFFICES.forEach((o, i) => {
		out.push({ key: `office:${i}`, name: officeName(i), rect: o.box ?? [o.seat[0] - 60, o.seat[1] - 60, 120, 120] });
	});
	// The Writers box beside each Presidency's coin stack.
	[4, 5, 6].forEach((i) => out.push({ key: `writers:${i - 4}`, name: `${OFFICES[i].name.replace(/^President of /, "")} ${t("Writers box")}`, rect: [OFFICES[i].writers[0] - 40, 1990, 200, 190], rx: 20 }));
	keysWith("spend:").forEach((key) => out.push({ key, name: officeName(Number(key.slice(6))), rect: OFFICES[Number(key.slice(6))].box, rx: 20 }));
	vacantOffices(v).forEach(([i, k]) => out.push({ key: `office:${i}`, id: `vacant${i}`, name: officeName(i), rect: [...slotOrigin(k), 120, 120] }));
	(v.display ?? []).forEach((id, i) => {
		if (typeof id !== "number" || !(id < 30 || (id >= 250 && id < 255))) return;
		const real = id < 30;
		out.push({ key: `london:${id}`, name: real ? londonCardName(id) : t("Facedown blackmail card"), rect: DISPLAY_SLOTS[i], peek: real ? londonCard(id) : null });
	});
	return out;
});
</script>

<template>
	<section ref="section" class="boardSection" :aria-label="t('Board')">
		<div class="mapScroll" :class="{ zoomed: zoom > 100 }" @pointerdown="panStart" @pointermove="panMove" @pointerup="panEnd" @pointerleave="panEnd">
			<svg ref="svg" class="board" :viewBox="VIEWBOX" :class="{ fit: zoom <= 100 }" :style="{ width: zoom + '%' }" role="group" :aria-label="t('John Company board')">
				<defs>
					<!-- Thin dark rim (dilated alpha) plus a soft drop shadow, so small pieces stand out from the board art. -->
					<filter id="pieceEdge" x="-20%" y="-20%" width="140%" height="150%" color-interpolation-filters="sRGB">
						<feMorphology in="SourceAlpha" operator="dilate" radius="2.5" result="rim" />
						<feFlood flood-color="#1b1b1b" result="ink" />
						<feComposite in="ink" in2="rim" operator="in" result="edge" />
						<feGaussianBlur in="rim" stdDeviation="4" result="soft" />
						<feOffset in="soft" dx="3" dy="5" result="shadow" />
						<feFlood flood-color="#000" flood-opacity=".45" />
						<feComposite in2="shadow" operator="in" result="shade" />
						<feMerge><feMergeNode in="shade" /><feMergeNode in="edge" /><feMergeNode in="SourceGraphic" /></feMerge>
					</filter>
				</defs>
				<image :href="boardURL" width="4902" height="2481" />
				<g v-if="chinaOpen" class="china">
					<rect :x="CHINA_PANEL[0]" :y="CHINA_PANEL[1]" :width="CHINA_PANEL[2]" :height="CHINA_PANEL[3]" rx="26" />
					<text :x="CHINA_PANEL[0] + CHINA_PANEL[2] / 2" :y="CHINA_PANEL[1] + 30">{{ t("China") }}</text>
				</g>
				<g v-for="(m, i) in marks" :key="i" :opacity="m.faded ? 0.5 : 1" :filter="m.text || m.card ? undefined : 'url(#pieceEdge)'">
					<title>{{ m.title }}</title>
					<text v-if="m.text" :x="m.x" :y="m.y" class="num big">{{ m.text }}</text>
					<template v-else>
						<image v-if="m.href" :href="m.href" :x="m.x - m.s / 2" :y="m.y - m.s / 2" :width="m.s" :height="m.s" preserveAspectRatio="xMidYMid meet"
							:transform="m.rot ? `rotate(${m.rot} ${m.x} ${m.y})` : undefined" />
						<circle v-else-if="m.disc" :cx="m.x" :cy="m.y" :r="m.s / 2 - 3" :fill="m.fill" class="vpDisc" />
						<rect v-else :x="m.x - m.s / 2" :y="m.y - m.s / 2" :width="m.s" :height="m.s" :fill="m.fill" class="cube" />
						<text v-if="m.count > 1" :x="m.x + m.s / 2" :y="m.y + m.s / 2" class="num">×{{ m.count }}</text>
					</template>
				</g>
				<template v-for="h in hits" :key="h.id ?? h.key">
					<polygon v-if="h.poly" :points="h.poly" :class="h.zone ? ['zone', 'zone' + h.key.slice(5)] : []" v-bind="hit(h.key, h.name)"><title>{{ h.name }}</title></polygon>
					<ellipse v-else-if="h.ellipse" :cx="h.ellipse[0]" :cy="h.ellipse[1]" :rx="h.ellipse[2]" :ry="h.ellipse[3]" v-bind="hit(h.key, h.name)"><title>{{ h.name }}</title></ellipse>
					<rect v-else :x="h.rect[0]" :y="h.rect[1]" :width="h.rect[2]" :height="h.rect[3]" :rx="h.rx" v-bind="hit(h.key, h.name, !!h.peek)"
						@mouseenter="peek = h.peek ?? null" @mouseleave="peek = null" @focusin="peek = h.peek ?? null" @focusout="peek = null"><title>{{ h.name }}</title></rect>
				</template>
				<text v-for="z in zoneLabels" :key="'zl' + z.key" :x="z.at[0]" :y="z.at[1]" class="zoneLabel">{{ z.text }}</text>
				<text v-for="h in hitTexts" :key="'ht' + h.key" :x="h.x" :y="h.y" class="zoneLabel hitText">{{ h.text }}</text>
				<rect v-if="fundBox" class="fundBox" :x="fundBox[0]" :y="fundBox[1]" :width="fundBox[2]" :height="fundBox[3]" rx="20" />
				<circle v-for="k in debtHover" :key="'trail' + k" class="debtTrail" :cx="debtAt(k)[0]" :cy="debtAt(k)[1]" r="50" />
				<circle v-for="n in debtSteps" :key="'debthit' + n" :cx="debtAt(n)[0]" :cy="debtAt(n)[1]" r="52" class="debtStep" v-bind="hit('debt:' + n, t('Company Debt'))"
					@mouseenter="debtHover = n" @mouseleave="debtHover = null" @focus="debtHover = n" @blur="debtHover = null"><title>{{ debtText(n) }}</title></circle>
				<g v-if="debtHover != null" class="bubble" :transform="`translate(${debtAt(debtHover)[0]} ${debtAt(debtHover)[1] - 100})`">
					<rect x="-170" y="-34" width="340" height="68" rx="34" /><text y="2">{{ debtText(debtHover) }}</text>
				</g>
				<g v-for="c in chips" :key="c.key" class="chip" :class="{ historyGlow: isGlow(c.key), previewTarget: !isTarget(c.key) && isPreview(c.key) }" :role="isTarget(c.key) ? 'button' : undefined" :tabindex="isTarget(c.key) ? 0 : undefined" :aria-label="isTarget(c.key) ? c.label || undefined : undefined"
					v-on="isTarget(c.key) ? { click: (event) => pick(c.key, event.currentTarget), keydown: (event) => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); pick(c.key, event.currentTarget); } } } : {}">
					<title>{{ c.label }}</title>
					<circle :cx="c.x" :cy="c.y" r="52" /><text :x="c.x" :y="c.y">£{{ c.n }}</text>
					<text v-if="texts.get(c.key)" :x="c.x" :y="c.y + 80" class="chipPrice">{{ texts.get(c.key) }}</text>
				</g>
			</svg>
		</div>
		<div v-if="pop" ref="popEl" class="spendPop" role="group" :style="pop" :aria-label="t('Amount')" @keydown.esc.stop.prevent="closeSpend()">
			<AmountPicker :amounts="spendAmounts" :label="(n) => shortOption(spendChoice(n).option, playerName, view.decision.kind, view).text" :disabled="disabled" @choose="closeSpend(); emit('choose', spendChoice($event).option)" />
			<button type="button" class="actionsLineButton" @click="closeSpend()">{{ t("Cancel") }}</button>
		</div>
		<img v-if="peek" class="peek" :src="peek" alt="" />
	</section>
</template>

<style scoped>
.boardSection { position: relative; }
.mapScroll { overflow: auto; --board-max: max(320px, calc(100dvh - var(--menu-height, 66px) - 8px)); max-height: var(--board-max); padding-top: 30px; } /* room for buildings and flags drawn past the top edge */
.board { overflow: visible; }
.mapScroll.zoomed { cursor: grab; }
.mapScroll.panning { cursor: grabbing; user-select: none; }
.board { display: block; max-width: none; height: auto; margin: 0 auto; }
/* Fit: width 100% but never taller than the window; what stacks above pushes the board down and never shrinks it, so the whole board shows (letterboxed, centred); zoomed in, it scrolls. */
.board.fit { max-height: calc(var(--board-max) - 30px); } /* scroll box height minus its 30px top padding */
.china rect { fill: #9db8c0; fill-opacity: .28; stroke: #5f8794; stroke-width: 5; }
.china text { fill: #4a6f7d; font: bold 30px Georgia, serif; letter-spacing: 6px; text-anchor: middle; text-transform: uppercase; }
.cube { stroke: #fff; stroke-width: 4; }
.vpDisc { stroke: #222; stroke-width: 5; }
.num { fill: #fff; font: bold 34px Arial, sans-serif; text-anchor: end; paint-order: stroke; stroke: #000c; stroke-width: 8px; pointer-events: none; }
.num.big { font-size: 44px; text-anchor: middle; dominant-baseline: central; }
.hit { fill: #fff; fill-opacity: 0; stroke: none; pointer-events: none; }
.hit.peekable { pointer-events: all; }
.peek { position: fixed; right: 12px; top: 80px; z-index: 30; height: min(60dvh, 480px); border: 2px solid #252219; border-radius: 6px; box-shadow: 0 4px 16px #0008; pointer-events: none; }
/* Highlight, don't cover: faint tint, soft rounded outline, glow. */
.hit.legalTarget { fill: #ffe14a; fill-opacity: .14; stroke: #e0a800; stroke-width: 6; stroke-linejoin: round; cursor: pointer; pointer-events: all; filter: drop-shadow(0 0 10px #ffd34a); }
/* Each sea area is its own tinted shape: solid outline, no dashes, so the areas read apart from each other and from the land. */
.hit.zone.legalTarget { fill-opacity: .22; stroke-width: 8; }
.hit.zone0.legalTarget { fill: #3a9bff; stroke: #1b6cc4; } .hit.zone1.legalTarget { fill: #37c28a; stroke: #14805a; } .hit.zone2.legalTarget { fill: #c77dff; stroke: #8a3fc4; }
.chip text.chipPrice { font-size: 30px; paint-order: stroke; stroke: #fff; stroke-width: 8px; }
.zoneLabel.hitText { font-size: 40px; }
.zoneLabel { fill: #14355a; font: bold 56px Arial, sans-serif; text-anchor: middle; paint-order: stroke; stroke: #fff; stroke-width: 10px; pointer-events: none; }
/* Read-only off-turn highlights: a cooler tint/outline, never clickable. */
.hit.previewTarget { fill: #6ec6ff; fill-opacity: .16; stroke: #1f78b4; stroke-width: 6; stroke-dasharray: 20 12; stroke-linejoin: round; pointer-events: none; filter: drop-shadow(0 0 10px #6ec6ff); }
.hit.zone.previewTarget { fill-opacity: .2; stroke-width: 8; }
.hit.peekable.previewTarget { pointer-events: all; cursor: default; }
.hit.selected { fill: #3fae5a; fill-opacity: .25; stroke: #14702c; stroke-width: 6; stroke-dasharray: 24 12; pointer-events: all; }
.hit.legalTarget.selected { fill-opacity: .3; }
.hit.historyGlow { fill: #ffe14a; fill-opacity: .18; stroke: #ffd700; stroke-width: 8; stroke-linejoin: round; pointer-events: none; filter: drop-shadow(0 0 12px #ffd700); animation: historyGlow 0.6s infinite alternate; }
.hit.zone.historyGlow { fill-opacity: .28; stroke: #ffd700; }
.chip.historyGlow { animation: historyGlow 0.6s infinite alternate; }
@keyframes historyGlow { to { opacity: .3; } }
.fundBox { fill: #ffe14a; fill-opacity: .12; stroke: #e0a800; stroke-width: 6; stroke-dasharray: 24 12; pointer-events: none; }
.chip { cursor: pointer; transform-box: fill-box; transform-origin: center; transition: transform .1s; }
.chip.previewTarget { cursor: default; pointer-events: none; }
.chip.previewTarget circle { stroke: #1f78b4; stroke-dasharray: 14 10; }
.chip circle { fill: #fff; stroke: #222; stroke-width: 4; filter: drop-shadow(0 6px 6px #0007); }
.chip text { fill: #222; font: bold 48px Arial, sans-serif; text-anchor: middle; dominant-baseline: central; pointer-events: none; }
.chip:hover, .chip:focus { transform: scale(1.2); }
.chip:hover circle, .chip:focus circle { fill: #fff2a8; stroke: #b07800; stroke-width: 8; }
.chip:focus-visible { outline: 3px solid #16649a; outline-offset: 2px; }
.hit.debtStep { fill-opacity: .5; stroke-width: 9; stroke: #d98c00; animation: debtPulse 1.2s ease-in-out infinite; }
@keyframes debtPulse { 50% { fill-opacity: .8; filter: drop-shadow(0 0 22px #ff9d00); } }
.debtTrail { fill: #ffe14a; fill-opacity: .55; stroke: #b07800; stroke-width: 5; pointer-events: none; }
.bubble { pointer-events: none; }
.bubble rect { fill: #fff; stroke: #222; stroke-width: 4; filter: drop-shadow(0 6px 6px #0007); }
.bubble text { fill: #222; font: bold 40px Arial, sans-serif; text-anchor: middle; dominant-baseline: central; }
.spendPop { position: absolute; z-index: 20; transform: translate(-50%, calc(-100% - 14px)); display: flex; gap: 8px; align-items: center; padding: 10px; background: #fff; color: #222; border: 1px solid #888; border-radius: 6px; box-shadow: 0 4px 14px #0005; }
.hit.legalTarget:hover, .hit.legalTarget:focus { fill-opacity: .3; stroke: #fff2a8; filter: drop-shadow(0 0 18px #ffb000); }
.hit.peekable:focus-visible { outline: 3px solid #16649a; outline-offset: 2px; }
</style>
