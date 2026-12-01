<script setup>
/**
 * Card artwork, ported from the boardgamefiesta GWT card.component
 * (GPL-3.0, Tom Wetjens). Cattle cards 80x115, objective cards use the same
 * frame; SIMMENTAL art lives under row2/cards.
 */
import { computed, onBeforeUnmount, ref } from "vue"
import { isCattleCard } from "../js/ROWcore"

const props = defineProps({
	card: { type: Object, required: true },
	points: { type: Boolean, default: true },
	small: { type: Boolean, default: false },
	/** Hover grows the card to twice its size, out of the way of clipping containers. */
	zoom: { type: Boolean, default: false },
})

const img = computed(() => {
	const card = props.card
	if (isCattleCard(card)) {
		if (card.type === "SIMMENTAL") return `/static/ROW/images/row2/cards/simmental${card.value}.jpg`
		return `/static/ROW/images/row/cards/${card.type.toLowerCase()}.jpg`
	}
	const id = card.id
	if (id.startsWith("GAIN2_")) return `/static/ROW/images/row/cards/2_${id.slice(6).toLowerCase()}.jpg`
	return `/static/ROW/images/row/cards/${id.toLowerCase()}.jpg`
})

const points = computed(() => (isCattleCard(props.card) ? props.card.points : 0))

// ---- hover zoom ----
const zoomed = ref(false)
const zoomAt = ref({ left: 0, top: 0 })
let hoverTimer = null

function enterZoom(event) {
	if (!props.zoom) return
	clearTimeout(hoverTimer)
	const rect = event.currentTarget.getBoundingClientRect()
	hoverTimer = setTimeout(() => {
		// Twice the card, centred on it and kept inside the window.
		const width = rect.width * 2, height = rect.height * 2
		zoomAt.value = {
			left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2)),
			top: Math.max(8, Math.min(window.innerHeight - height - 8, rect.top + rect.height / 2 - height / 2)),
			width,
			height,
		}
		zoomed.value = true
	}, 200)
}
function leaveZoom() {
	clearTimeout(hoverTimer)
	zoomed.value = false
}
onBeforeUnmount(() => clearTimeout(hoverTimer))
</script>

<template>
	<div class="gwtCard" :class="{ small }" :title="isCattleCard(card) ? `${card.type} v${card.value}` : card.id" @mouseenter="enterZoom" @mouseleave="leaveZoom">
		<img :src="img" alt="" draggable="false" />
		<span v-if="points && points > 0" class="cardPoints">{{ points }}</span>
		<slot />
		<Teleport to="body">
			<Transition name="cardZoom">
				<div v-if="zoomed" class="cardZoom" :style="{ left: zoomAt.left + 'px', top: zoomAt.top + 'px', width: zoomAt.width + 'px', height: zoomAt.height + 'px' }">
					<img :src="img" alt="" />
					<span v-if="points && points > 0" class="cardPoints">{{ points }}</span>
				</div>
			</Transition>
		</Teleport>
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

.cardZoom {
	position: fixed;
	z-index: 30;
	border: 1px solid #ffffff;
	border-radius: 8px;
	box-shadow: 0 6px 18px rgb(0, 0, 0, 0.55);
	pointer-events: none;
}
.cardZoom img { width: 100%; height: 100%; border-radius: 7px; display: block; }
.cardZoom .cardPoints { left: 28px; top: 140px; font-size: 22px; }
.cardZoom-enter-active, .cardZoom-leave-active { transition: transform 150ms ease-out, opacity 150ms ease-out; }
.cardZoom-enter-from, .cardZoom-leave-to { transform: scale(0.5); opacity: 0; }
</style>
