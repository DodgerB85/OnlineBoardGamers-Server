<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import PieceView from "./PieceView.vue"

const store = useModelStore()
const { t } = useI18n()
const objectives = computed(() => store.game ? view.scenarioObjectives(store.game) : [])
const progress = computed(() => store.game ? view.missionProgress(store.game) : [])
</script>

<template>
	<section v-if="store.game" class="missionStatus" :aria-label="t('und.mission.title')">
		<div v-for="goal in objectives" :key="goal.seat" class="missionGoal">
			<span class="seatChip" :style="{ backgroundColor: view.seatColour(goal.seat) }">{{ view.seatLabel(goal.seat) }}</span>
			<span>{{ goal.text }}</span>
		</div>
		<div v-for="row in progress" :key="row.label" class="missionProgress">
			<span>{{ row.label }}</span>
			<span v-for="id in row.units" :key="id" class="missionUnit" :title="view.unitName(id)" role="img" :aria-label="view.unitName(id)"><PieceView kind="unit" :id="id" /></span>
			<span v-if="!row.units.length">{{ t("app.empty") }}</span>
		</div>
	</section>
</template>

<style scoped>
.missionStatus { border: 1px solid #9fbfd6; border-radius: 6px; background: rgba(255, 255, 255, .58); padding: 6px 8px; font-size: 12px; text-align: left; }
.missionGoal, .missionProgress { display: flex; align-items: center; gap: 5px; margin: 3px 0; }
.missionProgress { flex-wrap: wrap; border-top: 1px solid #a9c4d8; padding-top: 4px; }
.seatChip { color: white; padding: 1px 5px; border-radius: 3px; }
.missionUnit { width: 34px; height: 34px; }
</style>
