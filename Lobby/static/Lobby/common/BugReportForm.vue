<script setup>
import { onMounted, onUnmounted, ref } from "vue"

const props = defineProps({
	gameCode: { type: String, required: true },
	gameId: { type: Number, required: true },
	getGameData: { type: Function, required: true },
})
const emit = defineEmits(["close"])
const labels = ref(null)
const hasDiscord = ref(false)
const kind = ref("bug")
const title = ref("")
const description = ref("")
const privateDetails = ref("")
const mentionReporter = ref(true)
const publicConsent = ref(false)
const images = ref([])
const isSending = ref(false)
const receipt = ref("")
const error = ref("")
const submissionID = crypto.randomUUID()

onMounted(async () => {
	try {
		const response = await fetch("/bugReports/options/")
		if (!response.ok) throw new Error(`HTTP ${response.status}`)
		const options = await response.json()
		labels.value = options.labels
		hasDiscord.value = options.hasDiscord
	} catch (failure) {
		console.error("Unable to load report form:", failure)
		error.value = window.gettext ? window.gettext("Unable to load the report form. Please reopen it to try again.") : "Unable to load the report form. Please reopen it to try again."
	}
})

function addImages(files) {
	const incoming = [...files]
	if (images.value.length + incoming.length > 3 || incoming.some(file => !["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
		error.value = labels.value.imageError
		return
	}
	error.value = ""
	images.value.push(...incoming.map(file => ({ file, url: URL.createObjectURL(file) })))
}

function selectImages(event) {
	addImages(event.target.files)
	event.target.value = ""
}

function pasteImages(event) {
	if (!labels.value || receipt.value || isSending.value) return
	if (!event.clipboardData.files.length) return
	event.preventDefault()
	addImages(event.clipboardData.files)
}

function removeImage(index) {
	URL.revokeObjectURL(images.value[index].url)
	images.value.splice(index, 1)
}

onUnmounted(() => images.value.forEach(image => URL.revokeObjectURL(image.url)))

async function submit() {
	if (isSending.value) return
	isSending.value = true
	error.value = ""
	try {
		const body = new FormData()
		for (const [key, value] of Object.entries({
			gameID: props.gameId, gameData: props.getGameData(), submissionID,
			kind: kind.value, title: title.value.trim(), description: description.value.trim(),
			privateDetails: privateDetails.value, mentionReporter: hasDiscord.value && mentionReporter.value,
			publicConsent: publicConsent.value,
		})) body.append(key, value)
		for (const image of images.value) body.append("screenshots", image.file)
		const csrf = document.cookie.split("; ").find(cookie => cookie.startsWith("csrftoken="))?.slice(10)
		const response = await fetch(`/${props.gameCode}/bugEntry/`, {
			method: "POST", headers: { "X-CSRFToken": decodeURIComponent(csrf || "") }, body,
		})
		const result = await response.json()
		if (!response.ok || !result.bugEntrySuccess) throw new Error(result.error || labels.value.error)
		receipt.value = result.reportReference
	} catch (failure) {
		console.error("Unable to send report:", failure)
		error.value = failure instanceof SyntaxError || failure instanceof TypeError ? labels.value.error : failure.message
	} finally {
		isSending.value = false
	}
}
</script>

<template>
	<div class="reportForm" @paste="pasteImages">
		<template v-if="labels">
			<h2>{{ labels.heading }}</h2>
			<div v-if="receipt" class="reportReceipt" role="status">
				<p>{{ labels.success }}</p>
				<p>{{ labels.reference }}: <code>{{ receipt }}</code></p>
			</div>
			<form v-else @submit.prevent="submit">
				<p class="reportIntro">{{ labels.intro }}</p>
				<fieldset :disabled="isSending">
					<label>{{ labels.kind }}<select v-model="kind"><option value="bug">{{ labels.bug }}</option><option value="suggestion">{{ labels.suggestion }}</option></select></label>
					<label>{{ labels.title }}<input v-model="title" name="title" required maxlength="150" /></label>
					<label>{{ labels.description }}<textarea v-model="description" name="description" rows="4" required maxlength="5000" :placeholder="labels.hint"></textarea></label>
					<label>{{ labels.images }}<input type="file" accept="image/png,image/jpeg,image/webp" multiple @change="selectImages" /></label>
					<p class="reportHint">{{ labels.imageHint }}</p>
					<div class="reportImages">
						<figure v-for="(image, index) in images" :key="image.url">
							<img :src="image.url" :alt="labels.images + ' ' + (index + 1)" />
							<figcaption><button type="button" @click="removeImage(index)">{{ labels.remove }} {{ index + 1 }}</button></figcaption>
						</figure>
					</div>
					<label>{{ labels.private }}<textarea v-model="privateDetails" name="privateDetails" rows="2" maxlength="5000"></textarea></label>
					<p class="reportHint">{{ labels.privateHint }}</p>
					<label v-if="hasDiscord" class="reportCheck"><input v-model="mentionReporter" type="checkbox" />{{ labels.mention }}</label>
					<label class="reportCheck reportConsent"><input v-model="publicConsent" type="checkbox" required />{{ labels.consent }}</label>
					<button class="actionsLineButton reportSend" type="submit" :disabled="!publicConsent || !title.trim() || !description.trim()">{{ isSending ? labels.sending : labels.send }}</button>
				</fieldset>
			</form>
			<button class="actionsLineButton" type="button" :disabled="isSending" @click="emit('close')">{{ labels.cancel }}</button>
		</template>
		<p v-if="error" class="reportError" role="alert">{{ error }}</p>
	</div>
</template>

<style scoped>
.reportForm { max-width: 720px; margin: auto; padding: 12px 20px; color: #172f42; font: 15px Arial, sans-serif; text-align: left; box-sizing: border-box; }
.reportForm h2 { margin: 0 0 8px; font-size: 23px; }
.reportIntro { margin: 0 0 14px; line-height: 1.4; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
label { display: block; font-weight: bold; margin: 12px 0 5px; }
input:not([type=checkbox]), select, textarea { display: block; width: 100%; max-width: 100%; margin-top: 5px; box-sizing: border-box; padding: 8px; border: 1px solid #6f899b; border-radius: 4px; background: white; color: #172f42; font: inherit; }
textarea { resize: vertical; }
input[type=file] { padding: 6px; }
select { width: auto; min-width: 150px; }
.reportHint { margin: 4px 0 10px; font-size: 13px; line-height: 1.4; }
.reportCheck { display: flex; align-items: flex-start; gap: 8px; line-height: 1.4; font-weight: normal; }
.reportCheck input { flex: 0 0 auto; margin: 3px 0 0; }
.reportConsent { padding: 10px; background: #eaf5ff; border: 1px solid #94afc3; border-radius: 4px; }
.reportImages { display: flex; flex-wrap: wrap; gap: 10px; }
figure { width: 140px; margin: 5px 0; }
figure img { width: 140px; height: 85px; object-fit: contain; background: #eaf5ff; border: 1px solid #94afc3; }
figcaption button { margin-top: 4px; cursor: pointer; }
.reportSend { background: #20577c; color: white; border: 1px solid #173f5a; border-radius: 4px; padding: 9px 16px; margin: 8px 0; cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
.reportError { color: #9c2020; background: #fff0ef; border: 1px solid #cc9999; padding: 10px; }
.reportReceipt { background: #e5f4e3; border: 1px solid #639360; padding: 12px; overflow-wrap: anywhere; }
</style>
