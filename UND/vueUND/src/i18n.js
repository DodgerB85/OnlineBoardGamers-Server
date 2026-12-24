import { createI18n } from "vue-i18n"
import { messages } from "./locales/index.js"

export function detectLocale() {
	return "en"
}

export default createI18n({
	legacy: false,
	locale: "en",
	fallbackLocale: "en",
	messages,
	globalInjection: true,
	warnHtmlMessage: false,
})
