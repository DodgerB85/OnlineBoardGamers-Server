<script setup>
import HistoryEntry from "./HistoryEntry.vue"
import * as rf from "../js/KFWreference"

import { useModelStore } from "../stores/KFWstore.js"
const store = useModelStore()

// computedHistory adds NEW_GAME (and GAME_END) and may be cropped by the
// hidden-information setting. Map a displayed entry back to store.history.
function historyIndexForEntry(index1) {
	if (index1 === 0) return 0
	const hasGameEnd = store.gameflow.phase === rf.PHASE_GAME_OVER ? 1 : 0
	if (hasGameEnd && index1 === store.computedHistory.length - 1) return store.history.length - 1
	const visibleHistoryLength = store.computedHistory.length - 1 - hasGameEnd
	return store.history.length - visibleHistoryLength + index1 - 1
}

function findReplayPosition() {
	document.getElementById("history")?.querySelector(".replayCurrent .log")?.scrollIntoView({ block: "center" })
}

function historyToggle() {
	setTimeout(function () {
		if (document.getElementById("historyMainDiv").classList.contains("reverseHistory")) document.getElementById("historyMainDiv").classList.remove("reverseHistory")
		else document.getElementById("historyMainDiv").classList.add("reverseHistory")

		var el = document.getElementById("history")
		var cs = getComputedStyle(el)
		var b = document.getElementById("footer").getBoundingClientRect().top
		var a = el.getBoundingClientRect().top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
		el.style["max-height"] = String(parseInt(b - a)) + "px"
	}, 400)
}
</script>

<template>
	<transition name="fade">
		<div id="history" v-if="store.viewSettings.showHistory">
			<!-- TOGGLE DIV-->
			<div id="historyToggleDiv">
				<label class="textLabel">{{ $t("history.oldestFirst") }}</label>
				<label class="switch">
					<input type="checkbox" checked @click="historyToggle" />

					<span class="slider round"></span>
				</label>
				<label class="textLabel">{{ $t("history.newestFirst") }}</label>
			</div>
			<div v-if="store.viewSettings.showReplay" class="replayHint">
				<b>{{ $t("history.replayMode") }}</b>
				<button type="button" @click="findReplayPosition">{{ $t("history.findCurrent") }}</button>
			</div>
			<div id="historyMainDiv" class="reverseHistory">
				<template v-for="(entry, index1) in store.computedHistory" :key="index1">
					<div :class="{ replayCurrent: store.viewSettings.showReplay && historyIndexForEntry(index1) === store.replayStep }">
						<HistoryEntry :entry="entry" :entry_ID="historyIndexForEntry(index1)" />
					</div>
				</template>
			</div>

			<div id="historyButtonDiv"></div>
		</div>
	</transition>
</template>

<style scoped>
.noBreak {
	white-space: nowrap;
}

.fade-enter-active,
.fade-leave-active {
	transition: opacity 0.5s ease-in-out;
}

.fade-enter-from,
.fade-leave-to {
	opacity: 0;
}

#history {
	position: absolute;
	padding-top: 5px;
	left: 2px;
	top: 60px;
	width: 450px;
	z-index: 8888;
	border: 2px solid black;
	background-color: #d4eafd;
	overflow-y: scroll;
	text-align: center;
}

.reverseHistory {
	display: flex;
	flex-direction: column-reverse;
}

.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; padding: 6px 8px; font-size: 15px; }
.replayHint button { font: inherit; font-weight: normal; padding: 5px 8px; border: 1px solid #177daf; border-radius: 3px; background: #edf6fd; cursor: pointer; }
.replayCurrent :deep(.log) { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }

/* The switch - the box around the slider */
#historyToggleDiv .switch {
	position: relative;
	display: inline-block;
	width: 60px;
	height: 34px;
	margin-left: 10px;
	margin-right: 10px;
	vertical-align: middle;
}

/* Hide default HTML checkbox */
#historyToggleDiv .switch input {
	opacity: 0;
	width: 0;
	height: 0;
}

/* The slider */
#historyToggleDiv .slider {
	position: absolute;
	cursor: pointer;
	top: 0;
	left: 0;
	right: 0;
	bottom: 0;
	background-color: #2196f3;
	-webkit-transition: 0.4s;
	transition: 0.4s;
}

#historyToggleDiv .slider:before {
	position: absolute;
	content: "";
	height: 26px;
	width: 26px;
	left: 4px;
	bottom: 4px;
	background-color: white;
	-webkit-transition: 0.4s;
	transition: 0.4s;
}

#historyToggleDiv input:checked + .slider {
	background-color: #2196f3;
}

#historyToggleDiv input:focus + .slider {
	box-shadow: 0 0 1px #2196f3;
}

#historyToggleDiv input:checked + .slider:before {
	-webkit-transform: translateX(26px);
	-ms-transform: translateX(26px);
	transform: translateX(26px);
}

/* Rounded sliders */
#historyToggleDiv .slider.round {
	border-radius: 34px;
}

#historyToggleDiv .slider.round:before {
	border-radius: 50%;
}
</style>
