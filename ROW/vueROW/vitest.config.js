import { defineConfig } from "vitest/config"
import vue from "@vitejs/plugin-vue"
import { fileURLToPath, URL } from "node:url"

export default defineConfig({
	plugins: [vue()],
	resolve: {
		alias: [
			{ find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
			{ find: "@static", replacement: fileURLToPath(new URL("../static", import.meta.url)) },
		],
	},
	test: {
		environment: "node",
		include: ["src/**/*.test.js"],
	},
})
