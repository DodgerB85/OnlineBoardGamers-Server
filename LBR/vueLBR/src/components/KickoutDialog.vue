<script setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as model from "../js/LBRmodel.js";
import * as IO from "../backend/LBR_IO.js";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const confirming = ref(false);
const submitting = ref(false);
const dismissed = ref(false);

const visible = computed(
	() =>
		!dismissed.value &&
		personal.pov >= 0 &&
		!personal.trainingGame &&
		store.game &&
		!store.game.gameOver &&
		!store.finishedGame &&
		store.replayIndex < 0 &&
		store.kickoutRequired === 2 &&
		!model.isMyTurn(),
);

const voteText = computed(() =>
	store.kickoutVoteThreshold > 1 ? t("kickout.vote", { name: model.actorName() }) : t("kickout.kick", { name: model.actorName() }),
);

async function confirmKickout() {
	submitting.value = true;
	confirming.value = false;
	try {
		const seat = model.actorSeat();
		await IO.kickout(model.actorUsername(), seat);
	} catch (error) {
		store.gameMessages.errorText = error.message || t("kickout.couldNotStart");
	} finally {
		submitting.value = false;
	}
}
</script>

<template>
	<div v-if="visible" class="kickoutDialog" role="region" :aria-label="$t('kickout.title')">
		<p>{{ $t("kickout.intro", { name: model.actorName() }) }}</p>
		<button v-if="!confirming" type="button" class="actionsLineButton" :disabled="submitting" @click="confirming = true">{{ voteText }}</button>
		<template v-else>
			<p><b>{{ $t("kickout.irreversible") }}</b></p>
			<button type="button" class="actionsLineButton" :disabled="submitting" @click="confirmKickout">{{ submitting ? $t("kickout.removing") : $t("kickout.confirm", { action: voteText }) }}</button>
		</template>
		<button type="button" class="actionsLineButton" @click="dismissed = true">{{ $t("kickout.notNow") }}</button>
	</div>
</template>

<style scoped>
.kickoutDialog {
	max-width: 900px;
	margin: 10px auto;
	padding: 10px;
	border: 2px solid #a85838;
	background: #fff4df;
	text-align: center;
}
.errorText {
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
</style>
