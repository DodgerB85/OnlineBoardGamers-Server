<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import PieceView from "./PieceView.vue"

const store = useModelStore()
const { t } = useI18n()
const lastCombat = computed(() => {
	const end = store.viewSettings.showReplay ? Math.max(0, store.replayIndex) : store.history.length
	return store.history.slice(0, end).findLast((row) => row[0] === rf.HIST_PLAY && (row[3]?.totalDefence !== undefined || row[3]?.blastResults?.length))
})
const results = computed(() => {
	const params = lastCombat.value?.[3]
	if (!params) return []
	if (params.action === "BLAST") return params.blastResults ?? []
	return [{ unitId: params.targetUnitId, dice: params.dice ?? [], defence: params.totalDefence, hit: params.hit }]
})
</script>

<template>
	<div v-if="lastCombat" class="combatFeedback" role="status" aria-live="polite">
		<div>{{ t("und.combat.lastAttack") }}: {{ view.seatLabel(lastCombat[1]) }} · {{ view.actionLabel(lastCombat[3].action) }}</div>
		<div v-for="(result, index) in results" :key="index" class="combatResult" :aria-label="`${view.unitName(result.unitId)}: ${result.dice.join(', ')} — ${t(result.hit ? 'und.history.hit' : 'und.history.miss')}`">
			<span class="combatUnit" :title="view.unitName(result.unitId)"><PieceView kind="unit" :id="result.unitId" /></span>
			<span v-for="(die, dieIndex) in result.dice" :key="dieIndex" class="combatDie">{{ die }}</span>
			<span v-if="result.defence !== undefined">{{ t("und.combat.defence", { total: result.defence }) }}</span>
			<strong>{{ t(result.hit ? "und.history.hit" : "und.history.miss") }}</strong>
		</div>
	</div>
</template>

<style scoped>
.combatFeedback { border-top: 1px solid #a9c4d8; padding-top: 5px; font-size: 12px; }
.combatResult { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 5px; margin-top: 4px; }
.combatUnit { width: 32px; height: 32px; }
.combatDie { display: inline-flex; align-items: center; justify-content: center; width: 25px; height: 25px; border: 1px solid #333; border-radius: 4px; background: #fffdf4; font-weight: bold; color: #17384d; }
</style>
