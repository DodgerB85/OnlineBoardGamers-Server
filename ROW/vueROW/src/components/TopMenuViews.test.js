import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import TopMenuViews from "./TopMenuViews.vue"
import i18n from "../i18n"
import { normalizeChat } from "../js/ROWchat"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

it("puts the chat composer first and dates every message", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	store.viewSettings.showChat = true
	i18n.global.locale.value = "en"
	store.chatData.splice(0, store.chatData.length,
		["One", 1700000000000, "milliseconds"],
		["Two", 1700000000, "seconds"],
	)
	const html = await renderToString(createSSRApp(TopMenuViews).use(pinia).use(i18n))

	expect(html.indexOf("<textarea")).toBeLessThan(html.indexOf("chatentry"))
	const dates = [...html.matchAll(/class="date"[^>]*>([^<]+)</g)].map((match) => match[1])
	expect(dates).toHaveLength(2)
	expect(dates[0]).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/)
	// Legacy second-based timestamps render at the same instant as milliseconds.
	expect(dates[1]).toBe(dates[0])
})

it("renders the rewind panel with the hidden-information warning and votes", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.pov = 0
	store.viewSettings.showRewindPanel = true
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(TopMenuViews).use(pinia).use(i18n))

	expect(html).toContain("Rewinding can reveal hidden information")
	expect(html).toContain(">Rewind<")
	expect(html).toContain('id="rewindPanel"')
	expect(html).not.toContain(">Cancel<")
	expect(html).toContain("Vote to delete game")
	expect(html).toContain("Vote to exclude from stats")
})

it("renders the client-side welcome message", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.gameCreationTimestamp = 1700000000
	store.viewSettings.showChat = true
	i18n.global.locale.value = "en"
	store.chatData.splice(0, store.chatData.length, ...normalizeChat([]))
	const html = await renderToString(createSSRApp(TopMenuViews).use(pinia).use(i18n))

	expect(html).toContain("WelcomeBot")
	expect(html).toContain("Welcome to Ranchers of the Old West Online!")
})
