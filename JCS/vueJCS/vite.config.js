import { createLogger, defineConfig } from "vite";
import { quietAssetLogger } from "../../tools/viteLogger.mjs";
import vue from "@vitejs/plugin-vue";
import { resolve } from "path";

export default defineConfig(({ command }) => ({
	logLevel: "info",
	customLogger: quietAssetLogger(createLogger),
	plugins: [vue()],
	root: resolve("./src"),
	resolve: {
		alias: { "@common": resolve("../../Lobby/static/Lobby/common") },
	},
	server: {
		host: "0.0.0.0",
		port: 3073,
		origin: "http://localhost:3073",
		strictPort: true,
		open: false,
		proxy: {
			// Serve the copied game menu icons from Django.
			"/static/JCS": {
				target: process.env.VITE_DJANGO_URL || "http://localhost:8000",
				changeOrigin: true,
			},
		},
		watch: {
			usePolling: true,
			disableGlobbing: false,
			interval: 1000,
		},
		fs: {
			allow: ["..", "../..", "/static", resolve("../static"), resolve("../../static"), resolve("../../")],
		},
	},
	base: command === "serve" ? "/static/" : "/static/JCS/JCSvuedist/",
	build: {
		outDir: resolve("../static/JCS/JCSvuedist"),
		assetsDir: "./assets",
		manifest: false,
		emptyOutDir: true,
		target: "es2015",
		rollupOptions: {
			input: {
				main: resolve("./src/main.js"),
			},
			output: {
				entryFileNames: "[name].js",
				chunkFileNames: "[name]-[hash].js",
				assetFileNames: (assetInfo) => {
					const info = assetInfo.name.split(".");
					const extType = info[info.length - 1];
					if (extType === "css") return `[name].${extType}`;
					return "assets/[name]-[hash][extname]";
				},
			},
		},
	},
}));
