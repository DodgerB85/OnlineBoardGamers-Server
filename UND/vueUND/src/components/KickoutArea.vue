<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js"
import * as controller from "../js/UNDcontroller.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import TurnNudge from "./utils/TurnNudge.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const confirming = ref(false)
const submitting = ref(false)
const now = ref(Date.now())
const flexiSeconds = ref(0)
let timer
const FLEXI_BANK_SECONDS = 24 * 60 * 60

const state = computed(() => {
	void store.version
	return store.game
})
const target = computed(() => {
	if (!state.value || state.value.current === null || state.value.current === undefined) return ""
	return view.seatName(state.value.current)
})
const voterName = computed(() => (personal.pov >= 0 ? view.seatName(personal.pov) : personal.name))
const myVote = computed(() => {
	if (personal.pov < 0) return null
	const vote = store.kickoutVotesData?.[voterName.value]
	return vote?.[0] === target.value ? vote : null
})
const voters = computed(() =>
	Object.entries(store.kickoutVotesData ?? {})
		.filter(([voter, vote]) => voter !== target.value && vote?.[0] === target.value)
		.map(([voter]) => voter),
)
const soloRemaining = computed(() => {
	if (!myVote.value) return 0
	return Math.max(0, Math.ceil((myVote.value[1] + rf.KICKOUT_SOLO_DELAY_MS - now.value) / 1000))
})
const canKickoutNow = computed(() => store.kickoutVoteThreshold <= 1 || (!!myVote.value && soloRemaining.value === 0))
const isLastVote = computed(() => !myVote.value && voters.value.length + 1 >= store.kickoutVoteThreshold)
const ended = computed(() => personal.finishedGame || state.value?.phase === rf.PHASE.GAME_OVER)

function computeFlexiSeconds() {
	const entries = personal.kickoutFlexiData ?? []
	const used = entries.find((entry) => Array.isArray(entry) && entry[0] === target.value)?.[1] ?? 0
	return Math.max(0, FLEXI_BANK_SECONDS - Number(used || 0) + Number(personal.secondsToNextKickout || 0))
}
watch(
	() => [personal.kickoutRequired, target.value, personal.secondsToNextKickout, personal.kickoutFlexiData],
	() => (flexiSeconds.value = personal.kickoutRequired === 1 ? computeFlexiSeconds() : 0),
	{ immediate: true, deep: true },
)
const visible = computed(
	() =>
		personal.kickoutRequired > 0 &&
		!personal.finishedGame &&
		personal.pov >= 0 &&
		!personal.trainingGame &&
		!!state.value &&
		!ended.value &&
		!store.viewSettings.showReplay &&
		(!controller.canAct() || (SUPER_USERS.includes(personal.name) && target.value !== voterName.value)) &&
		target.value !== "" &&
		!store.missingPlayers.includes(personal.name) &&
		!store.missingPlayers.includes(target.value),
)

function duration(seconds) {
	return `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
}
function cancel() {
	personal.kickoutRequired = 0
	confirming.value = false
}
async function keepInGame() {
	submitting.value = true
	try {
		await controller.passKickout()
	} finally {
		submitting.value = false
	}
}
async function vote() {
	if (!canKickoutNow.value && !isLastVote.value) {
		submitting.value = true
		try {
			await controller.kickoutPlayer(target.value)
		} finally {
			submitting.value = false
		}
		return
	}
	confirming.value = true
}
async function confirmKickout() {
	submitting.value = true
	try {
		await controller.kickoutPlayer(target.value)
		confirming.value = false
	} finally {
		submitting.value = false
	}
}
watch(() => [personal.latestUpdate, personal.kickoutRequired, target.value], () => (confirming.value = false))
onMounted(() => {
	if (personal.finishedGame) return
	timer = setInterval(() => {
		if (personal.finishedGame) {
			clearInterval(timer)
			timer = null
			return
		}
		now.value = Date.now()
		if (personal.kickoutRequired === 1) flexiSeconds.value = Math.max(0, flexiSeconds.value - 1)
	}, 1000)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
	<div v-if="visible" id="kickoutArea">
		<template v-if="confirming">
			<div>{{ t("und.kickout.removeWarning", { player: view.displayName(target) }) }}</div>
			<div>{{ t("und.kickout.chatHint") }}</div>
			<TurnNudge v-if="!store.viewSettings.showReplay && personal.gameID > 0 && personal.pov >= 0 && !personal.trainingGame" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />
			<button type="button" class="actionsLineButton ko" :disabled="submitting" @click="confirmKickout">{{ t("und.kickout.kickOut", { player: view.displayName(target) }) }}</button>
			<button type="button" class="actionsLineButton ko" :disabled="submitting" @click="confirming = false">{{ t("app.back") }}</button>
		</template>
		<template v-else-if="personal.kickoutRequired === 1">
			<div>{{ t("und.kickout.standardTimeUsed", { player: view.displayName(target) }) }}</div>
			<div :class="{ kickoutTimerBlink: flexiSeconds < 60 }">{{ t("und.kickout.flexTime", { time: duration(flexiSeconds) }) }}</div>
			<div>{{ t("und.kickout.forMoreInfo") }} <b><a href="/help/" target="_blank">{{ t("und.kickout.help") }}</a></b></div>
		</template>
		<template v-else>
			<div>{{ t("und.kickout.timedOut", { player: view.displayName(target) }) }}</div>
			<div>{{ t("und.kickout.votes", { votes: voters.length, threshold: store.kickoutVoteThreshold, voters: voters.join(", ") || t("und.kickout.none") }) }}</div>
			<template v-if="canKickoutNow || isLastVote">
				<button type="button" class="actionsLineButton ko" :disabled="submitting" @click="vote">{{ t("und.kickout.confirmKickout") }}</button>
			</template>
			<template v-else>
				<div v-if="myVote">{{ t("und.kickout.voted", { time: duration(soloRemaining) }) }}</div>
				<button v-else type="button" class="actionsLineButton ko" :disabled="submitting" @click="vote">{{ t("und.kickout.voteToKick", { player: view.displayName(target) }) }}</button>
			</template>
			<TurnNudge v-if="!store.viewSettings.showReplay && personal.gameID > 0 && personal.pov >= 0 && !personal.trainingGame" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />
			<button type="button" class="actionsLineButton ko" @click="cancel">{{ t("und.kickout.notNow") }}</button>
			<button type="button" class="actionsLineButton ko" :disabled="submitting" @click="keepInGame">{{ t("und.kickout.keepInGame", { name: view.displayName(target) }) }}</button>
		</template>
	</div>
</template>

<style scoped>
#kickoutArea { margin: 8px auto; max-width: 640px; background: #fff0d6; border: 2px solid #cc7a00; border-radius: 6px; padding: 8px 10px; font-size: 13px; }
#kickoutArea div { margin-bottom: 4px; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 0%, 100% { color: red; } 50% { color: inherit; } }
.ko { margin: 4px; }
.ko:disabled { opacity: 0.5; cursor: default; }
</style>
