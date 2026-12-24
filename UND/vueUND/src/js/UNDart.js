import { createComposer } from "./UNDcomposer.js"

let composerPromise = null

export function initArt() {
	if (!composerPromise) composerPromise = createComposer("/static/UND/modular/catalog.json")
	return composerPromise
}

export function artComposer() {
	return initArt()
}
