import { createLogger, defineConfig } from "vite"
import { quietAssetLogger } from "../../tools/viteLogger.mjs"
import vue from "@vitejs/plugin-vue"
import { resolve } from "path"
import { fileURLToPath, URL } from "node:url"

export default defineConfig(({ command }) => ({
  logLevel: "info",
  customLogger: quietAssetLogger(createLogger),
  plugins: [vue()],
  root: resolve("./src"),
  server: {
    host: "0.0.0.0",
    port: 3007,
    open: false,
    watch: { usePolling: true, disableGlobbing: false, interval: 1000 },
    fs: { allow: ["..", "../..", "../static", resolve("../../")] },
  },
  resolve: {
    alias:
      command === "serve"
        ? [{ find: "@static", replacement: fileURLToPath(new URL("./src", import.meta.url)) }]
        : [{ find: "@static", replacement: fileURLToPath(new URL("../static", import.meta.url)) }],
  },
  base: command === "serve" ? "/static/" : "/static/TGT/",
  build: {
    outDir: resolve("../static/TGT/TGTvuedist"),
    assetsDir: "./assets",
    manifest: false,
    emptyOutDir: true,
    target: "es2015",
    rollupOptions: {
      external: ["NonExistingPath", /^\/static.*/],
      input: { main: resolve("./src/main.js") },
      output: {
        entryFileNames: `[name].js`,
        chunkFileNames: `[name].js`,
        assetFileNames: (assetInfo) => {
          const info = assetInfo.name.split(".")
          const extType = info[info.length - 1]
          if (/\.(jpg|png|jpe?g|gif|svg|webp|webm|mp3)$/.test(assetInfo.name)) {
            return `images/[name].${extType}`
          }
          if (/\.(css)$/.test(assetInfo.name)) return `[name].${extType}`
          if (/\.(woff|woff2|eot|ttf|otf)$/.test(assetInfo.name)) return `fonts/[name]-[hash].${extType}`
          return `[name]-[hash].${extType}`
        },
      },
    },
  },
}))
