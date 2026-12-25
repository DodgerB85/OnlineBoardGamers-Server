<script setup>
/**
 * Kickout vote panel, modelled on vueFCM's ActionArea kickout flow (the more
 * robust reference): a timed-out player is voted out once a majority of the
 * remaining players agree, or immediately in a 2-player game / with a 2-day-old
 * solo vote.
 */
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"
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

const target = computed(() => store.game?.currentPlayer ?? "")
const voterName = computed(() => window.initData?.playerNames?.[personal.pov] ?? personal.name)
const myVote = computed(() => {
	if (personal.pov < 0) return null
	const vote = store.kickoutVotesData?.[voterName.value]
	return vote?.[0] === target.value ? vote : null
})
const voters = computed(() =>
	Object.entries(store.kickoutVotesData ?? {})
		.filter(([voter, vote]) => voter !== target.value && vote?.[0] === target.value)
		.map(([voter]) => voter)
)
const soloRemaining = computed(() => {
	if (!myVote.value) return 0
	return Math.max(0, Math.ceil((myVote.value[1] + rf.KICKOUT_SOLO_DELAY_MS - now.value) / 1000))
})
const canKickoutNow = computed(() => store.kickoutVoteThreshold <= 1 || (!!myVote.value && soloRemaining.value === 0))
const isLastVote = computed(() => !myVote.value && voters.value.length + 1 >= store.kickoutVoteThreshold)

/**
 * The timed-out player's remaining 24h bank. At flexi stage the standard
 * deadline has passed, so secondsToNextKickout is negative by the overtime.
 */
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
		!!store.game &&
		!store.game.isEnded() &&
		(!controller.canAct() || (rf.SUPER_USERS.includes(personal.name) && target.value !== voterName.value)) &&
		target.value !== "" &&
		!store.missingPlayers.includes(personal.name) &&
		!store.missingPlayers.includes(target.value)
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
		if (personal.finishedGame) { clearInterval(timer); timer = null; return }
		now.value = Date.now()
		if (personal.kickoutRequired === 1) flexiSeconds.value = Math.max(0, flexiSeconds.value - 1)
	}, 1000)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
	<div v-if="visible" id="kickoutArea">
		<template v-if="confirming">
			<div>{{ t('kickout.removeWarning', { player: target }) }}</div>
			<div>{{ t('kickout.chatHint') }}</div>
			<TurnNudge v-if="!store.viewSettings.showReplay && personal.gameID > 0 && personal.pov >= 0 && !personal.trainingGame" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />
			<button class="actionsLineButton ko" :disabled="submitting" @click="confirmKickout">{{ t('kickout.kickOut', { player: target }) }}</button>
			<button class="actionsLineButton ko" :disabled="submitting" @click="confirming = false">{{ t('app.back') }}</button>
		</template>
		<template v-else-if="personal.kickoutRequired === 1">
			<div>{{ t('kickout.standardTimeUsed', { player: target }) }}</div>
			<div :class="{ kickoutTimerBlink: flexiSeconds < 60 }">{{ t('kickout.flexTime', { time: duration(flexiSeconds) }) }}</div>
			<div>{{ t('kickout.forMoreInfo') }} <b><a href="/help/" target="_blank">{{ t('kickout.help') }}</a></b></div>
		</template>
		<template v-else>
			<div>{{ t('kickout.timedOut', { player: target }) }}</div>
			<template v-if="canKickoutNow || isLastVote">
				<div>{{ t('kickout.votes', { votes: voters.length, threshold: store.kickoutVoteThreshold, voters: voters.join(", ") || t('kickout.none') }) }}</div>
				<button class="actionsLineButton ko" :disabled="submitting" @click="vote">{{ t('kickout.confirmKickout') }}</button>
			</template>
			<template v-else>
				<div>{{ t('kickout.votes', { votes: voters.length, threshold: store.kickoutVoteThreshold, voters: voters.join(", ") || t('kickout.none') }) }}</div>
				<div v-if="myVote">{{ t('kickout.voted', { player: target, time: duration(soloRemaining) }) }}</div>
				<button v-else class="actionsLineButton ko" :disabled="submitting" @click="vote">{{ t('kickout.voteToKick', { player: target }) }}</button>
			</template>
			<TurnNudge v-if="!store.viewSettings.showReplay && personal.gameID > 0 && personal.pov >= 0 && !personal.trainingGame" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />
			<button class="actionsLineButton ko" @click="cancel">{{ t('kickout.notNow') }}</button>
			<button class="actionsLineButton ko" :disabled="submitting" @click="keepInGame">{{ t('kickout.keepInGame', { name: target }) }}</button>
		</template>
	</div>
</template>

<style scoped>
#kickoutArea {
	margin: 8px auto;
	max-width: 640px;
	background: #fff0d6;
	border: 2px solid #cc7a00;
	border-radius: 6px;
	padding: 8px 10px;
	font-size: 13px;
}
#kickoutArea div { margin-bottom: 4px; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 0%, 100% { color: red; } 50% { color: inherit; } }
.ko { margin: 4px; }
.ko:disabled { opacity: 0.5; cursor: default; }
</style>
