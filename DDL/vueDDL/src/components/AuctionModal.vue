<script setup>
import { computed, ref } from "vue"
import * as rf from "../js/DDLreference.js"
import * as controller from "../js/DDLcontroller.js"
import * as rules from "../js/DDLrules.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()
const bid = ref(0)

const visible = computed(() => store.viewSettings.showAuction && store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.auction && !store.gameflow.setup.auctionResolved)
const choosingPosition = computed(() => store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.stage === rf.TURN_SETUP_POSITION)
const positionPlayer = computed(() => rules.currentSetupPlayer(store))
const canChoosePosition = computed(() => personal.canPlay() && positionPlayer.value === (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))
const tied = computed(() => store.gameflow.setup.tiebreakPlayers || [])
const canBid = computed(() => personal.canBid())

async function submit() {
	const value = Math.max(0, Math.floor(Number(bid.value) || 0))
	await controller.submitAuctionBid(value)
}
</script>

<template>
	<div v-if="visible || choosingPosition" class="modalOverlay">
		<div class="modalBox">
			<h2>{{ choosingPosition ? $t("auction.choosePosition") : $t("auction.title") }}</h2>
			<template v-if="choosingPosition">
				<p v-if="!canChoosePosition">{{ $t("auction.waitingPosition", { player: store.players[positionPlayer]?.displayName }) }}</p>
				<div class="positionChoices">
					<template v-for="(player, position) in store.gameflow.setup.auctionPositions" :key="position">
						<span v-if="player !== null">{{ $t("auction.positionTaken", { position: position + 1, player: store.players[player].displayName }) }}</span>
						<button v-else-if="canChoosePosition" type="button" class="actionsLineButton" @click="controller.chooseAuctionPosition(position)">{{ $t("auction.position", { position: position + 1 }) }}</button>
						<span v-else>{{ $t("auction.position", { position: position + 1 }) }}</span>
					</template>
				</div>
			</template>
			<template v-else>
			<p>{{ $t("auction.intro") }}</p>
			<p v-if="tied.length > 0" class="tiebreak">{{ $t("auction.tiebreak", { players: tied.map((idx) => store.players[idx].displayName).join(", ") }) }}</p>
			<div v-if="canBid">
				<div v-if="personal.auctionSubmitted" class="submitted">{{ $t("auction.submitted") }}</div>
				<template v-else>
					<label>{{ $t("auction.bidLabel") }} <input v-model.number="bid" type="number" min="0" max="999" /></label>
					<button class="actionsLineButton" @click="submit">{{ $t("auction.submit") }}</button>
				</template>
			</div>
			<div v-else class="submitted">{{ $t("auction.waitingTied") }}</div>
			</template>
		</div>
	</div>
</template>

<style scoped>
.modalOverlay { position: fixed; top: 60px; left: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; z-index: 5000; pointer-events: none; }
.modalBox { background: #fffdf3; border: 3px solid #7a5b19; border-radius: 8px; padding: 18px; width: 480px; max-width: 90vw; text-align: center; pointer-events: auto; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); }
.positionChoices { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.tiebreak { color: #8a4b00; font-weight: bold; }
.submitted { font-weight: bold; color: #126b2a; margin-top: 10px; }
input { width: 90px; font-size: 16px; padding: 3px; }
</style>
