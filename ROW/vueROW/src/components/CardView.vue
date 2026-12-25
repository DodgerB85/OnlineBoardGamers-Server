<script setup>
/**
 * Card artwork, ported from the boardgamefiesta GWT card.component
 * (GPL-3.0, Tom Wetjens). Cattle cards 80x115, objective cards use the same
 * frame; SIMMENTAL art lives under row2/cards.
 */
import { computed, watch } from "vue"
import { isCattleCard } from "../js/ROWcore"
import { useZoomPreview } from "../js/ROWzoom"
import { cardImage } from "../js/ROWview"
import ZoomOverlay from "./ZoomOverlay.vue"

const props = defineProps({
	card: { type: Object, required: true },
	points: { type: Boolean, default: true },
	small: { type: Boolean, default: false },
	/** Hover grows the card to twice its size, out of the way of clipping containers. */
	zoom: { type: Boolean, default: false },
	/** A clickable card still needs its click, so it can opt out of the pin-on-tap. */
	pin: { type: Boolean, default: true },
	/** Expose the card as a keyboard button; the parent's click handler does the action. */
	clickable: { type: Boolean, default: false },
	/** Accessible name for a clickable card. */
	label: { type: String, default: "" },
})

const img = computed(() => cardImage(props.card))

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
function activate(event) {
	if (!props.clickable) return
	event.currentTarget.click()
}
const accessibleLabel = computed(() => (props.clickable ? props.label || props.card?.id || props.card?.type || "" : undefined))
</script>

<template>
	<div class="gwtCard" :class="{ small }" :role="clickable ? 'button' : undefined" :tabindex="clickable ? 0 : undefined" :aria-label="accessibleLabel" :title="card ? (isCattleCard(card) ? `${card.type} v${card.value}` : card.id) : ''" @mouseenter="hoverZoom" @mouseleave="leaveZoom" @pointerup="tapZoom" @keydown.enter.prevent="activate" @keydown.space.prevent="activate">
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
.gwtCard[role="button"] { cursor: pointer; }
.gwtCard:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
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
