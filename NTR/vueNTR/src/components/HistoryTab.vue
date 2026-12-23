<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useModelStore } from "../stores/NTRstore.js"
import * as view from "../js/NTRview"
import * as replay from "../js/NTRreplay"
import { reportLines } from "../js/NTRui"
import { t } from "../i18n"
const store = useModelStore()
const newestFirst = ref(true)
const toggleNewestFirst = ref(true)
let sortTimer = null
const historyPanel = ref(null)
let previousFocus = null
const entries = computed(() => {
	const all = store.history.map((entry, index) => ({ ...entry, index, report: reportLines(store.actions[index].report, t) }))
	return newestFirst.value ? all.reverse() : all
})
watch(newestFirst, () => historyPanel.value?.scrollTo({ top: 0 }), { flush: "post" })
watch(toggleNewestFirst, (value) => {
	clearTimeout(sortTimer)
	sortTimer = setTimeout(() => { newestFirst.value = value }, 400)
})
watch(() => store.viewSettings.showHistory, (isOpen) => {
	if (!isOpen) {
		store.clearHistoryHighlights()
		return
	}
	previousFocus = document.activeElement
	historyPanel.value.focus({ preventScroll: true })
}, { flush: "post" })

function close() {
	store.viewSettings.showHistory = false
	store.clearHistoryHighlights()
	nextTick(() => { if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }) })
}

function seek(entry) {
	if (store.viewSettings.showReplay) {
		if (!store.viewSettings.generatingReplay && store.replayState) replay.goToHistoryStep(entry.index)
		return
	}
	replay.highlightHistoryEntry(entry.index)
}

onBeforeUnmount(() => store.clearHistoryHighlights())

function isCurrent(entry) {
	return store.viewSettings.showReplay && store.replayState && store.replayIndex === entry.index + 1
}

function findReplayPosition() {
	historyPanel.value?.querySelector(".currentReplay")?.scrollIntoView({ block: "center" })
}
</script>

<template>
	<transition name="fade">
		<div id="history" ref="historyPanel" v-if="store.viewSettings.showHistory" tabindex="-1" :aria-label="t('historyTab.aria')" @keydown.esc.stop.prevent="close">
			<div class="historyControls"><div id="historyToggleDiv">
				<span>{{ t("historyTab.oldestFirst") }}</span>
				<label class="switch"><input type="checkbox" v-model="toggleNewestFirst" :aria-label="t('historyTab.newestFirst')" /><span class="slider round"></span></label>
				<span>{{ t("historyTab.newestFirst") }}</span>
			</div></div>
			<p v-if="store.viewSettings.showReplay" class="replayHint">
				<span>{{ t("history.replayMode") }}</span>
				<button type="button" @click="findReplayPosition">{{ t("history.findCurrent") }}</button>
			</p>
			<div id="historyMainDiv">
				<p v-if="!entries.length">{{ t("history.empty") }}</p>
				<div v-for="entry in entries" :key="entry.index" class="log" :class="{ currentReplay: isCurrent(entry), selectableReplay: true }" role="button" tabindex="0" :aria-current="isCurrent(entry) ? 'step' : undefined" @click="seek(entry)" @keydown.enter.prevent="seek(entry)" @keydown.space.prevent="seek(entry)">
					<div class="historyTimestamp">{{ entry.index + 1 }}</div>
					<div class="container"><span class="historyPlayerName" :style="{ backgroundColor: view.getMoraleColor(entry.side.toLowerCase()) }">{{ entry.player }}</span><span>{{ t("history.actions." + entry.action) }}</span></div>
					<div v-for="line in entry.report" :key="line" class="historyReport">{{ line }}</div>
				</div>
			</div>
		</div>
	</transition>
</template>

<style scoped>
#history { position: fixed; padding-top: 5px; left: 2px; top: var(--game-panel-top, 60px); width: 450px; max-width: calc(100vw - 4px); max-height: calc(100vh - var(--game-panel-top, 60px) - 12px); box-sizing: border-box; z-index: 9999; border: 2px solid black; background-color: #d4eafd; overflow-y: scroll; text-align: center; outline: none; scroll-padding-bottom: 8px; font-size: 16px; font-weight: 400; }
.historyControls { background: #d4eafd; }
#historyToggleDiv { display: flex; align-items: center; justify-content: center; padding: 5px; background: #d4eafd; font-size: 16px; font-weight: 400; }
.switch { position: relative; display: inline-block; width: 60px; height: 34px; margin: 0 10px; flex-shrink: 0; }
.switch input { opacity: 0; width: 0; height: 0; }
.slider { position: absolute; cursor: pointer; inset: 0; background-color: #2196f3; transition: .4s; border-radius: 34px; }
.slider:before { position: absolute; content: ""; height: 26px; width: 26px; left: 4px; bottom: 4px; background-color: white; transition: .4s; border-radius: 50%; }
input:checked + .slider:before { transform: translateX(26px); }
input:focus-visible + .slider { outline: 2px solid black; outline-offset: 2px; }
.container { display: flex; align-items: center; }
.log { direction: ltr; margin: 5px; border: #000 1px solid; text-align: left; padding: 3px; background-color: #d4eafd; line-height: 25px; }
.historyReport { margin-left: 8px; font-size: 0.85em; line-height: 20px; }
.historyTimestamp { font-size: 0.8em; }
.historyPlayerName { display: inline-block; flex-shrink: 0; white-space: nowrap; margin-right: 6px; color: white; border: 1px solid black; padding: 1px 6px; font-size: 0.9em; line-height: 1.4; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 0; padding: 6px 8px; font-size: 14px; }
.replayHint button { font: inherit; font-weight: normal; padding: 4px 8px; border: 1px solid #177daf; border-radius: 3px; background: #edf6fd; cursor: pointer; }
.selectableReplay { cursor: pointer; }
.selectableReplay:hover { border-color: yellow; }
.log.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.5s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 1050px) { .switch { height: 40px; }.slider { top: 3px; bottom: 3px; } }
</style>
