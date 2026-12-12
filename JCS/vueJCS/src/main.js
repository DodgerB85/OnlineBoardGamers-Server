import { createApp } from "vue";
import App from "./App.vue";

document.documentElement.dataset.obgBuild = "2026-12-12"; // cache-bust after server move

createApp(App).mount("#app");
