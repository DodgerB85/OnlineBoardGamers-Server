<script setup>
import { nextTick, onMounted, onUnmounted, ref } from "vue"
import { cachedBugReportOptions, loadBugReportOptions } from "./bugReportOptions.js"

const props = defineProps({
	gameCode: { type: String, required: true },
	gameId: { type: Number, required: true },
	getGameData: { type: Function, required: true },
})
const emit = defineEmits(["close"])
const initialOptions = cachedBugReportOptions()
const labels = ref(initialOptions?.labels ?? null)
const hasDiscord = ref(initialOptions?.hasDiscord ?? false)
const kind = ref("bug")
const description = ref("")
const privateDetails = ref("")
const mentionReporter = ref(true)
const publicConsent = ref(false)
const images = ref([])
const imagesSkipped = ref(false)
const fileInput = ref(null)
const isSending = ref(false)
const receipt = ref("")
const error = ref("")
const reportForm = ref(null)
const submissionID = crypto.randomUUID()

function animateOpen() {
	const element = reportForm.value
	if (!element || !element.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
	element.style.overflow = "hidden"
	const animation = element.animate(
		[{ height: "0px", opacity: 0 }, { height: `${element.offsetHeight}px`, opacity: 1 }],
		{ duration: 200, easing: "ease-in-out" },
	)
	animation.onfinish = () => { element.style.overflow = "" }
}

onMounted(async () => {
	if (!labels.value) {
		try {
			const options = await loadBugReportOptions()
			labels.value = options.labels
			hasDiscord.value = options.hasDiscord
			await nextTick()
		} catch (failure) {
			console.error("Unable to load report form:", failure)
			error.value = window.gettext ? window.gettext("Unable to load the report form. Please reopen it to try again.") : "Unable to load the report form. Please reopen it to try again."
		}
	}
	animateOpen()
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
	if (receipt.value || isSending.value || !event.clipboardData.files.length) return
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
	error.value = ""
	if (!description.value.trim()) {
		error.value = labels.value.descriptionRequired
		return
	}
	if (!publicConsent.value) {
		error.value = labels.value.consentRequired
		return
	}
	isSending.value = true
	try {
		const body = new FormData()
		for (const [key, value] of Object.entries({
			gameID: props.gameId, gameData: props.getGameData(), submissionID,
			kind: kind.value, description: description.value.trim(),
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
		imagesSkipped.value = result.imagesSkipped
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
	<div v-if="labels" ref="reportForm" class="reportForm" @paste="pasteImages">
		<h2>{{ labels.heading }}</h2>
		<div v-if="receipt" class="reportReceipt" role="status">
			<p>{{ labels.success }}</p>
			<p v-if="imagesSkipped">{{ labels.imagesSkipped }}</p>
			<p>{{ labels.reference }}: <code>{{ receipt }}</code></p>
		</div>
		<form v-else @submit.prevent="submit" novalidate>
			<p class="reportIntro">{{ labels.intro }}</p>
			<fieldset :disabled="isSending">
				<label>{{ labels.kind }}<select v-model="kind"><option value="bug">{{ labels.bug }}</option><option value="suggestion">{{ labels.suggestion }}</option></select></label>
				<label>{{ labels.publicDescription }}<textarea v-model="description" name="description" rows="5" maxlength="5000" :placeholder="labels.hint" @input="error = ''"></textarea></label>
				<p class="reportHint"><b>{{ labels.images }}</b><br />{{ labels.imagesHint }}</p>
				<input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden @change="selectImages" />
				<button v-if="images.length < 3" type="button" class="reportAddImages" @click="fileInput.click()">{{ labels.addImages }}</button>
				<div v-if="images.length" class="reportImages">
					<figure v-for="(image, index) in images" :key="image.url">
						<img :src="image.url" :alt="`${labels.images} ${index + 1}`" />
						<figcaption><button type="button" @click="removeImage(index)">{{ labels.remove }} {{ index + 1 }}</button></figcaption>
					</figure>
				</div>
				<label>{{ labels.private }}<textarea v-model="privateDetails" name="privateDetails" rows="2" maxlength="5000"></textarea></label>
				<label v-if="hasDiscord" class="reportCheck"><input v-model="mentionReporter" type="checkbox" />{{ labels.mention }}</label>
				<label class="reportCheck reportConsent"><input v-model="publicConsent" type="checkbox" @change="error = ''" />{{ labels.consent }}</label>
				<button class="actionsLineButton reportSend" type="submit" :disabled="isSending" :aria-disabled="!description.trim() || !publicConsent">{{ isSending ? labels.sending : labels.send }}</button>
			</fieldset>
		</form>
		<button class="actionsLineButton" type="button" :disabled="isSending" @click="emit('close')">{{ labels.cancel }}</button>
		<p v-if="error" class="reportError" role="alert">{{ error }}</p>
	</div>
	<p v-else-if="error" class="reportError" role="alert">{{ error }}</p>
</template>

<style scoped>
.reportForm { max-width: 720px; margin: auto; padding: 12px 20px; color: #172f42; font: 15px Arial, sans-serif; text-align: left; box-sizing: border-box; }
.reportForm h2 { margin: 0 0 8px; font-size: 23px; }
.reportIntro { margin: 0 0 14px; line-height: 1.4; }
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
label { display: block; font-weight: bold; margin: 12px 0 5px; }
select, textarea { display: block; width: 100%; max-width: 100%; margin-top: 5px; box-sizing: border-box; padding: 8px; border: 1px solid #6f899b; border-radius: 4px; background: white; color: #172f42; font: inherit; }
textarea { resize: vertical; }
select { width: auto; min-width: 150px; }
.reportHint { margin: 4px 0 10px; font-size: 13px; line-height: 1.4; }
.reportCheck { display: flex; align-items: flex-start; gap: 8px; line-height: 1.4; font-weight: normal; }
.reportCheck input { flex: 0 0 auto; margin: 3px 0 0; }
.reportConsent { padding: 10px; background: #eaf5ff; border: 1px solid #94afc3; border-radius: 4px; }
.reportAddImages, figcaption button { cursor: pointer; }
.reportImages { display: flex; flex-wrap: wrap; gap: 10px; }
figure { width: 140px; margin: 8px 0; }
figure img { width: 140px; height: 85px; object-fit: contain; background: #eaf5ff; border: 1px solid #94afc3; }
.reportSend { background: #20577c; color: white; border: 1px solid #173f5a; border-radius: 4px; padding: 9px 16px; margin: 8px 0; cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
.reportSend[aria-disabled="true"] { opacity: .6; }
.reportError { color: #9c2020; background: #fff0ef; border: 1px solid #cc9999; padding: 10px; }
.reportReceipt { background: #e5f4e3; border: 1px solid #639360; padding: 12px; overflow-wrap: anywhere; }
</style>
