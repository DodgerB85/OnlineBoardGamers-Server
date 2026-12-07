import { expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import i18n from "../i18n"
import { usePersonalStore } from "../stores/ROWpersonal"
import { nextChatDelta, normalizeChat } from "./ROWchat"

function setup() {
	setActivePinia(createPinia())
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 1000
	i18n.global.locale.value = "en"
	return personal
}

it("converts chat deltas to absolute seconds and appends the welcome", () => {
	setup()
	const chat = normalizeChat([
		["One", 15, "newest"],
		["Two", 5, "older"],
	])
	expect(chat).toHaveLength(3)
	expect(chat[2]).toEqual(["WelcomeBot", 1000, expect.stringContaining("Ranchers of the Old West")])
	expect(chat[1][1]).toBe(1005)
	expect(chat[0][1]).toBe(1020)
})

it("accepts legacy absolute second and millisecond chat timestamps", () => {
	setup()
	const seconds = normalizeChat([["One", 1700000000, "new"], ["Two", 1699999995, "old"]])
	expect(seconds[0][1]).toBe(1700000000)
	expect(seconds[1][1]).toBe(1699999995)

	setup()
	const millis = normalizeChat([["One", 1700000000000, "new"], ["Two", 1699999995000, "old"]])
	expect(millis[0][1]).toBe(1700000000)
	expect(millis[1][1]).toBe(1699999995)
})

it("does not duplicate an existing welcome entry", () => {
	setup()
	const chat = normalizeChat([["WelcomeBot", 1000, "old welcome"]])
	expect(chat.filter((entry) => entry[0] === "WelcomeBot")).toHaveLength(1)
})

it("sends seconds since the newest message", () => {
	setup()
	expect(nextChatDelta([["One", 1020, "newest"]], 1025400)).toBe(5)
})
