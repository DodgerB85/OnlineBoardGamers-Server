// Build every game's Vue client into <GAME>/static/<GAME>/<GAME>vuedist.
// Dockerfile.prod and the setup scripts all run this so there is one build path.
import { execSync } from "node:child_process"
import { existsSync, readdirSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const ci = process.argv.includes("--ci")

const [major, minor] = process.versions.node.split(".").map(Number)
if (major < 22 || (major === 22 && minor < 12)) {
	console.error(`Node >= 22.12 is required to build the Vue clients (found ${process.versions.node}).`)
	process.exit(1)
}

const games = readdirSync(root, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, `vue${entry.name}`, "package.json")))
	.map((entry) => entry.name)
	.sort()

for (const game of games) {
	const dir = join(root, game, `vue${game}`)
	const dist = join(root, game, "static", game, `${game}vuedist`)
	console.log(`[${game}] building`)
	try {
		execSync(`npm ${ci ? "ci" : "install"} --no-audit --no-fund`, { cwd: dir, stdio: "inherit" })
		execSync("npm run build", { cwd: dir, stdio: "inherit" })
	} catch {
		console.error(`[${game}] build failed`)
		process.exit(1)
	}
	// Vite copies imported art next to the bundle; Django already serves it from static.
	rmSync(join(dist, "images"), { recursive: true, force: true })
	rmSync(join(dist, "help"), { recursive: true, force: true })
}

console.log(`Built ${games.length} Vue clients.`)
