import { createApp } from "vue"
import { createPinia } from "pinia"
import App from "./App.vue"
import i18n from "./i18n"
import { setCatalog } from "./js/UNDreference.js"
import { initArt } from "./js/UNDart.js"

async function bootstrap() {
	try {
		const response = await fetch("/static/UND/modular/catalog.json")
		if (!response.ok) throw new Error("Cannot load catalog")
		setCatalog(await response.json())
		await initArt()
	} catch (error) {
		console.error("Undaunted art catalog failed to load", error)
	}
	const app = createApp(App)
	app.use(i18n)
	app.use(createPinia())
	app.mount("#app")
}

void bootstrap()
