<script setup>
import { computed, nextTick, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/ROWmodel"
import * as controller from "../js/ROWcontroller"
import * as rf from "../js/ROWreference"
import * as view from "../js/ROWview"
import { OBJECTIVE_CARD_TYPES } from "../js/ROWdata"
import { formatTimestamp, nextChatDelta, normalizeChat } from "../js/ROWchat"
import CardView from "./CardView.vue"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"
import { castVote, decompress, saveNotes, sendChatMessage, submitBug } from "../backend/ROW_IO.js"
import { broadcastChatUpdate } from "../backend/ROWwebsocket.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const chatMessage = ref("")
const chatPanel = ref(null)
const chatErrorText = ref("")
const bugReport = ref("")
const sendingChat = ref(false)
const savingNotes = ref(false)
const submittingBug = ref(false)
const PANEL_KEYS = ["showBug", "showNotes", "showChat", "showInfo", "showRewindPanel"]
let previousFocus = null

const openPanel = computed(() => PANEL_KEYS.find((key) => store.viewSettings[key]) ?? null)
watch(openPanel, (name) => {
	if (!name) return
	previousFocus = document.activeElement
	nextTick(() => document.querySelector("#panels .panel, #panels #rewindPanel")?.focus({ preventScroll: true }))
})
const canVote = computed(() => personal.pov >= 0 && !personal.trainingGame && !store.game?.isEnded())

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

function playerByName(name) {
	return (store.state?.players ?? []).find((player) => player.name === name)
}

function playerStyle(name) {
	const player = playerByName(name)
	if (!player) return {}
	const colour = view.displayColour(player)
	return { backgroundColor: colour, color: colour === "yellow" || colour === "white" ? "black" : "white", padding: "0 4px", border: "1px solid black" }
}

function playerMarkerStyle(name) {
	const player = playerByName(name)
	return player ? { backgroundColor: view.displayColour(player) } : {}
}

const playerInfo = computed(() => {
	store.version
	const game = store.game
	if (!game) return []
	return (store.state?.players ?? []).map((player) => {
		let ps = null
		try {
			ps = game.playerState(player.name)
		} catch {
			ps = null
		}
		const color = view.displayColour(player)
		return {
			name: player.name,
			buildings: (ps?.buildings ?? []).map((building) => ({
				name: building,
				img: view.buildingImage(game.edition, building, color),
			})),
			objectives: (ps?.objectives ?? [])
				.map((entry) => {
					const id = typeof entry === "string" ? entry : entry?.objectiveCard?.id ?? entry?.id
					return id ? OBJECTIVE_CARD_TYPES[id] : null
				})
				.filter(Boolean),
		}
	})
})

async function sendChat() {
	if (!chatMessage.value.trim() || sendingChat.value) return
	sendingChat.value = true
	chatErrorText.value = ""
	try {
		const returned = await sendChatMessage(personal.gameID, [personal.name, nextChatDelta(store.chatData), chatMessage.value.trim()])
		const parsed = decompress(returned)
		store.chatData.splice(0, store.chatData.length, ...normalizeChat(parsed))
		chatMessage.value = ""
		broadcastChatUpdate()
		await nextTick()
		if (chatPanel.value) chatPanel.value.scrollTop = 0
	} catch {
		chatErrorText.value = t("error.sendingChat")
	} finally {
		sendingChat.value = false
	}
}

async function saveNotesWithFeedback() {
	if (savingNotes.value) return
	savingNotes.value = true
	try {
		await saveNotes(personal.gameID, personal.notes)
		store.gameMessages.successPos = null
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

async function submitBugReport() {
	if (submittingBug.value) return
	if (!bugReport.value.trim()) {
		store.gameMessages.errorText = t("panels.bugRequired")
		return
	}
	submittingBug.value = true
	try {
		const ok = await submitBug(personal.gameID, bugReport.value, model.serialize())
		store.gameMessages.successPos = null
		store.gameMessages.successText = ok ? t("feedback.bugSubmitted") : t("feedback.bugFailed")
		if (ok) bugReport.value = ""
	} catch {
		store.gameMessages.errorText = t("error.submittingBug")
	} finally {
		submittingBug.value = false
	}
}

// ---- votes (delete game / exclude from stats) ----
function voteSummary(data) {
	const entries = Object.entries(data ?? {})
	const voters = entries.filter(([, v]) => v === true || v === 2).map(([k]) => k)
	return t("votesPanel.summary", { count: voters.length, total: entries.length }) + (voters.length ? ": " + voters.join(", ") : "")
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
			<div v-if="store.viewSettings.showBug" class="panel" role="region" :aria-label="t('panels.bugReport')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<h3>{{ t('panels.bugReport') }}</h3>
				<p>{{ t('panels.bugIntro') }}</p>
				<textarea v-model="bugReport" rows="6" cols="80"></textarea>
				<div>
					<button class="actionsLineButton" :disabled="submittingBug" @click="submitBugReport">{{ t('panels.submit') }}</button>
					<button class="actionsLineButton" @click="closePanel('showBug')">{{ t('panels.cancel') }}</button>
				</div>
			</div>
		</transition>
		<transition name="slidePanel">
			<div v-if="store.viewSettings.showNotes" class="panel" role="region" :aria-label="t('panels.notesTitle')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<h3>{{ t('panels.notesTitle') }} - {{ t('panels.notesPrivate') }}</h3>
				<textarea v-model="personal.notes" rows="8" cols="80" maxlength="5000"></textarea>
				<div>
					<button class="actionsLineButton" :disabled="savingNotes" @click="saveNotesWithFeedback">{{ t('panels.save') }}</button>
					<button class="actionsLineButton" :disabled="savingNotes" @click="clearNotes">{{ t('panels.clear') }}</button>
					<button class="actionsLineButton" @click="closePanel('showNotes')">{{ t('panels.close') }}</button>
				</div>
			</div>
		</transition>
		<transition name="fade">
			<div ref="chatPanel" v-if="store.viewSettings.showChat" class="panel chatPanel" role="region" :aria-label="t('panels.chatTitle')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<div class="chatUser">{{ personal.name }}</div>
				<div class="chatBox">
					<h2>{{ t('panels.chatTitle') }}</h2>
					<p v-if="chatErrorText" class="chatErrorText" role="alert">{{ chatErrorText }}</p>
					<div><textarea v-model="chatMessage" rows="6" maxlength="2000"></textarea></div>
					<div>
						<button class="actionsLineButton" :disabled="sendingChat || !chatMessage.trim()" @click="sendChat">{{ sendingChat ? t('actionArea.turnNudge.sending') : t('panels.send') }}</button>
					</div>
				</div>
				<div class="chatList">
					<div v-for="(m, i) in store.chatData" :key="i" class="chatentry">
						<div class="header">
							<span class="author" :style="playerStyle(m[0])">{{ m[0] }}</span>
							<span v-if="playerByName(m[0])" class="chatMarker" :style="playerMarkerStyle(m[0])"></span>
							<span class="date">{{ formatTimestamp(m[1]) }}</span>
						</div>
						<div class="messageBody">{{ m[2] }}</div>
					</div>
				</div>
			</div>
		</transition>
		<transition name="slidePanel">
			<div v-if="store.viewSettings.showInfo" class="panel infoPanel" role="region" :aria-label="t('topMenu.info')" tabindex="-1" @keydown.esc.stop.prevent="closePanels">
				<h3>{{ t('topMenu.info') }}</h3>
				<div v-for="p in playerInfo" :key="p.name" class="playerInfo">
					<h4 :style="playerStyle(p.name)">{{ view.displayName(p.name) }}</h4>
					<div class="infoSection">
						<h5><img class="infoIcon" :src="view.getImage('icon-objectives')" alt="" />{{ t('row.score.OBJECTIVE_CARDS') }}</h5>
						<div v-if="p.objectives.length" class="infoObjectives">
							<CardView v-for="(card, i) in p.objectives" :key="i" :card="card" />
						</div>
						<div v-else class="infoEmpty">{{ t('app.empty') }}</div>
					</div>
					<div class="infoSection">
						<h5><img class="infoIcon" :src="view.getImage('icon-building')" alt="" />{{ t('row.buildingsDialog') }}</h5>
						<div v-if="p.buildings.length" class="infoSupply">
							<img v-for="b in p.buildings" :key="b.name" class="infoBuilding" :src="b.img" :alt="b.name" :title="b.name" loading="lazy" />
						</div>
						<div v-else class="infoEmpty">{{ t('app.empty') }}</div>
					</div>
				</div>
				<div v-if="store.missingPlayers.length" class="missing">{{ t('app.missing', { players: store.missingPlayers.join(", ") }) }}</div>
			</div>
		</transition>
		<transition name="fade">
			<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel" role="dialog" aria-modal="true" :aria-label="t('topMenu.rewind')" tabindex="-1" @keydown="trapFocus" @keydown.esc.stop.prevent="closePanels">
				{{ t('panels.rewindIntro') }}<br />
				<span class="rewindCautionSpan">{{ t('panels.rewindCaution') }}</span><br />
				<br />
				<button type="button" class="topMenuItem" @click="doRewind">
					<img :src="view.getImage('icon-rewind')" alt="" />
					<span>{{ t('topMenu.rewind') }}</span>
				</button>
				<hr />
				<div v-if="canVote">
					{{ t('votesPanel.excludeExplain') }}<br />
					{{ voteSummary(store.statsExcludeVotesData) }}<br />
					<button v-if="!personal.votedToExclude" class="actionsLineButton" @click="castVoteFor(rf.STATS_EXCLUDE_VOTE_TOPIC)">{{ t('votesPanel.excludeButton') }}</button>
				</div>
				<div v-if="canVote">
					{{ t('votesPanel.deleteExplain') }}<br />
					{{ voteSummary(store.deleteVotesData) }}<br />
					<button v-if="!personal.votedToDelete" class="actionsLineButton" @click="castVoteFor(rf.DELETE_VOTE_TOPIC)">{{ t('votesPanel.deleteButton') }}</button>
				</div>
			</div>
		</transition>
	</div>
</template>

<style scoped>
.panel { background: lightblue; border: 2px solid black; margin: 6px; padding: 8px; text-align: center; }
.panel:focus-visible { outline: 2px solid #177daf; outline-offset: -2px; }
.panel .actionsLineButton { margin: 5px; }
#rewindPanel {
	position: fixed;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	max-height: calc(100vh - 80px);
	overflow-y: auto;
	top: 60px;
	left: 440px;
	font-size: 18px;
	z-index: 10000;
	color: white;
}
#rewindPanel hr { border: 0; border-top: 1px solid #888; margin: 8px 0; }
.rewindCautionSpan { background-color: lightgoldenrodyellow; color: darkred; }
#rewindPanel .topMenuItem {
	display: inline-block;
	width: 62px;
	height: 55px;
	border: 0;
	border-radius: 5px;
	background: transparent;
	color: inherit;
	font: inherit;
	padding: 0;
	margin-left: 0;
	cursor: pointer;
	text-align: center;
}
#rewindPanel .topMenuItem:hover { color: lightblue; }
#rewindPanel .topMenuItem:hover img { filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%); }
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
.chatentry .author { font-weight: bold; line-height: 1.2; }
.chatentry .date { margin-left: auto; font-size: 0.7em; font-style: italic; }
.chatentry .messageBody { overflow: auto; white-space: pre-wrap; }
.chatMarker { display: inline-block; width: 10px; height: 10px; border: 1px solid #333; border-radius: 50%; vertical-align: middle; margin-left: 4px; }
.missing { color: #b00000; font-weight: bold; }
.infoPanel { text-align: left; max-width: 1100px; margin-left: auto; margin-right: auto; }
.infoPanel > h3 { text-align: center; }
.playerInfo { margin: 8px 0; padding: 8px; border: 1px solid #666; background: #f7fcff; }
.playerInfo h4 { display: inline-block; margin: 0 0 6px; font-size: 15px; }
.infoSection { margin-top: 6px; }
.infoSection h5 { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-size: 14px; }
.infoIcon { width: 20px; height: 20px; border-radius: 3px; }
.infoSupply, .infoObjectives { display: flex; flex-wrap: wrap; gap: 4px; align-items: flex-start; }
.infoBuilding { width: 88px; height: 88px; border: 2px solid #ffffff; border-radius: 6px; box-shadow: 3px 3px 3px rgb(0, 0, 0, 0.45); background: #ffffff; object-fit: cover; }
.infoEmpty { font-size: 13px; color: #555; }
.voteBlock { margin: 6px 0; }
.voteSummary { font-size: 13px; margin: 3px 0; }
.feedback { margin: 4px; font-weight: bold; }
.feedback.success { color: #0a6c0a; }
.feedback.error { color: #b00000; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
.slidePanel-enter-active, .slidePanel-leave-active { transition: all 0.2s ease-in-out, opacity 0.2s ease-in-out; overflow: hidden; max-height: 2000px; }
.slidePanel-enter-from, .slidePanel-leave-to { opacity: 0; max-height: 0; }
</style>
