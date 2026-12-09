<script setup>
/**
 * Card artwork, ported from the boardgamefiesta GWT card.component
 * (GPL-3.0, Tom Wetjens). Cattle cards 80x115, objective cards use the same
 * frame; SIMMENTAL art lives under row2/cards.
 */
import { computed, watch } from "vue"
import { isCattleCard } from "../js/ROWcore"
import { useZoomPreview } from "../js/ROWzoom"
import ZoomOverlay from "./ZoomOverlay.vue"

const props = defineProps({
	card: { type: Object, required: true },
	points: { type: Boolean, default: true },
	small: { type: Boolean, default: false },
	/** Hover grows the card to twice its size, out of the way of clipping containers. */
	zoom: { type: Boolean, default: false },
	/** A clickable card still needs its click, so it can opt out of the pin-on-tap. */
	pin: { type: Boolean, default: true },
})

const img = computed(() => {
	const card = props.card
	if (!card) return ""
	if (isCattleCard(card)) {
		if (card.type === "SIMMENTAL") return `/static/ROW/images/row2/cards/simmental${card.value}.jpg`
		return `/static/ROW/images/row/cards/${card.type.toLowerCase()}.jpg`
	}
	const id = card.id
	if (id.startsWith("GAIN2_")) return `/static/ROW/images/row/cards/2_${id.slice(6).toLowerCase()}.jpg`
	return `/static/ROW/images/row/cards/${id.toLowerCase()}.jpg`
})

const points = computed(() => (props.card && isCattleCard(props.card) ? props.card.points : 0))

// ---- hover zoom ----
const { zoom: zoomed, enterZoom, leaveZoom, pinZoom, closeZoom } = useZoomPreview()
// A list keyed by index reuses this component for a different card after a buy
// or discard; the old zoom must not stay pinned over the new artwork.
watch(() => props.card, closeZoom)
// The prop gates both previews: a card with an action on tap keeps its tap.
function hoverZoom(event) {
	if (props.zoom && props.card) enterZoom(event)
}
function tapZoom(event) {
	if (props.zoom && props.card && props.pin) pinZoom(event)
}
</script>

<template>
	<div class="gwtCard" :class="{ small }" :title="card ? (isCattleCard(card) ? `${card.type} v${card.value}` : card.id) : ''" @mouseenter="hoverZoom" @mouseleave="leaveZoom" @pointerup="tapZoom">
		<img v-if="img" :src="img" alt="" draggable="false" />
		<span v-if="points && points > 0" class="cardPoints">{{ points }}</span>
		<slot />
		<ZoomOverlay :zoom="zoomed" :img="img" @close="closeZoom">
			<span v-if="points && points > 0" class="zoomPoints">{{ points }}</span>
		</ZoomOverlay>
	</div>
</template>

<style scoped>
.gwtCard {
	position: relative;
	width: 80px;
	height: 115px;
	border: 1px solid #ffffff;
	border-radius: 5px;
	background-size: cover;
	background-position: center;
	display: block;
	flex: none;
}
.gwtCard.small { width: 40px; height: 58px; border-width: 1px; }
.gwtCard img {
	width: 100%;
	height: 100%;
	border-radius: 4px;
	object-fit: cover;
	pointer-events: none;
	display: block;
}
.cardPoints {
	position: absolute;
	left: 14px;
	top: 70px;
	color: white;
	font-size: 11px;
	font-weight: bold;
	text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000;
	pointer-events: none;
}
.gwtCard.small .cardPoints { left: 7px; top: 35px; font-size: 8px; }
/* The card's points badge, drawn on the enlarged copy. */
.zoomPoints { position: absolute; left: 28px; top: 140px; color: white; font-size: 22px; font-weight: bold; text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000; pointer-events: none; }
</style>
