<script setup>
import TableauPanel from "./TableauPanel.vue"
import * as interaction from "../js/UNDinteraction.js"
import BugReportForm from "../../../../Lobby/static/Lobby/common/BugReportForm.vue"
import { computed, nextTick, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as model from "../js/UNDmodel.js"
import * as controller from "../js/UNDcontroller.js"
import * as view from "../js/UNDview.js"
import { formatTimestamp, nextChatDelta, normalizeChat } from "../js/UNDchat.js"
import { decompressJSON } from "../js/UNDcompress.js"
import { castVote, saveNotes, sendChatMessage } from "../backend/UND_IO.js"
import { broadcastChatUpdate } from "../backend/UNDwebsocket.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const chatMessage = ref("")
const chatPanel = ref(null)
const chatErrorText = ref("")
const sendingChat = ref(false)
const savingNotes = ref(false)
const PANEL_KEYS = ["showBug", "showNotes", "showChat", "showInfo", "showReserve", "showRewindPanel"]
let previousFocus = null

const state = computed(() => {
	void store.version
	return store.game
})
const openPanel = computed(() => PANEL_KEYS.find((key) => store.viewSettings[key]) ?? null)
watch(openPanel, (name) => {
	if (!name) return
	previousFocus = document.activeElement
	nextTick(() => {
		document.querySelector("#panels .panel, #rewindPanel")?.focus({ preventScroll: true })
		if (name === "showReserve") document.getElementById("top")?.scrollIntoView({ block: "start" })
	})
})
const bolsterMode = computed(() => store.selectedAction === "BOLSTER" && controller.canLocalPlay())
const bolsterLimit = computed(() => store.selectedCard ? rf.actionValue(rf.cardAction(rf.cardOf(store.selectedCard), "BOLSTER")) : 0)

function confirmBolster() {
	interaction.confirmAction()
	previousFocus = document.getElementById("menuButtonReserve")
	restoreFocus()
}
function cancelBolster() {
	interaction.cancelAction()
	restoreFocus()
}
const canVote = computed(() => personal.pov >= 0 && !personal.trainingGame && state.value?.phase !== rf.PHASE.GAME_OVER && !personal.finishedGame)

function restoreFocus() {
	const target = previousFocus
	previousFocus = null
	nextTick(() => {
		if (target?.isConnected) target.focus({ preventScroll: true })
	})
}
function closePanels() {
	for (const key of PANEL_KEYS) store.viewSettings[key] = false
	restoreFocus()
}
function closePanel(key) {
	store.viewSettings[key] = false
	restoreFocus()
}
function doRewind() {
	closePanels()
	store.gameMessages.rewindErrorText = ""
	void controller.rewind()
}
function trapFocus(event) {
	if (event.key !== "Tab" || !event.currentTarget) return
	const nodes = [...event.currentTarget.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
	if (!nodes.length) return
	const first = nodes[0]
	const last = nodes[nodes.length - 1]
	if (!nodes.includes(document.activeElement)) {
		event.preventDefault()
		first.focus()
		return
	}
	if (event.shiftKey && document.activeElement === first) {
		event.preventDefault()
		last.focus()
	} else if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault()
		first.focus()
	}
}

function seatOfChatName(name) {
	return view.seatNames().indexOf(name)
}
function chatPlayerStyle(name) {
	const seat = view.seatOfName(name)
	if (seat >= 0) return { backgroundColor: view.seatColour(seat), color: "white" }
	return { backgroundColor: "#666", color: "white" }
}

const scenario = computed(() => {
	const id = state.value?.scenario ?? 1
	return view.scenarioInfo(id) ?? { title: `Scenario ${id}`, subtitle: "", date: "", info: "", remember: "", win: {} }
})
const winLines = computed(() => state.value ? view.scenarioObjectives(state.value).map((goal) => `${view.seatLabel(goal.seat)}: ${goal.text}`) : [])

const points = computed(() => (state.value ? view.pointsRows(state.value) : []))
const scenarioTitle = computed(() => {
	const sc = scenario.value
	return `${sc.title}${sc.subtitle ? ` — ${sc.subtitle}` : ""}`
})

async function sendChat() {
	if (!chatMessage.value.trim() || sendingChat.value) return
	sendingChat.value = true
	chatErrorText.value = ""
	try {
		const returned = await sendChatMessage(personal.gameID, [personal.name, nextChatDelta(store.chatData), chatMessage.value.trim()])
		const parsed = decompressJSON(returned)
		store.chatData.splice(0, store.chatData.length, ...normalizeChat(parsed))
		chatMessage.value = ""
		broadcastChatUpdate()
		await nextTick()
		if (chatPanel.value) chatPanel.value.scrollTop = 0
	} catch {
		chatErrorText.value = t("error.savingChat")
	} finally {
		sendingChat.value = false
	}
}

async function saveNotesWithFeedback() {
	if (savingNotes.value) return
	savingNotes.value = true
	try {
		await saveNotes(personal.gameID, personal.notes)
		store.gameMessages.successText = t("feedback.notesSaved")
	} catch {
		store.gameMessages.errorText = t("error.savingNotes")
	} finally {
		savingNotes.value = false
	}
}
async function clearNotes() {
	personal.notes = ""
	await saveNotesWithFeedback()
}

function voteSummary(data) {
	const entries = Object.entries(data ?? {})
	const voters = entries.filter(([, value]) => value === true || value === 2).map(([key]) => key)
	return `${voters.length}/${entries.length}${voters.length ? `: ${voters.join(", ")}` : ""}`
}
async function castVoteFor(topic) {
	try {
		const data = await castVote(personal.gameID, topic, true)
		if (data.voteChanged !== true) return
		if (data.votesData) {
			const parsed = typeof data.votesData === "string" ? JSON.parse(data.votesData) : data.votesData
			if (topic === rf.DELETE_VOTE_TOPIC) store.deleteVotesData = parsed
			else store.statsExcludeVotesData = parsed
		}
		if (topic === rf.DELETE_VOTE_TOPIC) {
			personal.votedToDelete = true
			if (data.redirect_url) window.location.href = data.redirect_url
		} else if (topic === rf.STATS_EXCLUDE_VOTE_TOPIC) {
			personal.votedToExclude = true
		}
	} catch {
		store.gameMessages.errorText = t("error.castingVote")
	}
}
</script>

<template>
	<div id="panels">
		<transition name="slidePanel">
			<section v-if="store.viewSettings.showReserve" id="reservePanel" class="panel reservePanel" role="region" :aria-label="t('topMenu.cards')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<div class="reserveHeader">
					<h3>{{ t("topMenu.cards") }}</h3>
					<div class="pileTabs">
						<button v-for="pile in ['supply', 'discard', 'eliminated']" :key="pile" type="button" class="actionsLineButton" :aria-pressed="store.viewSettings.reservePile === pile" @click="store.viewSettings.reservePile = pile">{{ t(`und.player.${pile}`) }}</button>
					</div>
					<button type="button" class="actionsLineButton" @click="closePanel('showReserve')">{{ t("panels.close") }}</button>
				</div>
				<div v-if="bolsterMode" class="reserveSelection">
					<span>{{ t("und.instructions.bolster", { count: bolsterLimit }) }} ({{ store.draftCards.length }}/{{ bolsterLimit }})</span>
					<button type="button" class="actionsLineButton" :disabled="store.saving" @click="confirmBolster">{{ t("und.controls.confirm") }}</button>
					<button type="button" class="actionsLineButton" @click="cancelBolster">{{ t("und.controls.cancel") }}</button>
				</div>
				<div v-if="state" class="reservePlayers">
					<TableauPanel v-for="seat in [0, 1]" :key="seat" :seat="seat" :pile="store.viewSettings.reservePile" />
				</div>
			</section>
		</transition>
		<transition name="slidePanel">
			<div v-if="store.viewSettings.showBug" class="panel" role="region" :aria-label="t('panels.bugReport')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<BugReportForm game-code="UND" :game-id="personal.gameID" :get-game-data="() => JSON.stringify(model.exportPayload(false))" @close="closePanel('showBug')" />
			</div>
		</transition>
		<transition name="slidePanel">
			<div v-if="store.viewSettings.showNotes" class="panel" role="region" :aria-label="t('panels.notesTitle')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<h3>{{ t("panels.notesTitle") }} — {{ t("panels.notesPrivate") }}</h3>
				<textarea v-model="personal.notes" rows="8" cols="80" maxlength="5000" :placeholder="t('und.notes.placeholder')"></textarea>
				<div>
					<button type="button" class="actionsLineButton" :disabled="savingNotes" @click="saveNotesWithFeedback">{{ t("panels.save") }}</button>
					<button type="button" class="actionsLineButton" :disabled="savingNotes" @click="clearNotes">{{ t("panels.clear") }}</button>
					<button type="button" class="actionsLineButton" @click="closePanel('showNotes')">{{ t("panels.close") }}</button>
				</div>
			</div>
		</transition>
		<transition name="fade">
			<div ref="chatPanel" v-if="store.viewSettings.showChat" class="panel chatPanel" role="region" :aria-label="t('panels.chatTitle')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<div class="chatUser">{{ personal.name }}</div>
				<div class="chatBox">
					<h2>{{ t("panels.chatTitle") }}</h2>
					<p v-if="chatErrorText" class="chatErrorText" role="alert">{{ chatErrorText }}</p>
					<div><textarea v-model="chatMessage" rows="6" maxlength="2000"></textarea></div>
					<div>
						<button type="button" class="actionsLineButton" :disabled="sendingChat || !chatMessage.trim()" @click="sendChat">{{ t("panels.send") }}</button>
					</div>
				</div>
				<div class="chatList">
					<div v-for="(message, index) in store.chatData" :key="index" class="chatentry">
						<div class="header">
							<span class="author" :style="chatPlayerStyle(message[0])">{{ message[0] === "WelcomeBot" ? "WelcomeBot" : view.displayName(message[0]) }}</span>
							<span v-if="seatOfChatName(message[0]) >= 0" class="chatMarker" :style="chatPlayerStyle(message[0])"></span>
							<span class="date">{{ formatTimestamp(message[1]) }}</span>
						</div>
						<div class="messageBody">{{ message[2] }}</div>
					</div>
				</div>
			</div>
		</transition>
		<transition name="slidePanel">
			<div v-if="store.viewSettings.showInfo" class="panel infoPanel" role="region" :aria-label="t('topMenu.info')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<h3>{{ scenarioTitle }}</h3>
				<p v-if="scenario.date" class="scenarioDate">{{ scenario.date }}</p>
				<p v-if="scenario.info" class="scenarioInfo">{{ scenario.info }}</p>
				<p v-if="scenario.remember" class="scenarioRemember">{{ scenario.remember }}</p>
				<ul class="winList">
					<li v-for="line in winLines" :key="line">{{ line }}</li>
				</ul>
				<div class="scoreLine" v-for="row in points" :key="row.seat">
					<span class="seatChip" :style="{ backgroundColor: view.seatColour(row.seat) }">{{ view.seatLabel(row.seat) }}</span>
					{{ t("und.ended.objectives") }}: <b>{{ row.points }}</b> · {{ t("und.ended.riflemen") }}: <b>{{ row.riflemen }}</b>
				</div>
				<div v-if="store.missingPlayers.length" class="missing">{{ t("app.missing", { players: store.missingPlayers.map(view.historyName).join(", ") }) }}</div>
			</div>
		</transition>
		<transition name="fade">
			<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel" role="dialog" aria-modal="true" :aria-label="t('topMenu.rewind')" tabindex="-1" @keydown="trapFocus" @keydown.esc.stop.prevent="closePanels">
				{{ t("panels.rewindIntro") }}<br />
				<span class="rewindCautionSpan">{{ t("panels.rewindCaution") }}</span><br /><br />
				<button type="button" class="topMenuItem" @click="doRewind">
					<img :src="view.getImage('icon-rewind')" alt="" />
					<span>{{ t("topMenu.rewind") }}</span>
				</button>
				<hr />
				<div v-if="canVote">
					{{ t("votesPanel.excludeExplain") }}<br />
					{{ voteSummary(store.statsExcludeVotesData) }}<br />
					<button v-if="!personal.votedToExclude" type="button" class="actionsLineButton" @click="castVoteFor(rf.STATS_EXCLUDE_VOTE_TOPIC)">{{ t("votesPanel.excludeButton") }}</button>
				</div>
				<div v-if="canVote" style="margin-top: 8px">
					{{ t("votesPanel.deleteExplain") }}<br />
					{{ voteSummary(store.deleteVotesData) }}<br />
					<button v-if="!personal.votedToDelete" type="button" class="actionsLineButton" @click="castVoteFor(rf.DELETE_VOTE_TOPIC)">{{ t("votesPanel.deleteButton") }}</button>
				</div>
			</div>
		</transition>
	</div>
</template>

<style scoped>
.panel { background: lightblue; border: 2px solid black; margin: 6px; padding: 8px; text-align: center; }
.reservePanel { max-width: 1200px; margin-left: auto; margin-right: auto; }
.reserveHeader, .reserveSelection { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 8px; }
.reserveHeader h3 { margin: 0; }
.pileTabs .actionsLineButton[aria-pressed="true"] { background: #d4eafd; border-color: #177daf; }
.reservePlayers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.panel:focus-visible { outline: 2px solid #177daf; outline-offset: -2px; }
.panel .actionsLineButton { margin: 5px; }
#rewindPanel {
	position: fixed;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	max-height: calc(100vh - var(--game-panel-top, 60px));
	overflow-y: auto;
	top: var(--game-panel-top, 60px);
	left: 440px;
	font-size: 18px;
	z-index: 10000;
	color: white;
}
#rewindPanel hr { border: 0; border-top: 1px solid #888; margin: 8px 0; }
.rewindCautionSpan { background-color: lightgoldenrodyellow; color: darkred; }
#rewindPanel .topMenuItem { display: inline-block; width: 62px; height: 55px; border: 0; border-radius: 5px; background: transparent; color: inherit; font: inherit; padding: 0; margin-left: 0; cursor: pointer; text-align: center; }
#rewindPanel .topMenuItem:hover { color: lightblue; }
#rewindPanel .topMenuItem img { width: 38px; height: 38px; }
#rewindPanel .topMenuItem span { display: block; font-size: 14px; font-weight: bold; }
.chatPanel {
	position: fixed;
	left: 2px;
	top: var(--game-panel-top, 60px);
	z-index: 9999;
	width: min(450px, calc(100vw - 4px));
	max-height: calc(100vh - var(--game-panel-top, 60px));
	overflow-y: auto;
	box-sizing: border-box;
	margin: 0;
	background: #d4eafd;
	font-family: Arial, sans-serif;
}
.chatBox { text-align: center; }
.chatBox h2 { margin: 0 0 6px; font-size: 1.5em; }
.chatBox textarea { width: 90%; box-sizing: border-box; }
.chatUser { position: absolute; top: 2px; left: 5px; font-size: 13px; font-weight: bold; opacity: 0.75; }
.chatErrorText { color: darkred; font-weight: bold; margin: 4px; }
.chatList { margin: 6px 0; }
.chatentry { margin: 5px; border: #000 1px solid; text-align: left; padding: 5px; background: #d4eafd; }
.chatentry .header { margin-bottom: 7px; border-bottom: #000 1px solid; display: flex; align-items: center; }
.chatentry .author { font-weight: bold; line-height: 1.2; padding: 0 4px; border-radius: 2px; }
.chatentry .date { margin-left: auto; font-size: 0.7em; font-style: italic; }
.chatentry .messageBody { overflow: auto; white-space: pre-wrap; }
.chatMarker { display: inline-block; width: 10px; height: 10px; border: 1px solid #333; border-radius: 50%; vertical-align: middle; margin-left: 4px; }
.missing { color: #b00000; font-weight: bold; }
.infoPanel { text-align: left; max-width: 1000px; margin-left: auto; margin-right: auto; }
.infoPanel > h3 { text-align: center; }
.scenarioDate { font-style: italic; color: #31566e; margin: 4px 0; }
.scenarioInfo, .scenarioRemember { margin: 6px 0; white-space: pre-line; }
.scenarioRemember { background: #eef7ff; border-left: 3px solid #177daf; padding: 6px 8px; }
.winList { margin: 4px 0 8px 18px; padding: 0; }
.scoreLine { margin-top: 4px; }
.seatChip { color: #fff; padding: 1px 6px; border-radius: 3px; font-weight: bold; margin-right: 4px; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
