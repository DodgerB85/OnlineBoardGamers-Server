<script setup>
/** Icon tokens built by ROWview.historyActionTokens; shared by the history panel and the replay bar. */
import HistorySaleCard from "./HistorySaleCard.vue"

defineProps({ tokens: { type: Array, required: true } })
</script>

<template>
	<template v-for="(part, j) in tokens" :key="j">
		<HistorySaleCard v-if="part.saleCard" :card="part.saleCard" :value="part.value" :counted="part.counted" />
		<img v-else-if="part.img" :class="part.cls" :src="part.img" alt="" />
		<svg v-else-if="part.crop" class="historyCrop" :viewBox="`${part.crop.rect.x} ${part.crop.rect.y} ${part.crop.rect.w} ${part.crop.rect.h}`" :style="{ aspectRatio: `${part.crop.rect.w} / ${part.crop.rect.h}` }"><title>{{ part.title }}</title><image :href="part.crop.href" :width="part.crop.width" :height="part.crop.height" /></svg>
		<span v-else-if="part.chip" class="historyChip" :style="part.style">{{ part.chip }}</span>
		<span v-else-if="part.disc" class="historyDisc" :style="{ backgroundColor: part.colour }"></span>
		<span v-else :class="part.cls">{{ part.text }}</span>
	</template>
</template>

<style scoped>
.historyCrop { height: 32px; width: auto; border: 1px solid #5b7f9c; border-radius: 3px; vertical-align: middle; }
.historyChip { padding: 0 5px; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyImg { height: 22px; width: auto; max-width: 36px; object-fit: contain; vertical-align: middle; filter: drop-shadow(0 0 1px #000); }
.historyCardImg { height: 34px; width: auto; border: 1px solid #555; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyTileImg { height: 45px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyWorkerImg { height: 45px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyLocationImg { height: 48px; width: auto; max-width: 93px; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyDisc {
	width: 20px;
	height: 20px;
	flex: none;
	border: 2px solid #222;
	border-radius: 50%;
	box-sizing: border-box;
	box-shadow: inset 0 0 0 3px rgba(255, 255, 255, 0.55);
}
.historyText { font-size: 14px; line-height: 1; }
.historyCount { font-size: 16px; font-weight: bold; }
.historyArrow { font-size: 22px; font-weight: bold; color: #333; }
.historyCross { font-size: 18px; font-weight: bold; color: #a31515; }
.historyBranchlet { font-size: 22px; line-height: 1; color: #2e7d32; }
.historyActionLabel { font-size: 14px; font-weight: bold; }
.historyLoc {
	padding: 0 6px;
	border: 1px solid #5b7f9c;
	border-radius: 3px;
	background: #fff;
	font-size: 13px;
	font-weight: bold;
	line-height: 21px;
	white-space: nowrap;
}
.historyUnlock { font-size: 13px; font-weight: bold; line-height: 1.2; text-align: left; }
.historySpace { padding: 0 5px; border: 1px solid #777; border-radius: 3px; background: #f4efe0; font-size: 14px; font-weight: bold; line-height: 20px; }
.historyGain { font-size: 14px; font-weight: bold; color: #1b6e20; }
.historyLoss { font-size: 14px; font-weight: bold; color: #a31515; }
.historySaleLabel { font-size: 13px; font-weight: bold; color: #444; }
.historySaleTotal { font-size: 15px; font-weight: bold; color: #0a6c0a; }
</style>
