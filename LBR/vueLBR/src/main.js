import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import i18n from "./i18n";
import { initEngine } from "./js/LBRrules.js";
import "./style.css";

document.documentElement.dataset.obgBuild = "2026-12-12"; // cache-bust after server move

initEngine(window.initData?.engine)
	.then(() => {
		const app = createApp(App);
		app.use(i18n);
		app.use(createPinia());
		app.mount("#app");
	})
	.catch((error) => {
		console.error("Could not start the LBR rules engine", error);
		const loading = document.getElementById("loadingText");
		if (loading) loading.textContent = "The game could not be loaded. Reload the page.";
	});
