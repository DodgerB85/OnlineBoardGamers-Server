<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as controller from "../js/DDLcontroller.js"
import * as funcs from "../js/DDLfuncs.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()
const dialogRef = ref(null)
let opener = null
let listening = false

const playerIndex = computed(() => (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))
const me = computed(() => (playerIndex.value >= 0 ? store.players[playerIndex.value] : null))
const visible = computed(() => store.viewSettings.showTrade && me.value)
const targetPlayer = computed(() => (store.context.selectedTradePlayer >= 0 ? store.players[store.context.selectedTradePlayer] : null))

function goodsOf(player) {
	const counts = {}
	for (const good of player.goods) counts[good] = (counts[good] || 0) + 1
	return rf.GOODS.filter((g) => counts[g.id] > 0).map((g) => ({ ...g, count: counts[g.id] }))
}

function quantity(selection, goodId) {
	return selection.filter((id) => id === goodId).length
}
function setQuantity(selection, goodId, value, available) {
	const count = Math.max(0, Math.min(available, Math.floor(Number(value) || 0)))
	const otherGoods = selection.filter((id) => id !== goodId)
	selection.splice(0, selection.length, ...otherGoods, ...Array(count).fill(goodId))
}
function stepQuantity(selection, goodId, delta, available) {
	setQuantity(selection, goodId, quantity(selection, goodId) + delta, available)
}
function close() {
	store.viewSettings.showTrade = false
	store.context.selectedGive.splice(0)
	store.context.selectedReceive.splice(0)
}
async function propose() {
	if (store.context.selectedTradePlayer < 0) return
	await controller.proposeTrade(store.context.selectedTradePlayer, [...store.context.selectedGive], [...store.context.selectedReceive])
	store.context.selectedGive.splice(0)
	store.context.selectedReceive.splice(0)
	store.context.selectedTradePlayer = -1
	store.viewSettings.showTrade = false
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
function focusableItems() {
	if (!dialogRef.value) return []
	return Array.from(dialogRef.value.querySelectorAll(FOCUSABLE))
}
function onDialogKeydown(event) {
	if (event.key === "Escape") {
		event.preventDefault()
		close()
		return
	}
	if (event.key !== "Tab") return
	const items = focusableItems()
	if (items.length === 0) {
		event.preventDefault()
		dialogRef.value?.focus?.()
		return
	}
	const first = items[0]
	const last = items[items.length - 1]
	const active = document.activeElement
	const inside = dialogRef.value?.contains(active)
	if (event.shiftKey) {
		if (active === first || !inside) {
			event.preventDefault()
			last.focus()
		}
	} else if (active === last || !inside) {
		event.preventDefault()
		first.focus()
	}
}
function removeKeydown() {
	if (listening && typeof document !== "undefined") {
		document.removeEventListener("keydown", onDialogKeydown)
		listening = false
	}
}
watch(
	visible,
	async (isOpen) => {
		if (typeof document === "undefined") return
		if (isOpen) {
			if (!opener) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
			await nextTick()
			const items = focusableItems()
			;(items[0] || dialogRef.value)?.focus?.()
			if (!listening) {
				document.addEventListener("keydown", onDialogKeydown)
				listening = true
			}
		} else {
			removeKeydown()
			if (opener && document.contains(opener)) opener.focus?.()
			opener = null
		}
	},
	{ immediate: true }
)
onBeforeUnmount(removeKeydown)
</script>

<template>
	<div v-if="visible" class="modalOverlay">
		<div ref="dialogRef" class="modalBox" role="dialog" aria-modal="true" aria-labelledby="tradeTitle" tabindex="-1">
			<h2 id="tradeTitle">{{ $t("trade.title") }}</h2>
			<p>{{ $t("trade.intro") }}</p>
			<p v-if="targetPlayer" class="tradeTarget">
				<span class="targetSwatch" :style="{ backgroundColor: personal.getCorrectedColourHex(targetPlayer.colour) }"></span>
				{{ $t("trade.tradingWith", { player: targetPlayer.displayName }) }}
			</p>
			<p v-else class="tradeTarget">{{ $t("trade.noTarget") }}</p>

			<div v-if="targetPlayer" class="tradeColumns">
				<div class="tradeColumn">
					<h3>{{ $t("trade.youGive") }}</h3>
					<div v-for="g in goodsOf(me)" :key="g.id" class="goodButton" :class="{ selected: store.context.selectedGive.includes(g.id) }">
						<img :src="funcs.goodImage(g.id)" alt="" />
						<span>{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</span>
						<div class="qtyControls">
							<button type="button" class="qtyStep" :disabled="quantity(store.context.selectedGive, g.id) <= 0" :aria-label="$t('trade.decrease', { good: rf.goodName(g.id) })" @click="stepQuantity(store.context.selectedGive, g.id, -1, g.count)">−</button>
							<input type="number" min="0" :max="g.count" :value="quantity(store.context.selectedGive, g.id)" :aria-label="$t('trade.quantity', { good: rf.goodName(g.id) })" @input="setQuantity(store.context.selectedGive, g.id, $event.target.value, g.count)" />
							<button type="button" class="qtyStep" :disabled="quantity(store.context.selectedGive, g.id) >= g.count" :aria-label="$t('trade.increase', { good: rf.goodName(g.id) })" @click="stepQuantity(store.context.selectedGive, g.id, 1, g.count)">+</button>
						</div>
					</div>
					<div class="chosen">{{ $t("trade.selected", { goods: funcs.formatGoods(store.context.selectedGive) || $t("common.nothing") }) }}</div>
				</div>
				<div class="tradeColumn">
					<h3>{{ $t("trade.youReceive") }}</h3>
					<div v-for="g in goodsOf(targetPlayer)" :key="g.id" class="goodButton" :class="{ selected: store.context.selectedReceive.includes(g.id) }">
						<img :src="funcs.goodImage(g.id)" alt="" />
						<span>{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</span>
						<div class="qtyControls">
							<button type="button" class="qtyStep" :disabled="quantity(store.context.selectedReceive, g.id) <= 0" :aria-label="$t('trade.decrease', { good: rf.goodName(g.id) })" @click="stepQuantity(store.context.selectedReceive, g.id, -1, g.count)">−</button>
							<input type="number" min="0" :max="g.count" :value="quantity(store.context.selectedReceive, g.id)" :aria-label="$t('trade.quantity', { good: rf.goodName(g.id) })" @input="setQuantity(store.context.selectedReceive, g.id, $event.target.value, g.count)" />
							<button type="button" class="qtyStep" :disabled="quantity(store.context.selectedReceive, g.id) >= g.count" :aria-label="$t('trade.increase', { good: rf.goodName(g.id) })" @click="stepQuantity(store.context.selectedReceive, g.id, 1, g.count)">+</button>
						</div>
					</div>
					<div class="chosen">{{ $t("trade.selected", { goods: funcs.formatGoods(store.context.selectedReceive) || $t("common.nothing") }) }}</div>
				</div>
			</div>
			<div class="buttons">
				<button type="button" class="actionsLineButton" :disabled="store.context.selectedTradePlayer < 0 || (store.context.selectedGive.length === 0 && store.context.selectedReceive.length === 0)" @click="propose">{{ $t("trade.sendOffer") }}</button>
				<button type="button" class="actionsLineButton" @click="close">{{ $t("common.cancel") }}</button>
			</div>
		</div>
	</div>
</template>

<style scoped>
.modalOverlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 5000; background: rgba(0, 0, 0, 0.35); pointer-events: auto; padding: 16px; box-sizing: border-box; }
.modalBox { background: #fffdf3; border: 3px solid #7a5b19; border-radius: 8px; padding: 18px; width: 680px; max-width: 92vw; max-height: calc(100vh - 32px); overflow-y: auto; text-align: center; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); outline: none; box-sizing: border-box; }
.modalBox:focus-visible { outline: 2px solid #7a5b19; outline-offset: 2px; }
.tradeTarget { display: flex; align-items: center; justify-content: center; gap: 6px; font-weight: bold; margin: 6px 0; }
.targetSwatch { display: inline-block; width: 14px; height: 14px; border: 1px solid #333; border-radius: 3px; }
.tradeColumns { display: flex; gap: 20px; justify-content: center; margin-top: 10px; }
.tradeColumn { width: 50%; border: 1px solid #c9b06a; border-radius: 5px; padding: 8px; box-sizing: border-box; }
.tradeColumn h3 { margin: 2px 0 6px 0; }
.goodButton { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; border: 1px solid #bbb; border-radius: 4px; background: #fff; cursor: default; font-size: 12px; padding: 3px; margin-bottom: 3px; text-align: left; box-sizing: border-box; }
.goodButton.selected { border-color: #126b2a; background: #dcffdc; }
.qtyControls { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; }
.qtyControls input { width: 48px; }
.qtyStep { min-width: 24px; height: 24px; padding: 0 4px; cursor: pointer; }
.qtyStep:disabled { opacity: 0.45; cursor: default; }
.goodButton img { width: 26px; height: 26px; object-fit: contain; }
.chosen { font-size: 12px; color: #444; margin-top: 5px; min-height: 28px; }
.buttons { margin-top: 10px; }
.actionsLineButton { margin: 4px; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 5px 10px; cursor: pointer; background: #f7fff7; }
.actionsLineButton:hover:enabled { background: lightgrey; }
.actionsLineButton:disabled { opacity: 0.6; cursor: default; }
</style>
