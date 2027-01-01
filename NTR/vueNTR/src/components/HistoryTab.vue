<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useModelStore } from "../stores/NTRstore.js"
import * as view from "../js/NTRview"
import * as replay from "../js/NTRreplay"
import { actionDetail, historyPhaseLabel, markHistoryHeaders, phaseHistoryRows, sideKey, sideOfSeat } from "../js/NTRui"
import { t } from "../i18n"
import UnitBlock from "./UnitBlock.vue"

const store = useModelStore()
const state = computed(() => store.engineState)
const newestFirst = ref(true)
const toggleNewestFirst = ref(true)
let sortTimer = null
const historyPanel = ref(null)
let previousFocus = null

const sideLabel = (side) => (side === "allied" ? t("map.allied") : side === "french" ? t("map.french") : "")
const sideName = (seat) => sideKey(sideOfSeat(state.value, seat))
const sideForSeat = (index) => sideKey(state.value?.players?.[index]?.side) ?? (Number(index) === 0 ? "allied" : "french")

function formatWhen(at) {
  if (!Number.isFinite(Number(at))) return ""
  const d = new Date(Number(at))
  const pad = (n) => String(n).padStart(2, "0")
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const historyRows = computed(() =>
  phaseHistoryRows(store.history.map((entry, index) => ({
    ...entry,
    index,
    when: formatWhen(entry.at),
    detail: actionDetail(entry.raw, t),
  }))),
)

const finalRows = computed(() => {
  if (!store.isGameOver) return []
  const current = state.value
  return store.players.map((_, seat) => {
    const side = sideName(seat)
    const enginePlayer = current?.players?.find((player) => player.side === sideOfSeat(current, seat))
    return {
      seat,
      side,
      name: store.players[seat]?.name ?? store.playerNames[seat] ?? "",
      morale: enginePlayer?.morale ?? (side ? store.board.morale[side] : 0) ?? 0,
      winner: store.victory?.winner ? store.victory.winner === side : store.winnerSeats?.includes(seat) === true,
    }
  })
})

const entries = computed(() => {
  const list = [{ welcome: true }, ...historyRows.value]
  if (store.isGameOver) list.push({ final: true })
  return markHistoryHeaders(newestFirst.value ? list.toReversed() : list)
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
  historyPanel.value?.focus({ preventScroll: true })
}, { flush: "post" })

function close() {
  store.viewSettings.showHistory = false
  store.clearHistoryHighlights()
  nextTick(() => { if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true }) })
}

function seek(entry) {
  if (entry.welcome || entry.final || entry.index === undefined) return
  if (store.viewSettings.showReplay) {
    if (!store.viewSettings.generatingReplay && store.replayState) replay.goToHistoryStep(entry.index)
    return
  }
  replay.highlightHistoryEntry(entry.index)
}

onBeforeUnmount(() => store.clearHistoryHighlights())

function isCurrent(entry) {
  return entry.index !== undefined && store.viewSettings.showReplay && store.replayState && store.replayIndex === entry.index + 1
}

function findReplayPosition() {
  historyPanel.value?.querySelector(".currentReplay")?.scrollIntoView({ block: "center" })
}
</script>

<template>
  <transition name="fade">
    <div id="history" ref="historyPanel" v-if="store.viewSettings.showHistory" tabindex="-1" :aria-label="t('historyTab.aria')" @keydown.esc.stop.prevent="close">
      <div class="historyControls">
        <div id="historyToggleDiv">
          <span>{{ t("historyTab.oldestFirst") }}</span>
          <label class="switch"><input type="checkbox" v-model="toggleNewestFirst" :aria-label="t('historyTab.newestFirst')" /><span class="slider round"></span></label>
          <span>{{ t("historyTab.newestFirst") }}</span>
        </div>
      </div>
      <p v-if="store.viewSettings.showReplay" class="replayHint">
        <span>{{ t("history.replayMode") }}</span>
        <button type="button" @click="findReplayPosition">{{ t("history.findCurrent") }}</button>
      </p>
      <div id="historyMainDiv">
        <template v-for="entry in entries" :key="entry.welcome ? 'welcome' : entry.final ? 'final' : 'action-' + entry.index">
          <div v-if="entry.showHeader" class="turnHeader">{{ historyPhaseLabel(entry, t) }}</div>

          <div v-if="entry.welcome" class="welcomeCard">
            <div class="welcomeTitle">{{ t("history.welcome") }}</div>
            <div class="welcomePlayers">
              <span v-for="(player, seat) in store.players" :key="seat" class="historyPlayerName" :style="{ backgroundColor: sideName(seat) ? view.getMoraleColor(sideName(seat)) : '#777' }">{{ player.name || player.username }}</span>
            </div>
          </div>

          <div v-else-if="entry.final" class="finalCard">
            <div class="finalTitle">{{ t("history.finalScore") }}</div>
            <div v-for="row in finalRows" :key="row.seat" class="finalRow" :class="{ winner: row.winner }">
              <span class="sideDot" :style="{ backgroundColor: row.side ? view.getMoraleColor(row.side) : '#777' }"></span>
              <span class="finalName">{{ row.name }}</span>
              <span class="finalSide">{{ row.side ? t("map." + row.side) : t("player.choosingSides") }}</span>
              <b class="finalMorale">{{ row.morale }}</b>
            </div>
          </div>

          <div
            v-else
            class="log"
            :class="{ currentReplay: isCurrent(entry), selectableReplay: true, turnRow: entry.action === 'EndTurn' }"
            role="button"
            tabindex="0"
            :aria-current="isCurrent(entry) ? 'step' : undefined"
            @click="seek(entry)"
            @keydown.enter.prevent="seek(entry)"
            @keydown.space.prevent="seek(entry)"
          >
            <div class="logMain">
              <span class="historyPlayerName" :style="{ backgroundColor: entry.side ? view.getMoraleColor(entry.side) : '#777' }">{{ entry.player }}</span>
              <span class="actionText">{{ t("history.actions." + entry.action) }}</span>
              <span v-if="entry.detail" class="locationHint">{{ entry.detail }}</span>
              <span v-if="entry.when" class="historyTimestamp">{{ entry.when }}</span>
            </div>

            <div v-if="entry.report" class="historyReport">
              <div v-if="entry.report.leaders?.length" class="reportLine">
                <span>{{ t("history.report.leadersLabel") }}</span>
                <UnitBlock v-for="(face, i) in entry.report.leaders" :key="'l' + i" :face="face" :side="sideForSeat(entry.report.attacker)" size="sm" />
              </div>
              <div v-if="entry.report.counter?.length" class="reportLine">
                <span>{{ t("history.report.counterLabel") }}</span>
                <UnitBlock v-for="(face, i) in entry.report.counter" :key="'c' + i" :face="face" :side="sideForSeat(1 - entry.report.attacker)" size="sm" />
              </div>
              <div v-if="entry.report.finalResult !== undefined" class="reportLine">
                {{ t("history.report.final", { result: entry.report.finalResult, side: sideLabel(sideForSeat(entry.report.attackerWon ? entry.report.attacker : 1 - entry.report.attacker)) }) }}
              </div>
              <div v-else-if="entry.report.initialResult !== undefined" class="reportLine">{{ t("cost.initial") }}: {{ entry.report.initialResult }}</div>
              <div v-if="entry.report.account?.length" class="reportLine">
                <span v-for="(term, i) in entry.report.account" :key="'acc' + i" class="accountTerm">{{ t("account." + term.kind) }} {{ term.value > 0 ? "+" + term.value : term.value }}</span>
              </div>
              <template v-for="seat in [0, 1]" :key="'loss' + seat">
                <div v-if="entry.report.losses?.some((loss) => loss.seat === seat)" class="reportLine">
                  <span>{{ sideLabel(sideForSeat(seat)) }} {{ t("history.report.lossesLabel") }}</span>
                  <span v-for="(loss, i) in entry.report.losses.filter((item) => item.seat === seat)" :key="i" class="lossItem">
                    <UnitBlock :face="loss.face" :side="sideForSeat(seat)" size="sm" />
                    <span>−{{ loss.steps }}</span>
                  </span>
                </div>
                <div v-if="entry.report.morale?.[seat]" class="reportLine">{{ t("history.report.morale", { side: sideLabel(sideForSeat(seat)), change: entry.report.morale[seat] }) }}</div>
              </template>
            </div>
          </div>
        </template>
      </div>
    </div>
  </transition>
</template>

<style scoped>
#history { position: fixed; padding-top: 5px; left: 2px; top: var(--game-panel-top, 60px); width: 420px; max-width: calc(100vw - 4px); max-height: calc(100vh - var(--game-panel-top, 60px) - 12px); box-sizing: border-box; z-index: 9999; border: 2px solid black; background-color: #d4eafd; overflow-y: auto; text-align: center; outline: none; scroll-padding-bottom: 8px; font-size: 14px; font-weight: 400; }
.historyControls { background: #d4eafd; position: sticky; top: 0; z-index: 1; }
#historyToggleDiv { display: flex; align-items: center; justify-content: center; padding: 4px; background: #d4eafd; font-size: 14px; font-weight: 400; }
.switch { position: relative; display: inline-block; width: 50px; height: 28px; margin: 0 8px; flex-shrink: 0; }
.switch input { opacity: 0; width: 0; height: 0; }
.slider { position: absolute; cursor: pointer; inset: 0; background-color: #2196f3; transition: .4s; border-radius: 34px; }
.slider:before { position: absolute; content: ""; height: 22px; width: 22px; left: 3px; bottom: 3px; background-color: white; transition: .4s; border-radius: 50%; }
input:checked + .slider:before { transform: translateX(22px); }
input:focus-visible + .slider { outline: 2px solid black; outline-offset: 2px; }
#historyMainDiv { display: flex; flex-direction: column; gap: 4px; padding: 4px 5px 8px; }
.turnHeader { margin-top: 4px; padding: 3px 6px; border-left: 3px solid #177daf; border-radius: 3px; background: #c4dff7; color: #1a2f42; font-size: 12px; font-weight: bold; text-align: left; }
.turnHeader:first-child { margin-top: 0; }
.welcomeCard { margin: 0; padding: 8px; border: 1px solid #8aa9bd; border-radius: 3px; background: #edf6fd; text-align: center; }
.welcomeTitle { font-weight: bold; margin-bottom: 4px; }
.welcomePlayers { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; }
.log { direction: ltr; margin: 0; border: 1px solid #667; border-radius: 3px; text-align: left; padding: 4px 6px; background-color: #edf6fd; cursor: pointer; line-height: 1.35; }
.log:hover { border-color: #177daf; background: #e3f1fb; }
.log.turnRow { background: #333; border-color: #333; color: #fff; }
.log.turnRow .actionText { font-weight: normal; }
.log.turnRow .historyTimestamp { color: #ddd; }
.log.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.logMain { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.actionText { font-weight: 500; }
.locationHint { color: #355; font-size: 12px; }
.historyTimestamp { margin-left: auto; color: #556; font-size: 11px; white-space: nowrap; }
.historyPlayerName { display: inline-block; flex-shrink: 0; white-space: nowrap; color: white; border: 1px solid black; padding: 0 5px; font-size: 12px; line-height: 1.4; }
.historyReport { margin-top: 3px; padding-top: 3px; border-top: 1px solid #c8d8e4; display: flex; flex-direction: column; gap: 2px; }
.reportLine { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px; color: #334; }
.accountTerm { padding: 0 3px; border: 1px solid #c8d8e4; border-radius: 2px; white-space: nowrap; }
.lossItem { display: inline-flex; align-items: center; gap: 2px; margin-right: 4px; }
.finalCard { border: 2px solid #333; border-radius: 4px; background: #fff9e9; padding: 6px 8px; text-align: left; }
.finalTitle { font-weight: bold; margin-bottom: 4px; }
.finalRow { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.finalRow.winner { font-weight: bold; }
.sideDot { width: 10px; height: 10px; border-radius: 50%; border: 1px solid #222; }
.finalName { flex: 1; }
.finalSide { color: #555; font-size: 12px; }
.finalMorale { min-width: 2em; text-align: right; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px; margin: 0; padding: 4px 8px; font-size: 13px; }
.replayHint button { font: inherit; padding: 3px 6px; border: 1px solid #177daf; border-radius: 3px; background: #edf6fd; cursor: pointer; }
.selectableReplay { cursor: pointer; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.3s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 1050px) { .switch { height: 32px; }.slider { top: 2px; bottom: 2px; } }
</style>
