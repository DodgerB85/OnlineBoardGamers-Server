<script setup>
import { computed } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as funcs from "../js/DDLfuncs.js"
import * as view from "../js/DDLview.js"
import * as controller from "../js/DDLcontroller.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import { useI18n } from "vue-i18n"
const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

defineProps({
	minimiseInfoForMainScreen: { type: Boolean, default: false },
})

function isCurrent(index) {
	return store.gameflow.turnOrder[0] === index
}

function displayName(player) {
	return player.displayName === rf.BOT_NAME ? player.name : player.displayName
}

function groupedGoods(player) {
	const counts = {}
	for (const good of player.goods) counts[good] = (counts[good] || 0) + 1
	return Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }))
}

function groupedGear(player) {
	const counts = {}
	for (const gear of player.gear) if (gear) counts[gear] = (counts[gear] || 0) + 1
	return Object.entries(counts).map(([key, count]) => ({ key, count }))
}

const GEAR_SHORT = { cargo: "C", navigator: "N", builder: "B", merchant: "M" }

function cargoText(player) {
	return `${rules.cargoUsed(player)}/${rules.cargoCapacity(player)}`
}

function queueLength(player) {
	return rules.collectQueue(player).length
}

function queueColour(player) {
	return rules.collectQueue(player)[0] ?? -1
}

function statusText(player, idx) {
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) return t("playerTable.finalScore", { score: rules.finalScore(player) })
	if (isCurrent(idx)) return t("common.currentTurn")
	if (player.ship.node) return t("common.waiting")
	return t("common.setup")
}

const activeIndex = computed(() => (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))

function canTradeWith(idx) {
	if (!personal.canPlay()) return false
	if (idx === activeIndex.value) return false
	if (store.gameflow.phase !== rf.PHASE_MAIN || store.gameflow.turnType !== rf.TURN_ACTION || store.gameflow.pendingExplore) return false
	const me = activeIndex.value >= 0 ? store.players[activeIndex.value] : null
	const other = store.players[idx]
	return !!(me?.ship?.node && other?.ship?.node && me.ship.node === other.ship.node && rf.planetByNode(me.ship.node))
}

function tradeWith(idx) {
	controller.openTradeWith(idx)
}
</script>

<template>
	<div id="playerTable" :class="{ minimise: minimiseInfoForMainScreen }">
		<div
			v-for="(player, idx) in store.players"
			:key="idx"
			class="playerCard"
			:class="{ currentPlayer: isCurrent(idx), me: idx === personal.pov, clickable: canTradeWith(idx), historyGlow: store.historyHelpers.player === idx }"
			:style="{ borderLeftColor: personal.getCorrectedColourHex(player.colour) }"
			:role="canTradeWith(idx) ? 'button' : undefined"
			:tabindex="canTradeWith(idx) ? 0 : undefined"
			:title="canTradeWith(idx) ? $t('action.tradeWithPlayers') + ' ' + displayName(player) : undefined"
			@click="canTradeWith(idx) && tradeWith(idx)"
			@keydown.enter.prevent="canTradeWith(idx) && tradeWith(idx)"
			@keydown.space.prevent="canTradeWith(idx) && tradeWith(idx)"
		>
			<span class="colourSwatch" :style="{ backgroundColor: personal.getCorrectedColourHex(player.colour) }"></span>
			<span class="playerName" :style="{ color: personal.getCorrectedColourHex(player.colour) }">{{ displayName(player) }}</span>
			<span v-if="isCurrent(idx)" class="currentMarker" :title="$t('common.currentTurn')" :aria-label="$t('common.currentTurn')">▶</span>
			<span v-if="idx === personal.pov" class="ownMarker" :title="$t('common.player')" :aria-label="$t('common.player')">★</span>
			<span class="playerScore" :title="player.auctionBid ? $t('playerTable.scoreBeforeBid') : $t('playerTable.score')">{{ player.score }}</span>
			<span class="stat energyStats">
				<span v-for="colour in 3" :key="colour" class="energyMini" :title="view.energyLabel(colour - 1) + ': ' + player.energy[colour - 1]" :aria-label="view.energyLabel(colour - 1) + ': ' + player.energy[colour - 1]">
					<span class="iconWrap" :style="{ backgroundColor: rf.ENERGY_HEX[colour - 1] }">
						<img :src="view.energyImage(colour - 1)" alt="" @error="$event.target.style.display = 'none'" />
					</span>
					<span class="statCount">{{ player.energy[colour - 1] }}</span>
				</span>
			</span>
			<span class="stat cargoStat" :title="$t('playerTable.cargoUsed') + ' ' + cargoText(player)">
				<span v-for="good in groupedGoods(player)" :key="good.id" class="goodStack" :title="rf.goodName(good.id) + ' ×' + good.count" :aria-label="rf.goodName(good.id) + ' ×' + good.count">
					<img :src="funcs.goodImage(good.id)" alt="" />
					<b v-if="good.count > 1">{{ good.count }}</b>
				</span>
				<span class="cargoCount">{{ cargoText(player) }}</span>
			</span>
			<span class="stat privilegeStat" :title="$t('playerTable.privilegesLeft') + ': ' + player.privileges" :aria-label="$t('playerTable.privilegesLeft') + ': ' + player.privileges">
				<span class="iconWrap privilegeWrap">
					<img :src="view.privilegeImage()" alt="" @error="$event.target.style.display = 'none'" />
					<span class="iconFallback">P</span>
				</span>
				<span class="statCount">{{ player.privileges }}</span>
			</span>
			<span v-if="queueLength(player)" class="stat queueStat" :title="$t('playerTable.collectQueueTitle') + ': ' + queueLength(player)">
				<span class="iconWrap" :style="{ backgroundColor: rf.ENERGY_HEX[queueColour(player)] }">
					<img :src="view.energyImage(queueColour(player))" alt="" @error="$event.target.style.display = 'none'" />
				</span>
				<span class="statCount">{{ queueLength(player) }}</span>
			</span>
			<span v-if="groupedGear(player).length" class="gearStats">
				<span v-for="gear in groupedGear(player)" :key="gear.key" class="gearMini" :title="view.gearLabel(gear.key) + ' ×' + gear.count" :aria-label="view.gearLabel(gear.key) + ' ×' + gear.count">
					<span class="iconWrap gearWrap">
						<img :src="view.gearImage(gear.key)" alt="" @error="$event.target.style.display = 'none'" />
						<span class="iconFallback">{{ GEAR_SHORT[gear.key] || "?" }}</span>
					</span>
					<b v-if="gear.count > 1">{{ gear.count }}</b>
				</span>
			</span>
			<span v-if="player.auctionBid" class="stat auctionStat" :title="$t('playerTable.auctionBidTitle')">{{ $t("playerTable.bidAmount", { amount: player.auctionBid }) }}</span>
			<span class="status">{{ statusText(player, idx) }}</span>
			<span v-if="canTradeWith(idx)" class="tradeLink" aria-hidden="true">⇄</span>
		</div>
	</div>
</template>

<style scoped>
#playerTable {
	display: flex;
	justify-content: center;
	flex-wrap: wrap;
	gap: 6px;
	padding: 6px;
}
.playerCard {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 5px;
	border: 1px solid #888;
	border-left: 5px solid;
	border-radius: 5px;
	padding: 4px 8px;
	background-color: #eee;
	font-size: 12px;
}
.currentPlayer {
	border-top: 2px solid #2b7a2b;
	border-right: 2px solid #2b7a2b;
	border-bottom: 2px solid #2b7a2b;
	background-color: #dfffe0;
	box-shadow: 0 0 5px rgba(76, 175, 80, 0.7);
}
.me { font-weight: bold; }
.playerCard.clickable { cursor: pointer; }
.playerCard.clickable:hover, .playerCard.clickable:focus-visible { box-shadow: 0 0 0 2px rgba(61, 90, 128, 0.45); }
.colourSwatch { width: 12px; height: 12px; border: 1px solid black; display: inline-block; border-radius: 2px; }
.playerName { font-weight: bold; font-size: 13px; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.currentMarker { font-size: 10px; color: #1d6b1d; }
.ownMarker { font-size: 11px; color: #8a6d00; }
.playerScore { font-weight: bold; font-size: 15px; }
.stat { display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
.energyStats { gap: 4px; }
.energyMini { display: inline-flex; align-items: center; gap: 1px; }
.iconWrap { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; border: 1px solid #333; overflow: hidden; flex: none; }
.iconWrap img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 1; }
.iconFallback { position: relative; z-index: 0; font-size: 9px; font-weight: bold; color: #fff; line-height: 1; }
.privilegeWrap { background: #d9d9d9; border-color: #555; }
.privilegeWrap .iconFallback { color: #222; }
.statCount { font-weight: bold; }
.goodStack { position: relative; display: inline-flex; align-items: center; }
.goodStack img { width: 20px; height: 20px; object-fit: contain; background: #fff; border: 1px solid #aaa; border-radius: 2px; }
.goodStack b { position: absolute; right: -3px; bottom: -4px; font-size: 10px; background: #1b3f6b; color: #fff; border-radius: 6px; padding: 0 3px; line-height: 1.3; }
.cargoCount { font-size: 11px; color: #333; }
.gearStats { display: inline-flex; align-items: center; gap: 3px; }
.gearMini { display: inline-flex; align-items: center; gap: 1px; }
.gearWrap { border-radius: 3px; background: #555; }
.gearMini b { font-size: 10px; }
.queueStat .iconWrap { border-radius: 50%; }
.auctionStat { color: #8a4b00; }
.status { font-size: 11px; color: #555; font-style: italic; }
.tradeLink { border: 1px solid #3d5a80; border-radius: 3px; background: #f7fbff; font-size: 13px; line-height: 1; padding: 1px 4px; }
.playerCard.historyGlow {
	outline: 3px solid #ffd700;
	outline-offset: 1px;
	animation: historyPulse 0.6s infinite alternate;
}
@keyframes historyPulse {
	to { opacity: 0.35; }
}
</style>
