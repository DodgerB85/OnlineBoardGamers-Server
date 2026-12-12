<script setup>
import { ref } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import * as IO from "../backend/LBR_IO.js";

const store = useModelStore();
const { t } = useI18n();
const text = ref(store.notes || "");
const saving = ref(false);
const saved = ref(false);
const error = ref("");

async function save() {
	if (saving.value) return;
	saving.value = true;
	saved.value = false;
	error.value = "";
	try {
		await IO.saveNotes(text.value);
		store.notes = text.value;
		saved.value = true;
	} catch {
		error.value = t("notes.failed");
	} finally {
		saving.value = false;
	}
}

function clearNotes() {
	text.value = "";
	save();
}
</script>

<template>
	<div id="notesBox">
		<div class="utilityHeading">
			<h2>{{ $t("panel.notes") }}</h2>
			<button type="button" class="utilityClose" @click="store.viewSettings.showNotes = false" :aria-label="$t('common.close')">×</button>
		</div>
		<p>{{ $t("notes.hint") }}</p>
		<p v-if="error" class="errorText" role="alert">{{ error }}</p>
		<div><textarea v-model="text" rows="10" maxlength="5000" :aria-label="$t('notes.aria')"></textarea></div>
		<div>
			<button type="button" class="actionsLineButton" :disabled="saving" @click="save">{{ saving ? $t("notes.saving") : $t("notes.save") }}</button>
			<button type="button" class="actionsLineButton" :disabled="saving" @click="clearNotes">{{ $t("notes.clear") }}</button>
			<button type="button" class="actionsLineButton" @click="store.viewSettings.showNotes = false">{{ $t("notes.close") }}</button>
		</div>
		<p v-if="saved" class="ok" role="status">{{ $t("notes.saved") }}</p>
	</div>
</template>

<style scoped>
#notesBox {
	position: fixed;
	top: calc(var(--lbr-menu-height, 60px) + 4px);
	left: 50%;
	transform: translateX(-50%);
	width: min(900px, calc(100vw - 4px));
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 20px);
	overflow-y: auto;
	box-sizing: border-box;
	z-index: 10000;
	text-align: center;
	border: 2px solid black;
	background-color: lightblue;
}
#notesBox textarea { width: 90%; max-width: 90%; box-sizing: border-box; }
.utilityHeading { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 12px; }
.utilityHeading h2 { font-size: 22px; }
.utilityHeading button { border: 0; background: none; color: inherit; font-size: 26px; cursor: pointer; padding: 5px; }
.errorText {
	width: 100%;
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
.ok {
	color: #275d02;
	font-size: 14px;
}
@media (max-width: 1050px) { .utilityHeading button { min-width: 44px; min-height: 44px; box-sizing: border-box; } }
</style>
