<script setup>
import { computed, ref } from "vue"
import * as rf from "../js/DDLreference.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import HistoryEntry from "./HistoryEntry.vue"
const store = useModelStore()
const personal = usePersonalStore()
const newestFirst = ref(true)
const entries = computed(() => {
	const rows = [{ index: -1 }, ...store.history.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry[0] !== rf.HIST_QUEUE && !(entry[0] === rf.HIST_NEW_GAME && !(entry[3] || []).length))]
	return newestFirst.value ? rows.reverse() : rows
})
function findReplayPosition() {
	document.getElementById("history")?.querySelector(".replayCurrent .historyEntry")?.scrollIntoView({ block: "center" })
}
function close() {
	store.viewSettings.showHistory = false
	store.clearHistoryHelpers()
}
</script>

<template>
	<Transition name="historyFade">
	<div id="history" v-if="store.viewSettings.showHistory">
		<div class="historyHeader">
			<h2>{{ $t("history.title") }}</h2>
			<button class="actionsLineButton" @click="close">{{ $t("common.close") }}</button>
		</div>
		<label class="historyOrder">
			<span>{{ $t("history.oldestFirst") }}</span>
			<input v-model="newestFirst" type="checkbox" role="switch" :aria-label="$t('history.newestFirst')" />
			<span>{{ $t("history.newestFirst") }}</span>
		</label>
		<p v-if="store.viewSettings.showReplay" class="replayHint">
			<span>{{ $t("history.replayMode") }}</span>
			<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ $t("history.findCurrent") }}</button>
		</p>
		<div class="historyList">
			<div v-for="row in entries" :key="row.index" :class="{ replayCurrent: store.viewSettings.showReplay && store.replayStep === row.index }">
				<div v-if="row.index === -1" class="welcomeCard">
					<b>{{ $t("history.welcome") }}</b>
					<div><span v-for="player in store.players" :key="player.name" :style="{ color: personal.getCorrectedColourHex(player.colour) }">{{ player.displayName === rf.BOT_NAME ? player.name : player.displayName }} </span></div>
				</div>
				<HistoryEntry v-else :entry="row.entry" :index="row.index" />
			</div>
		</div>
	</div>
	</Transition>
</template>

<style scoped>
.historyFade-enter-active, .historyFade-leave-active { transition: opacity .2s; }
.historyFade-enter-from, .historyFade-leave-to { opacity: 0; }
#history { position: fixed; z-index: 9999; left: 0; top: var(--game-panel-top, 60px); width: min(370px, calc(100vw - 4px)); box-sizing: border-box; border: 1px solid black; background: white; margin: 0; max-height: calc(100vh - var(--game-panel-top, 60px)); overflow-y: auto; text-align: left; }
.historyHeader { display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; background: #eee; position: sticky; top: 0; z-index: 1; }
.historyHeader h2 { margin: 0; font-size: 18px; }
.historyList { display: flex; flex-direction: column; gap: 4px; padding: 4px; }
.historyOrder { display: flex; justify-content: center; align-items: center; gap: 6px; padding: 6px; font-size: 13px; }
.historyOrder input { appearance: none; width: 36px; height: 20px; border: 1px solid #2660a3; border-radius: 12px; background: #3782d1; position: relative; cursor: pointer; }
.historyOrder input::after { content: ""; position: absolute; background: #fff; border-radius: 50%; width: 14px; height: 14px; left: 2px; top: 2px; transition: left .15s; }
.historyOrder input:checked::after { left: 18px; }
.historyOrder input:focus-visible { outline: 2px solid #111; outline-offset: 2px; }
.replayHint { padding: 4px; margin: 0; font-size: 12px; }
.welcomeCard { border: 1px solid #aaa; padding: 8px; text-align: center; }
.welcomeCard span { font-size: 13px; font-weight: bold; margin: 0 3px; }
.replayCurrent :deep(.historyEntry) { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.actionsLineButton { border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 10px; cursor: pointer; }
@media (prefers-reduced-motion: reduce) { .historyOrder input::after, .historyFade-enter-active, .historyFade-leave-active { transition: none; } }
</style>
