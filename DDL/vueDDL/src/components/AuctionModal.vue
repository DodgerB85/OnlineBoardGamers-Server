<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as controller from "../js/DDLcontroller.js"
import * as rules from "../js/DDLrules.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()
const bid = ref(0)
const dialogRef = ref(null)
let opener = null
let listening = false

const visible = computed(() => store.viewSettings.showAuction && store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.auction && !store.gameflow.setup.auctionResolved)
const choosingPosition = computed(() => store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.stage === rf.TURN_SETUP_POSITION)
const positionPlayer = computed(() => rules.currentSetupPlayer(store))
const canChoosePosition = computed(() => personal.canPlay() && positionPlayer.value === (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))
const tied = computed(() => store.gameflow.setup.tiebreakPlayers || [])
const canBid = computed(() => personal.canBid())
const auctionPositions = computed(() => store.gameflow.setup.auctionPositions || [])
const open = computed(() => !!(visible.value || choosingPosition.value))
const heading = computed(() => (choosingPosition.value ? "auction.choosePosition" : "auction.title"))

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusableItems() {
	if (!dialogRef.value) return []
	return Array.from(dialogRef.value.querySelectorAll(FOCUSABLE))
}

function onDialogKeydown(event) {
	if (event.key === "Escape") {
		// The auction is a blocking setup step; Escape must not dismiss it.
		event.preventDefault()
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
	open,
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

async function submit() {
	const value = Math.max(0, Math.floor(Number(bid.value) || 0))
	await controller.submitAuctionBid(value)
}
</script>

<template>
	<div v-if="open" class="modalOverlay">
		<div ref="dialogRef" class="modalBox" role="dialog" aria-modal="true" aria-labelledby="auctionTitle" tabindex="-1">
			<h2 id="auctionTitle">{{ $t(heading) }}</h2>
			<template v-if="choosingPosition">
				<p class="positionOrderHint">{{ $t("auction.positionOrderHint") }}</p>
				<p v-if="!canChoosePosition">{{ $t("auction.waitingPosition", { player: store.players[positionPlayer]?.displayName || $t("action.playerFallback") }) }}</p>
				<div class="positionChoices" role="group" :aria-label="$t('auction.choosePosition')">
					<template v-for="(player, position) in auctionPositions" :key="position">
						<div class="positionRow">
							<span v-if="player !== null" class="positionTaken">
								<span class="positionSwatch" :style="{ backgroundColor: personal.getCorrectedColourHex(store.players[player]?.colour) }"></span>
								{{ $t("auction.positionTaken", { position: position + 1, player: store.players[player]?.displayName || $t("action.playerFallback") }) }}
							</span>
							<button v-else-if="canChoosePosition" type="button" class="actionsLineButton" :aria-label="$t('auction.positionAria', { position: position + 1 })" @click="controller.chooseAuctionPosition(position)">{{ $t("auction.position", { position: position + 1 }) }}</button>
							<span v-else class="positionOpen">{{ $t("auction.position", { position: position + 1 }) }}</span>
						</div>
					</template>
				</div>
			</template>
			<template v-else>
				<p>{{ $t("auction.intro") }}</p>
				<p v-if="tied.length > 0" class="tiebreak">{{ $t("auction.tiebreak", { players: tied.map((idx) => store.players[idx]?.displayName).filter(Boolean).join(", ") }) }}</p>
				<div v-if="canBid">
					<div v-if="personal.auctionSubmitted" class="submitted">{{ $t("auction.submitted") }}</div>
					<form v-else @submit.prevent="submit">
						<label for="auctionBidInput">{{ $t("auction.bidLabel") }} <input id="auctionBidInput" v-model.number="bid" type="number" min="0" max="999" /></label>
						<button type="submit" class="actionsLineButton">{{ $t("auction.submit") }}</button>
					</form>
				</div>
				<div v-else class="submitted">{{ $t("auction.waitingTied") }}</div>
			</template>
		</div>
	</div>
</template>

<style scoped>
.modalOverlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 5000; background: rgba(0, 0, 0, 0.35); pointer-events: auto; padding: 16px; box-sizing: border-box; }
.modalBox { background: #fffdf3; border: 3px solid #7a5b19; border-radius: 8px; padding: 18px; width: 480px; max-width: 92vw; max-height: calc(100vh - 32px); overflow-y: auto; text-align: center; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); outline: none; box-sizing: border-box; }
.modalBox:focus-visible { outline: 2px solid #7a5b19; outline-offset: 2px; }
.positionOrderHint { font-size: 13px; color: #555; margin-top: 0; }
.positionChoices { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.positionRow { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; }
.positionTaken, .positionOpen { display: inline-flex; align-items: center; gap: 6px; }
.positionSwatch { display: inline-block; width: 14px; height: 14px; border: 1px solid #333; border-radius: 3px; }
.tiebreak { color: #8a4b00; font-weight: bold; }
.submitted { font-weight: bold; color: #126b2a; margin-top: 10px; }
input { width: 90px; font-size: 16px; padding: 3px; }
.actionsLineButton { margin: 6px; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 5px 10px; cursor: pointer; background: #f7fff7; }
.actionsLineButton:hover { background: lightgrey; }
</style>
