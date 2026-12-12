<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as controller from "../js/ROWcontroller"
import * as view from "../js/ROWview"
import { useModelStore } from "../stores/ROWstore.js"

const { t } = useI18n()
const store = useModelStore()
const action = computed(() => store.pendingPermanentAction)
const actionLabel = computed(() => (action.value ? view.humanizeAction(action.value.type) : ""))
const dialog = ref(null)
let previousFocus = null

function trapFocus(event) {
	if (event.key !== "Tab" || !dialog.value) return
	const nodes = [...dialog.value.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
	if (!nodes.length) return
	const first = nodes[0]
	const last = nodes[nodes.length - 1]
	if (!nodes.includes(document.activeElement)) {
		event.preventDefault()
		first.focus()
		return
	}
	if (event.shiftKey && document.activeElement === first) {
		event.preventDefault()
		last.focus()
	} else if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault()
		first.focus()
	}
}

watch(
	action,
	async (value) => {
		if (typeof document === "undefined") return
		if (value) {
			previousFocus = document.activeElement
			await nextTick()
			dialog.value?.querySelector("button")?.focus()
		} else if (previousFocus?.isConnected) {
			previousFocus.focus({ preventScroll: true })
			previousFocus = null
		}
	},
	{ immediate: true },
)

onBeforeUnmount(() => {
	if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
})
</script>

<template>
	<div v-if="action" ref="dialog" class="permanentOverlay" role="dialog" aria-modal="true" :aria-label="t('row.permanentAction.title')" tabindex="-1" @click.self="controller.cancelPermanentAction()" @keydown="trapFocus" @keydown.esc.stop.prevent="controller.cancelPermanentAction()">
		<div class="permanentDialog">
			<h2>{{ t('row.permanentAction.title') }}</h2>
			<p>{{ t('row.permanentAction.body', { action: actionLabel }) }}</p>
			<div class="permanentButtons">
				<button class="actionsLineButton" autofocus @click="controller.cancelPermanentAction()">{{ t('panels.cancel') }}</button>
				<button class="actionsLineButton" @click="controller.confirmPermanentAction()">{{ t('row.permanentAction.confirm') }}</button>
			</div>
		</div>
	</div>
</template>

<style scoped>
.permanentOverlay {
	position: fixed;
	inset: 0;
	z-index: 120;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(0, 0, 0, 0.45);
}
.permanentDialog {
	box-sizing: border-box;
	max-width: min(460px, calc(100vw - 32px));
	padding: 16px 18px;
	border: 1px solid #999;
	border-radius: 6px;
	background: #f4f7d7;
	color: #222;
	box-shadow: 0 4px 18px rgb(0 0 0 / 35%);
	text-align: center;
}
.permanentDialog h2 { margin: 0 0 8px; font-size: 16px; }
.permanentDialog p { margin: 0 0 14px; font-size: 13px; line-height: 1.4; }
.permanentButtons { display: flex; justify-content: center; gap: 8px; }
</style>
