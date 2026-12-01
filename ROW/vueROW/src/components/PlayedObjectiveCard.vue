<script setup>
import { useI18n } from "vue-i18n"
import CardView from "./CardView.vue"

defineProps({ card: { type: Object, required: true }, outcome: { type: Object, default: null } })
const { t } = useI18n()
</script>

<template>
	<div class="playedObjective">
		<CardView :card="card" zoom />
		<span v-if="outcome" class="outcome" :class="{ met: outcome.met }" role="img" :aria-label="t(outcome.met ? 'row.playerTable.objectiveMet' : 'row.playerTable.objectiveMissed')" :title="t(outcome.met ? 'row.playerTable.objectiveMet' : 'row.playerTable.objectiveMissed')"><span aria-hidden="true">{{ outcome.met ? '✓' : '×' }}</span></span>
	</div>
</template>

<style scoped>
.playedObjective { position: relative; flex: none; width: 82px; }
.outcome { position: absolute; left: 2px; top: 2px; width: 22px; height: 22px; border-radius: 2px; background: #fff; color: #c52f28; font-size: 25px; font-weight: bold; line-height: 22px; text-align: center; box-shadow: 0 1px 2px #0005; }
.outcome.met { color: #188329; font-size: 23px; }
</style>
