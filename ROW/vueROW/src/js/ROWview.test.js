import { expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { actionPanelTitle } from "./ROWview"
import { Status } from "./ROWcore"
import { useModelStore } from "../stores/ROWstore"

it("does not say waiting for others when the viewer has only to end their turn", () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	store.game = {
		isEnded: () => false,
		possibleActions: () => new Set(),
		state: { status: Status.STARTED },
	}
	expect(actionPanelTitle(store)).toBe("")
})
