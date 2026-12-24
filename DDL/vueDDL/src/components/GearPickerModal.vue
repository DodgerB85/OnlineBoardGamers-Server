<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as controller from "../js/DDLcontroller.js"
import * as view from "../js/DDLview.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()
const selected = ref([])
const dialogRef = ref(null)
let opener = null
let listening = false

const setupPlayer = computed(() => rules.currentSetupPlayer(store))
const visible = computed(() => store.viewSettings.showGearPicker && store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.stage === rf.TURN_SETUP_GEAR)
const isMine = computed(() => {
	if (personal.trainingGame || personal.trainingOwner === true) return setupPlayer.value >= 0
	return setupPlayer.value === personal.pov
})
const selectedSlots = computed(() => [0, 1, 2].map((slot) => selected.value[slot] || null))

function gearArt(key) {
	return view.gearImage(key)
}

function pick(key) {
	if (!isMine.value) return
	if (selected.value.length < 3) selected.value.push(key)
}

function clearSelection() {
	selected.value = []
}

async function submit() {
	if (selected.value.length !== 3) return
	await controller.submitGear([...selected.value])
	selected.value = []
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
function focusableItems() {
	if (!dialogRef.value) return []
	return Array.from(dialogRef.value.querySelectorAll(FOCUSABLE))
}
function onDialogKeydown(event) {
	if (event.key === "Escape") {
		// Starting gear is a blocking setup step; Escape must not dismiss it.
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
		<div ref="dialogRef" class="modalBox" role="dialog" aria-modal="true" aria-labelledby="gearPickerTitle" tabindex="-1">
			<h2 id="gearPickerTitle">{{ $t("gearPicker.title") }}</h2>
			<p v-if="!isMine">{{ $t("gearPicker.waiting", { player: setupPlayer >= 0 ? store.players[setupPlayer]?.displayName : $t("common.setup") }) }}</p>
			<template v-else>
				<p>{{ $t("gearPicker.intro") }}</p>
				<div class="gearGrid">
					<button v-for="gear in rf.GEAR_TYPES" :key="gear.key" type="button" class="gearButton" :class="{ selected: selected.includes(gear.key) }" :aria-pressed="selected.includes(gear.key)" :disabled="selected.length >= 3" @click="pick(gear.key)">
						<img :src="gearArt(gear.key)" :alt="rf.gearName(gear.key)" class="gearArt" />
						<b>{{ rf.gearName(gear.key) }}</b>
						<span class="gearDesc">{{ gear.key === "cargo" ? $t("gearPicker.cargoBonus") : $t("gearPicker.crew", { colour: view.energyLabel(rf.gearEnergyColour(gear.key)) }) }}</span>
						<span class="gearCount">{{ selected.filter((key) => key === gear.key).length }}</span>
					</button>
				</div>
				<div class="gearSlots" role="group" :aria-label="$t('gearPicker.slotsAria')">
					<div v-for="(key, index) in selectedSlots" :key="index" class="gearSlot" :class="{ filled: !!key }">
						<template v-if="key">
							<img :src="gearArt(key)" alt="" class="slotArt" />
							<span>{{ rf.gearName(key) }}</span>
						</template>
						<span v-else class="slotEmpty">{{ $t("gearPicker.slotEmpty", { number: index + 1 }) }}</span>
					</div>
				</div>
				<p>{{ $t("gearPicker.selected", { count: selected.length }) }} <button v-if="selected.length" type="button" class="gearClear" @click="clearSelection">{{ $t("gearPicker.clear") }}</button></p>
				<button type="button" class="actionsLineButton" :disabled="selected.length !== 3" @click="submit">{{ $t("gearPicker.confirm") }}</button>
			</template>
		</div>
	</div>
</template>

<style scoped>
.modalOverlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; z-index: 5000; background: rgba(0, 0, 0, 0.35); pointer-events: auto; padding: 16px; box-sizing: border-box; }
.modalBox { background: #fffdf3; border: 3px solid #7a5b19; border-radius: 8px; padding: 18px; width: 520px; max-width: 92vw; max-height: calc(100vh - 32px); overflow-y: auto; text-align: center; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); outline: none; box-sizing: border-box; }
.modalBox:focus-visible { outline: 2px solid #7a5b19; outline-offset: 2px; }
.gearGrid { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin: 10px 0; }
.gearButton { width: 120px; min-height: 104px; border: 2px solid #999; border-radius: 6px; background: #f7fbff; cursor: pointer; position: relative; padding: 5px; display: flex; flex-direction: column; align-items: center; gap: 2px; }
.gearButton.selected { border-color: #126b2a; background: #dcffdc; }
.gearButton:disabled { opacity: 0.6; cursor: default; }
.gearArt { width: 58px; height: 58px; object-fit: contain; }
.gearDesc { display: block; font-size: 11px; color: #555; margin-top: 2px; }
.gearCount { position: absolute; right: 4px; top: 2px; font-weight: bold; color: #126b2a; }
.gearSlots { display: flex; gap: 6px; justify-content: center; margin: 8px 0; flex-wrap: wrap; }
.gearSlot { width: 100px; min-height: 54px; border: 2px dashed #8a9bb0; border-radius: 5px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; font-size: 11px; background: #fff; padding: 3px; box-sizing: border-box; }
.gearSlot.filled { border-style: solid; border-color: #126b2a; background: #efffed; }
.slotArt { width: 30px; height: 30px; object-fit: contain; }
.slotEmpty { color: #666; }
.gearClear { font-size: 12px; margin-left: 6px; padding: 2px 8px; cursor: pointer; }
.actionsLineButton { margin: 8px; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 5px 10px; cursor: pointer; background: #f7fff7; }
.actionsLineButton:hover:enabled { background: lightgrey; }
.actionsLineButton:disabled { opacity: 0.6; cursor: default; }
</style>
