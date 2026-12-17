<script setup>
import { computed } from "vue"
import { useModelStore } from "../stores/DDLstore.js"
import HistoryEntry from "./HistoryEntry.vue"
const store = useModelStore()

const reversed = computed(() => [...store.history].reverse())

function historyIndex(idx) {
	return store.history.length - 1 - idx
}

function findReplayPosition() {
	document.getElementById("history")?.querySelector(".replayCurrent .historyEntry")?.scrollIntoView({ block: "center" })
}

function close() {
	store.viewSettings.showHistory = false
	store.clearHistoryHelpers()
}
</script>

<template>
	<div id="history" v-if="store.viewSettings.showHistory">
		<div class="historyHeader">
			<h2>{{ $t("history.title") }}</h2>
			<button class="actionsLineButton" @click="close">{{ $t("common.close") }}</button>
		</div>
		<p v-if="store.viewSettings.showReplay" class="replayHint">
			<span>{{ $t("history.replayMode") }}</span>
			<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ $t("history.findCurrent") }}</button>
		</p>
		<div class="historyList">
			<div v-for="(entry, idx) in reversed" :key="idx" :class="{ replayCurrent: store.viewSettings.showReplay && store.replayStep === historyIndex(idx) }">
				<HistoryEntry :entry="entry" :index="historyIndex(idx)" />
			</div>
		</div>
	</div>
</template>

<style scoped>
#history {
	border: 2px solid black;
	background-color: white;
	margin: 4px auto;
	max-width: 800px;
	max-height: 500px;
	overflow-y: auto;
	text-align: left;
}
.historyHeader {
	display: flex;
	justify-content: space-between;
	align-items: center;
	padding: 4px 8px;
	background-color: #eee;
	position: sticky;
	top: 0;
	z-index: 1;
}
.historyHeader h2 { margin: 0; }
.historyList { padding: 4px; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 0; padding: 6px 8px; font-size: 15px; }
.replayHint button { font: inherit; font-weight: normal; padding: 4px 8px; border: 1px solid #177daf; border-radius: 3px; background: #edf6fd; cursor: pointer; }
.replayCurrent :deep(.historyEntry) { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.actionsLineButton { border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 10px; cursor: pointer; }
</style>
