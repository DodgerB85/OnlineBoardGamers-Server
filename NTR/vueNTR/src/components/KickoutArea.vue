<script setup>
// The player on turn has run out of time. Two players means no vote: the other one decides alone.
import { computed, ref, watch } from "vue"
import * as IO from "../backend/NTR_IO"
import { useModelStore } from "../stores/NTRstore.js"
const store = useModelStore()

const FLEXI_BANK_SECONDS = 24 * 60 * 60
const confirming = ref(false)
const submitting = ref(false)
const target = computed(() => store.players[store.activeSeats[0]])
const visible = computed(() => store.kickoutRequired > 0 && store.pov >= 0 && !store.practice && !store.isGameOver && !store.viewSettings.showReplay && !!target.value && target.value.seat !== store.pov)
// secondsToNextKickout is the standard deadline: negative by the overtime once Flex-Time runs.
const flexTime = computed(() => {
	const used = store.kickoutFlexiData.find(([name]) => name === target.value.username)?.[1] ?? 0
	const seconds = Math.max(0, FLEXI_BANK_SECONDS - used + Math.min(0, store.secondsToNextKickout))
	return `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`
})
watch(() => store.latestUpdate, () => (confirming.value = false))

async function run(request) {
	submitting.value = true
	await request()
	submitting.value = false
	confirming.value = false
}
</script>

<template>
	<div v-if="visible" id="kickoutArea" role="region">
		<div v-if="store.kickoutRequired === 1">{{ $t("kickout.flexTime", { player: target.name, time: flexTime }) }}</div>
		<template v-else-if="confirming">
			<div>{{ $t("kickout.warning", { player: target.name }) }}</div>
			<button class="actionsLineButton" :disabled="submitting" @click="run(() => IO.kickout(target.seat))">{{ $t("kickout.kickOut", { player: target.name }) }}</button>
			<button class="actionsLineButton" :disabled="submitting" @click="confirming = false">{{ $t("common.cancel") }}</button>
		</template>
		<template v-else>
			<div>{{ $t("kickout.timedOut", { player: target.name }) }}</div>
			<button class="actionsLineButton" :disabled="submitting" @click="confirming = true">{{ $t("kickout.kickOut", { player: target.name }) }}</button>
			<button class="actionsLineButton" :disabled="submitting" @click="run(IO.passKickout)">{{ $t("kickout.keep", { player: target.name }) }}</button>
		</template>
	</div>
</template>

<style scoped>
#kickoutArea { margin: 8px auto; max-width: 640px; padding: 8px 10px; border: 2px solid #cc7a00; border-radius: 6px; background: #fff0d6; }
#kickoutArea .actionsLineButton { margin: 4px; }
</style>
