<script setup>
/** A card sold at Kansas City, with its breeding value beside it; hover zooms the artwork. */
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { cardImage, locationLabel } from "../js/ROWview"
import { useZoomPreview } from "../js/ROWzoom"
import ZoomOverlay from "./ZoomOverlay.vue"

const props = defineProps({
	card: { type: Object, required: true },
	value: { type: Number, default: null },
	counted: { type: Boolean, default: true },
})

const { t } = useI18n()
const img = computed(() => cardImage(props.card))
const name = computed(() => locationLabel(props.card.type || props.card.id || ""))
const title = computed(() => {
	const base = props.value == null ? name.value : `${name.value} — ${t("row.history.cardValue", { value: props.value })}`
	return props.counted ? base : `${base} (${t("row.history.duplicateType")})`
})
const { zoom, enterZoom, leaveZoom, pinZoom, closeZoom } = useZoomPreview(4)
</script>

<template>
	<span class="saleCardWrap" :class="{ uncounted: !counted }" :title="title" @click.stop>
		<img class="saleCardImg" :src="img" alt="" draggable="false" @mouseenter="enterZoom($event, card)" @mouseleave="leaveZoom" @pointerup.stop="pinZoom($event, card)" />
		<b v-if="value != null" class="saleCardValue">{{ value }}</b>
		<ZoomOverlay :zoom="zoom" :img="img" on-top @close="closeZoom">
			<b v-if="value != null" class="zoomSaleValue">{{ value }}</b>
		</ZoomOverlay>
	</span>
</template>

<style scoped>
.saleCardWrap { position: relative; display: inline-flex; align-items: center; gap: 2px; vertical-align: middle; cursor: zoom-in; }
.saleCardImg { height: 34px; width: auto; border: 1px solid #555; border-radius: 2px; display: block; }
.saleCardWrap.uncounted .saleCardImg { opacity: 0.45; }
.saleCardValue { font-size: 13px; font-weight: bold; color: #0a6c0a; }
.saleCardWrap.uncounted .saleCardValue { color: #777; text-decoration: line-through; }
.zoomSaleValue { position: absolute; right: 3px; top: 2px; padding: 0 4px; border-radius: 3px; background: rgb(0, 0, 0, 0.65); color: #fff; font-size: 22px; font-weight: bold; pointer-events: none; }
</style>
