import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import KickoutArea from "./KickoutArea.vue"
import i18n from "../i18n"
import { Game, JavaRandom, defaultOptions } from "../js/ROWindex"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

/** A two-player game where the viewer is not the timed-out current player. */
function setup(kickoutRequired, secondsToNextKickout, flexiData = []) {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	store.setGame(game)
	const target = game.currentPlayer
	personal.name = target === "One" ? "Two" : "One"
	personal.pov = 0
	personal.kickoutRequired = kickoutRequired
	personal.secondsToNextKickout = secondsToNextKickout
	personal.kickoutFlexiData = flexiData
	globalThis.window = { initData: { playerNames: [personal.name, target] } }
	i18n.global.locale.value = "en"
	return { pinia, store, personal, target }
}

const render = (pinia) => renderToString(createSSRApp(KickoutArea).use(pinia).use(i18n))

it("shows the timed-out player's remaining flexi bank, not the expired standard timer", async () => {
	// 24h bank - 1h already charged - 1min overtime.
	const { pinia, personal, target } = setup(1, -60)
	personal.kickoutFlexiData = [[target, 3600]]

	const html = await render(pinia)

	expect(html).toContain("Remaining flex-time: 22:59:00")
	expect(html).not.toContain("0:00:00")
	expect(html).toContain('href="/help/"')
})

it("offers a vote, not an immediate kickout, before the viewer has voted", async () => {
	const { pinia, store, target } = setup(2, 0)
	store.kickoutVoteThreshold = 3

	const html = await render(pinia)

	expect(html).toContain(`Vote to kick out ${target}`)
	expect(html).not.toContain("Confirm kickout")
})

it("offers the direct kickout once the viewer's own vote is two days old", async () => {
	const { pinia, store, personal, target } = setup(2, 0)
	store.kickoutVoteThreshold = 3
	store.kickoutVotesData = { [personal.name]: [target, Date.now() - 3 * 24 * 60 * 60 * 1000] }

	const html = await render(pinia)

	expect(html).toContain("Confirm kickout")
})

it("shows the keep-in-game action only once flex time is gone", async () => {
	const timeout = setup(2, 0)
	expect(await render(timeout.pinia)).toContain(`Keep ${timeout.target} in the game`)

	const flexi = setup(1, -60)
	const html = await render(flexi.pinia)
	expect(html).not.toContain(`Keep ${flexi.target} in the game`)
	expect(html).not.toContain("Not now - allow more time")
})

it("does not show the kickout timer or flexi time for a finished game", async () => {
	const { pinia, personal } = setup(1, -60)
	personal.finishedGame = true

	const html = await render(pinia)

	expect(html).not.toContain("kickoutArea")
	expect(html).not.toContain("Remaining flex-time")
})
