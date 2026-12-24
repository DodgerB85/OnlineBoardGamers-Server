<script setup>
import { computed } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as funcs from "../js/DDLfuncs.js"
import * as view from "../js/DDLview.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
const store = useModelStore()
const personal = usePersonalStore()

const playerIndex = computed(() => {
	if (personal.trainingGame) return store.gameflow.turnOrder[0] ?? -1
	if (personal.pov >= 0) return personal.pov
	if (store.gameflow.turnOrder.length > 0) return store.gameflow.turnOrder[0]
	return -1
})

const player = computed(() => (playerIndex.value >= 0 ? store.players[playerIndex.value] : null))
const active = computed(() => store.gameflow.turnOrder[0] === playerIndex.value)
const displayName = computed(() => {
	if (!player.value) return ""
	return player.value.displayName === rf.BOT_NAME ? player.value.name : player.value.displayName
})

const slots = computed(() =>
	rf.SHIP_SLOTS.map((slot, index) => ({
		index,
		number: slot.number,
		gear: player.value ? player.value.gear[index] : null,
	}))
)

const goods = computed(() => (player.value ? player.value.goods : []))
const speed = computed(() => (player.value ? rules.shipSpeed(player.value) : 0))
const capacity = computed(() => (player.value ? rules.cargoCapacity(player.value) : 0))
</script>

<template>
	<div id="shipPanel" v-if="player">
		<div class="panelTitle" :style="{ borderColor: personal.getCorrectedColourHex(player.colour) }">
			<span class="nameLine">
				<span class="shipIconWrap" aria-hidden="true">
					<img class="shipIcon" :src="view.shipImage()" alt="" @error="$event.target.style.display = 'none'" />
				</span>
				<span>{{ displayName }}</span>
			</span>
			<span class="small">{{ active ? $t("common.currentTurn") : $t("common.waiting") }}</span>
		</div>

		<div class="energyRow">
			<span v-for="colour in 3" :key="colour" class="energyMarker" :title="$t('energy.title', { colour: view.energyLabel(colour - 1) })" :aria-label="$t('energy.title', { colour: view.energyLabel(colour - 1) }) + ': ' + player.energy[colour - 1]">
				<span class="energyPip" :style="{ backgroundColor: rf.ENERGY_HEX[colour - 1] }">
					<img :src="view.energyImage(colour - 1)" alt="" @error="$event.target.style.display = 'none'" />
					<span class="energyCount">{{ player.energy[colour - 1] }}</span>
					<span v-if="player.virtual[colour - 1]" class="virtual">+{{ player.virtual[colour - 1] }}</span>
				</span>
				<span class="energyName">{{ view.energyLabel(colour - 1) }}</span>
			</span>
		</div>
		<div class="energyMeta">{{ $t("ship.speedCargo", { speed, used: goods.length, capacity }) }}</div>

		<div class="shipSlots">
			<div v-for="slot in slots" :key="slot.index" class="shipSlot" :class="{ filled: slot.gear }" :title="slot.gear ? view.gearLabel(slot.gear) : $t('ship.emptySlotTitle', { number: slot.number })" :aria-label="slot.gear ? view.gearLabel(slot.gear) : $t('ship.emptySlotTitle', { number: slot.number })">
				<template v-if="slot.gear">
					<span class="gearIconWrap">
						<img :src="view.gearImage(slot.gear)" alt="" @error="$event.target.style.display = 'none'" />
					</span>
					<span class="gearName">{{ view.gearLabel(slot.gear) }}</span>
				</template>
				<span v-else class="slotNumber">{{ slot.number }}</span>
			</div>
		</div>

		<div class="cargoBox">
			<div class="cargoTitle">{{ $t("ship.cargo") }} <span class="cargoCap">{{ goods.length }} / {{ capacity }}</span></div>
			<div class="cargoGoods">
				<img v-for="(good, index) in goods" :key="index" :src="funcs.goodImage(good)" :title="rf.goodName(good)" :aria-label="rf.goodName(good)" class="cargoGood" />
				<span v-if="goods.length === 0" class="emptyCargo">{{ $t("common.empty") }}</span>
			</div>
		</div>

		<div class="shipMeta">
			<span title="$t('ship.cubes')">{{ $t("ship.cubes", { count: player.cubes }) }}</span>
			<span class="privilegeMeta" :title="$t('ship.privileges', { count: player.privileges })">
				<span class="metaIconWrap privilegeWrap">
					<img :src="view.privilegeImage()" alt="" @error="$event.target.style.display = 'none'" />
					<span class="metaFallback">P</span>
				</span>
				{{ player.privileges }}
			</span>
			<span v-if="player.pathways.placed" class="pathwayDone">{{ $t("ship.pathwaysPlaced") }}</span>
			<span v-else class="pathwayTodo">{{ $t("ship.pathwaysUnused") }}</span>
		</div>
		<div v-if="player.auctionBid" class="auctionNote">{{ $t("ship.auctionNote", { amount: player.auctionBid }) }}</div>
	</div>
</template>

<style scoped>
#shipPanel {
	width: 100%;
	box-sizing: border-box;
	background: #f7fbff;
	border: 2px solid #3d5a80;
	border-radius: 6px;
	padding: 6px;
	font-size: 13px;
	text-align: left;
	flex: 0 0 auto;
}
.panelTitle {
	display: flex;
	justify-content: space-between;
	align-items: center;
	border-bottom: 3px solid;
	font-weight: bold;
	font-size: 15px;
	padding-bottom: 3px;
	margin-bottom: 5px;
	gap: 4px;
}
.nameLine { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
.shipIconWrap { display: inline-flex; width: 18px; height: 18px; flex: none; }
.shipIcon { width: 100%; height: 100%; object-fit: contain; }
.panelTitle .small { font-size: 12px; color: #555; font-weight: normal; white-space: nowrap; }
.energyRow { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
.energyMarker { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; }
.energyPip {
	position: relative;
	color: white;
	font-weight: bold;
	border-radius: 50%;
	width: 32px;
	height: 32px;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	border: 2px solid #222;
	overflow: hidden;
}
.energyPip img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: inherit; }
.energyCount { position: relative; font-size: 13px; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75); }
.energyPip .virtual { position: absolute; right: -2px; bottom: -2px; font-size: 10px; background: #111; color: #ffe600; border-radius: 3px; padding: 0 2px; z-index: 1; }
.energyName { font-size: 12px; color: #333; }
.energyMeta { font-size: 12px; color: #333; margin-bottom: 5px; }
.shipSlots {
	display: grid;
	grid-template-columns: repeat(2, 1fr);
	gap: 3px;
	margin-bottom: 5px;
}
.shipSlot {
	min-height: 32px;
	border: 2px dashed #8a9bb0;
	border-radius: 4px;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 4px;
	background: #e8eef5;
	padding: 2px 3px;
	text-align: center;
}
.shipSlot.filled { border-style: solid; border-color: #6d7f93; background: #fff; }
.gearIconWrap { display: inline-flex; width: 20px; height: 20px; flex: none; }
.gearIconWrap img { width: 100%; height: 100%; object-fit: contain; }
.slotNumber { font-size: 15px; color: #5b6c80; font-weight: bold; }
.gearName { font-size: 12px; font-weight: bold; line-height: 1.1; overflow-wrap: anywhere; }
.cargoBox { border-top: 1px solid #b8c6d6; padding-top: 4px; margin-top: 2px; }
.cargoTitle { font-weight: bold; font-size: 13px; display: flex; justify-content: space-between; gap: 4px; }
.cargoCap { font-weight: normal; color: #444; font-size: 12px; }
.cargoGoods { display: flex; flex-wrap: wrap; gap: 3px; min-height: 28px; align-items: center; margin-top: 2px; }
.cargoGood { width: 28px; height: 28px; border: 1px solid #aaa; border-radius: 3px; background: #fff; object-fit: contain; }
.emptyCargo { color: #777; font-style: italic; font-size: 12px; }
.shipMeta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border-top: 1px solid #b8c6d6; margin-top: 4px; padding-top: 4px; font-size: 12px; color: #333; }
.privilegeMeta { display: inline-flex; align-items: center; gap: 3px; }
.metaIconWrap { position: relative; display: inline-flex; width: 16px; height: 16px; border-radius: 50%; background: #d9d9d9; border: 1px solid #555; align-items: center; justify-content: center; overflow: hidden; }
.metaIconWrap img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.metaFallback { font-size: 9px; font-weight: bold; color: #222; }
.pathwayDone { color: #126b2a; }
.pathwayTodo { color: #8a4b00; }
.auctionNote { font-size: 11px; color: #8a4b00; margin-top: 3px; }
</style>
