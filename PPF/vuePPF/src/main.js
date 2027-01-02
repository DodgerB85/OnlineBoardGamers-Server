import { createApp } from "vue";
import App from "./App.vue";

createApp(App).mount("#app");

// Keep the inline loader visible until the initial map and market art can be painted.
const artwork = [...document.querySelectorAll(".boardAndMarket img, .boardAndMarket image")];
Promise.all(artwork.map(async (element) => {
	const image = new Image();
	image.src = element.getAttribute("src") || element.getAttribute("href");
	try {
		await image.decode();
	} catch (error) {
		console.warn("Could not load PPF artwork", image.src, error);
	}
})).then(() => document.getElementById("loadingText")?.remove());
