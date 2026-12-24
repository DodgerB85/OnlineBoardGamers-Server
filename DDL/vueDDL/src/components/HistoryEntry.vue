<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/DDLreference.js"
import * as view from "../js/DDLview.js"
import * as replay from "../js/DDLreplay.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const { t } = useI18n()
const props = defineProps({ entry: { type: Array, required: true }, index: { type: Number, required: true } })
const store = useModelStore()
const personal = usePersonalStore()

const isAdminActor = computed(() => Number(props.entry[1]) < 0 && [rf.HIST_REWIND, rf.HIST_MISSING].includes(props.entry[0]))
const player = computed(() => (isAdminActor.value ? null : store.players[props.entry[1]]))
const playerName = computed(() => (player.value ? (player.value.displayName === rf.BOT_NAME ? player.value.name : player.value.displayName) : ""))
const actorLabel = computed(() => (isAdminActor.value ? t("history.admin") : playerName.value))
const label = computed(() => view.historyActionLabel(props.entry))
const tokens = computed(() => view.historyActionTokens(props.entry))
const separator = computed(() => [rf.HIST_END_TURN, rf.HIST_SKIP_TURN, rf.HIST_GAME_END].includes(props.entry[0]))
const showLabel = computed(() => separator.value || [rf.HIST_MISSING, rf.HIST_REWIND].includes(props.entry[0]) || !tokens.value.length)

const ariaLabel = computed(() => {
	const parts = []
	if (actorLabel.value) parts.push(actorLabel.value)
	parts.push(label.value)
	return parts.filter(Boolean).join(" ")
})

const timestamp = computed(() => {
	const seconds = store.history.slice(0, props.index + 1).reduce((total, entry) => total + (entry[2] || 0), personal.gameCreationTimestamp || 0)
	const date = new Date(seconds * 1000)
	const pad = (number) => String(number).padStart(2, "0")
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})
function clickedHistoryEntry() {
	if (store.viewSettings.showReplay) replay.goToHistoryStep(props.index)
	else replay.highlightHistoryEntry(props.index)
}
</script>

<template>
	<div class="historyEntry" :class="{ separator }" role="button" tabindex="0" :title="label" :aria-label="ariaLabel" @click="clickedHistoryEntry" @keydown.enter.prevent="clickedHistoryEntry" @keydown.space.prevent="clickedHistoryEntry">
		<span v-if="actorLabel" class="playerName" :class="{ adminTag: isAdminActor }" :style="player ? { borderColor: personal.getCorrectedColourHex(player.colour) } : {}">{{ actorLabel }}</span>
		<span v-if="showLabel" class="systemEvent">{{ label }}</span>
		<span v-for="(token, i) in tokens" :key="i" class="actionToken" :title="token.label">
			<img v-if="token.image" :src="token.image" :alt="token.label" />
			<span v-else-if="token.shape" class="piece" :class="token.shape" :style="{ backgroundColor: token.colour || (player ? personal.getCorrectedColourHex(player.colour) : '#555') }" :aria-label="token.label"></span>
			<span v-else class="location">{{ token.text }}</span>
			<b v-if="token.count !== undefined">{{ token.count }}</b>
		</span>
		<time class="timestamp">{{ timestamp }}</time>
	</div>
</template>

<style scoped>
.historyEntry { display: flex; align-items: center; gap: 5px; min-height: 40px; box-sizing: border-box; border: 1px solid #aaa; padding: 3px 5px; font-size: 13px; text-align: left; cursor: pointer; background: #fff; }
.historyEntry:hover, .historyEntry:focus-visible { outline: 2px solid #d5ad00; outline-offset: -2px; }
.playerName { font-size: 13px; font-weight: bold; border-left: 6px solid; padding-left: 4px; max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.playerName.adminTag { border-left-color: #555; color: #444; font-style: italic; }
.missingName { font-size: 12px; font-weight: bold; white-space: nowrap; }
.actionToken { display: inline-flex; align-items: center; gap: 2px; }
.actionToken img { width: 28px; height: 28px; object-fit: contain; }
.actionToken b { font-size: 16px; }
.piece { display: inline-block; width: 20px; height: 20px; border: 1px solid #222; }
.piece.energy, .piece.crew { border-radius: 50%; }
.piece.cargo { width: 24px; height: 16px; }
.location { font-size: 12px; }
.timestamp { margin-left: auto; font-size: 12px; white-space: nowrap; color: #555; }
.separator { background: #111; color: #fff; }
.separator .timestamp { color: #ddd; }
.systemEvent { font-size: 12px; }
</style>
