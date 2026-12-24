<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as controller from "../js/DDLcontroller.js"
import * as funcs from "../js/DDLfuncs.js"
import * as view from "../js/DDLview.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()

const playerIndex = computed(() => (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))
const player = computed(() => (playerIndex.value >= 0 ? store.players[playerIndex.value] : null))
const cargoVisible = computed(() => store.viewSettings.showDiscardCargo && !!player.value)
const energyVisible = computed(() => store.viewSettings.showDiscardEnergy && !!player.value)
const visible = computed(() => cargoVisible.value || energyVisible.value)
const capacity = computed(() => (player.value ? rules.cargoCapacity(player.value) : 0))
const goods = computed(() => (player.value ? player.value.goods : []))
const energyTotal = computed(() => (player.value ? rules.totalEnergy(player.value) : 0))
const cargoOver = computed(() => (player.value ? rules.cargoOverflow(player.value) : 0))
const energyOver = computed(() => (player.value ? rules.energyOverflow(player.value) : 0))
const canClose = computed(() => (cargoVisible.value ? cargoOver.value <= 0 : energyVisible.value ? energyOver.value <= 0 : false))

const boxRef = ref(null)
let lastFocused = null
let listening = false

function attachKeydown() {
	if (listening || typeof document === "undefined") return
	document.addEventListener("keydown", onKeydown)
	listening = true
}
function detachKeydown() {
	if (!listening || typeof document === "undefined") return
	document.removeEventListener("keydown", onKeydown)
	listening = false
}

async function done() {
	if (!canClose.value) return
	store.viewSettings.showDiscardCargo = cargoOver.value > 0
	store.viewSettings.showDiscardEnergy = energyOver.value > 0
	if (store.viewSettings.showDiscardCargo || store.viewSettings.showDiscardEnergy) return
	await controller.resumePendingAction()
}

function focusableElements() {
	if (!boxRef.value) return []
	return Array.from(boxRef.value.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
}

function onKeydown(event) {
	if (event.key === "Escape") {
		event.preventDefault()
		if (canClose.value) done()
		return
	}
	if (event.key !== "Tab") return
	const items = focusableElements()
	if (items.length === 0) {
		event.preventDefault()
		boxRef.value?.focus()
		return
	}
	const first = items[0]
	const last = items[items.length - 1]
	if (event.shiftKey && (document.activeElement === first || document.activeElement === boxRef.value)) {
		event.preventDefault()
		last.focus()
	} else if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault()
		first.focus()
	}
}

function focusBox() {
	nextTick(() => {
		if (visible.value && boxRef.value) boxRef.value.focus()
	})
}

watch(visible, (open) => {
	if (open) {
		lastFocused = document.activeElement
		attachKeydown()
		focusBox()
	} else {
		detachKeydown()
		if (lastFocused && typeof lastFocused.focus === "function") {
			lastFocused.focus()
			lastFocused = null
		}
	}
})
watch([cargoVisible, energyVisible], ([cargo, energy], [oldCargo, oldEnergy]) => {
	if (cargo !== oldCargo || energy !== oldEnergy) focusBox()
})

onMounted(() => {
	if (visible.value) {
		lastFocused = document.activeElement
		attachKeydown()
		focusBox()
	}
})
onUnmounted(() => {
	detachKeydown()
	if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus()
})
</script>

<template>
	<div v-if="visible" class="modalOverlay">
		<div ref="boxRef" class="modalBox" role="dialog" aria-modal="true" aria-labelledby="discardTitle" aria-describedby="discardIntro" tabindex="-1">
			<template v-if="cargoVisible">
				<h2 id="discardTitle">{{ $t("discard.cargoTitle") }}</h2>
				<p id="discardIntro">{{ $t("discard.cargoIntro", { capacity, count: goods.length }) }}</p>
				<div class="goodsGrid" role="group" :aria-label="$t('ship.cargo')">
					<button v-for="(good, index) in goods" :key="index" type="button" class="goodButton" :title="$t('discard.discardGood', { good: rf.goodName(good) })" :aria-label="$t('discard.discardGood', { good: rf.goodName(good) })" @click="controller.discardCargo(good)">
						<img :src="funcs.goodImage(good)" alt="" />
					</button>
				</div>
				<button type="button" class="actionsLineButton" :disabled="!canClose" @click="done">{{ $t("common.done") }}</button>
			</template>
			<template v-else>
				<h2 id="discardTitle">{{ $t("discard.energyTitle") }}</h2>
				<p id="discardIntro">{{ $t("discard.energyIntro", { count: energyTotal }) }}</p>
				<div class="energyGrid">
					<div v-for="c in 3" :key="c" class="energyCol">
						<span class="energyPip" :title="view.energyLabel(c - 1)" :style="{ backgroundColor: rf.ENERGY_HEX[c - 1] }">
							<img :src="view.energyImage(c - 1)" alt="" @error="$event.target.style.display = 'none'" />
							<span class="energyCount">{{ player.energy[c - 1] }}</span>
						</span>
						<span class="energyName">{{ view.energyLabel(c - 1) }}</span>
						<button type="button" class="actionsLineButton" :disabled="player.energy[c - 1] <= 0" :aria-label="$t('discard.discard') + ' ' + view.energyLabel(c - 1)" @click="controller.discardEnergy(c - 1)">{{ $t("discard.discard") }}</button>
					</div>
				</div>
				<button type="button" class="actionsLineButton" :disabled="!canClose" @click="done">{{ $t("common.done") }}</button>
			</template>
		</div>
	</div>
</template>

<style scoped>
.modalOverlay { position: fixed; inset: 0; z-index: 5000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.35); }
.modalBox { background: #fffdf3; border: 3px solid #7a5b19; border-radius: 8px; padding: 18px; width: 560px; max-width: 90vw; max-height: 86vh; overflow-y: auto; text-align: center; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); outline: none; }
.modalBox h2 { margin: 0 0 6px; font-size: 20px; }
.modalBox p { margin: 4px 0 10px; font-size: 14px; }
.goodsGrid { display: flex; flex-wrap: wrap; gap: 5px; justify-content: center; margin: 8px 0 12px; }
.goodButton { width: 64px; height: 64px; border: 1px solid #aaa; border-radius: 4px; background: #fff; cursor: pointer; padding: 4px; }
.goodButton:hover, .goodButton:focus-visible { border-color: #7a5b19; box-shadow: 0 0 0 2px rgba(122, 91, 25, 0.35); }
.goodButton img { width: 100%; height: 100%; object-fit: contain; display: block; }
.energyGrid { display: flex; gap: 18px; justify-content: center; margin: 10px 0 14px; }
.energyCol { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.energyPip { position: relative; color: #fff; font-weight: bold; border-radius: 50%; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; border: 2px solid #222; overflow: hidden; }
.energyPip img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: inherit; }
.energyCount { position: relative; font-size: 15px; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75); }
.energyName { font-size: 13px; }
</style>
