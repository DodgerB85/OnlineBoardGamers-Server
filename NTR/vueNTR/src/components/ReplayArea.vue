<script setup>
import { computed, nextTick, ref } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import * as replay from '../js/NTRreplay'
import * as view from '../js/NTRview'
import { actionDetail, historyPhaseLabel, phaseHistoryRows } from '../js/NTRui'

const store = useModelStore()
const copyMessage = ref('')
const last = computed(() => store.actions.length)
// replayIndex counts the actions applied: 0 is the opening position, `last` the live one.
const shown = computed(() => (store.replayState ? store.replayIndex : last.value))
const taggedHistory = computed(() => phaseHistoryRows(store.history))
const shownEntry = computed(() => (shown.value > 0 ? store.history[shown.value - 1] : null))
const shownMeta = computed(() => (shown.value > 0 ? taggedHistory.value[shown.value - 1] : null))
const action = computed(() => (shownEntry.value ? t('history.actions.' + shownEntry.value.action) : t('replay.opening')))
const detail = computed(() => actionDetail(shownEntry.value?.raw, t))
const phaseLabel = computed(() => historyPhaseLabel(shownMeta.value, t))
const myLastMove = computed(() => replay.previousOwnMoveIndex())

function backToMyLastMove() {
  if (myLastMove.value !== null) replay.jumpTo(myLastMove.value)
}

function copyToClipboard() {
  const textToCopy = `${window.location.origin}/NTR/${store.gameID}/replay/${shown.value + 1}/`
  const textarea = document.createElement('textarea')
  textarea.value = textToCopy
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)

  copyMessage.value = t('replay.copiedToClipboard', { url: textToCopy })
  nextTick(() => {
    const button = document.getElementById('copyURLbutton')
    const popup = document.getElementById('popup')
    clearTimeout(popup.fadeTimeout)
    popup.style.opacity = '1'
    popup.style.display = 'block'
    const buttonRect = button.getBoundingClientRect()
    const popupRect = popup.getBoundingClientRect()
    const below = buttonRect.bottom + 10
    const offsetTop = below + popupRect.height <= window.innerHeight ? below : buttonRect.top - popupRect.height - 10
    const offsetLeft = Math.max(10, Math.min(window.innerWidth - popupRect.width - 10, buttonRect.left + (buttonRect.width - popupRect.width) / 2))
    popup.style.top = offsetTop + 'px'
    popup.style.left = offsetLeft + 'px'
    popup.fadeTimeout = setTimeout(() => {
      popup.style.opacity = '0'
      setTimeout(() => { popup.style.display = 'none' }, 300)
    }, 2000)
  })
}
</script>

<template>
  <div v-if="store.viewSettings.generatingReplay" class="progress-bar" id="progressBarID" role="progressbar" :aria-valuenow="store.viewSettings.replayProgress">
    <div id="pBarEl" :style="{ width: store.viewSettings.replayProgress + '%' }"></div>
    <span id="pBarTextEl">{{ store.viewSettings.replayProgress }}%</span>
  </div>
  <div id="replayArea" :class="{ replayAtBottom: store.viewSettings.replayAtBottom }" :aria-label="t('replay.title')" v-if="store.viewSettings.showReplay && !store.viewSettings.generatingReplay">
    <b>{{ t("replay.title") }}</b>
    <button v-if="store.pov >= 0" class="actionsLineButton" :disabled="myLastMove === null" @click="backToMyLastMove">{{ t("replay.backToMyLastMove") }}</button>
    <button class="actionsLineButton" :disabled="shown <= 0" @click="replay.jumpTo(0)">|&lt;</button>
    <button class="actionsLineButton" :disabled="shown <= 0" @click="replay.jumpTo(shown - 5)">&lt;&lt;</button>
    <button class="actionsLineButton" :disabled="shown <= 0" @click="replay.performStep(-1)">&lt;</button>
    <input :aria-label="t('replay.stepAria')" type="range" min="0" :max="last" :value="shown" @input="replay.jumpTo(Number($event.target.value))" />
    <span class="replayStepSpan">{{ shown }} / {{ last }}</span>
    <button class="actionsLineButton" :disabled="shown >= last" @click="replay.performStep(1)">&gt;</button>
    <button class="actionsLineButton" :disabled="shown >= last" @click="replay.jumpTo(shown + 5)">&gt;&gt;</button>
    <button class="actionsLineButton" :disabled="shown >= last" @click="replay.jumpTo(last)">&gt;|</button>
    <button class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ t("topMenu.history") }}</button>
    <button class="actionsLineButton" :aria-label="t('replay.moveUi')" :title="t('replay.moveUi')" @click="store.viewSettings.replayAtBottom = !store.viewSettings.replayAtBottom">{{ store.viewSettings.replayAtBottom ? "▲" : "▼" }}</button>
    <button id="copyURLbutton" class="actionsLineButton" @click="copyToClipboard">{{ t('replay.copyUrl') }}</button>
    <button class="actionsLineButton" @click="store.viewSettings.showReplay = false">{{ t('replay.exitReplay') }}</button>
    <div id="popup" class="popup">{{ copyMessage }}</div>
    <div class="replayActionLine">
      <div class="replaySummary">
        <span v-if="phaseLabel" class="replayPhase">{{ phaseLabel }}</span>
        <span v-if="shownEntry" class="historyPlayerName" :style="{ backgroundColor: shownEntry.side ? view.getMoraleColor(shownEntry.side) : '#777' }">{{ shownEntry.player }}</span>
        <span>{{ action }}</span>
        <span v-if="detail" class="replayDetail">{{ detail }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.progress-bar { border-radius: 5px; width: 80%; margin: auto; background-color: #999; height: 30px; position: relative; }
.progress-bar div { border-radius: 5px; background-color: #1f1f85; height: 30px; width: 0%; }
.progress-bar span { position: absolute; top: 0; left: 0; display: block; width: 100%; text-align: center; color: #fff; margin-top: 5px; font-family: Verdana; }
#replayArea { position: sticky; top: 0; z-index: 9998; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; max-width: calc(100vw - 24px); box-sizing: border-box; }
#replayArea.replayAtBottom { top: auto; bottom: 0; }
#replayArea input { width: min(300px, 35vw); }
.replayStepSpan { min-width: 80px; font-weight: bold; }
.replayActionLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 6px; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.historyPlayerName { display: inline-block; flex-shrink: 0; white-space: nowrap; color: white; border: 1px solid black; padding: 1px 6px; font-size: 0.9em; line-height: 1.4; }
.replayPhase { display: inline-block; flex-shrink: 0; padding: 1px 6px; border: 1px solid #6f9fc2; border-radius: 3px; background: #dbeafa; color: #1a2f42; font-size: 0.85em; font-weight: bold; line-height: 1.4; white-space: nowrap; }
.replayDetail { flex-shrink: 0; color: #355; font-size: 0.9em; }
.replaySummary > span:last-child { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; text-align: center; }
.actionsLineButton { margin: 0; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
.popup { position: fixed; z-index: 10000; background-color: #f7f7f7; padding: 10px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); opacity: 0; transition: opacity 0.3s; }
@media (max-width: 1050px) { .actionsLineButton, #replayArea input { min-height: 44px; box-sizing: border-box; } }
</style>
