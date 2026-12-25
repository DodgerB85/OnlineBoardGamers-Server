// Headless Chrome driver for local browser playtests (docs/ADDING_A_NEW_GAME.md "Verify visual consistency").
// node tools/playtest/cdp.mjs <chromePort> <sessionid> <url> [--js "async body, use return"] [--after ms] [--shot out.png] [--full 1] [--wait ms] [--w 1440 --h 900] [--mobile 1]
// Starts one headless Chrome per <chromePort> on first use and leaves it running. Prints the --js result and console errors.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const [port, session, url, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i += 2) opt[rest[i].slice(2)] = rest[i + 1];
const mobile = opt.mobile === "1"; // a 390x844 phone that honours <meta name="viewport">
const W = +(opt.w ?? (mobile ? 390 : 1440)), H = +(opt.h ?? (mobile ? 844 : 900)), wait = +(opt.wait ?? 2500);
const base = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(path, method = "GET") {
	const res = await fetch(base + path, { method });
	return res.json();
}
let up = await json("/json/version").catch(() => null);
if (!up) {
	spawn("google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/obg-playtest-chrome-${port}`,
		"--no-first-run", "--disable-gpu", "about:blank"], { detached: true, stdio: "ignore" }).unref();
	for (let i = 0; i < 50 && !up; i++) { await sleep(200); up = await json("/json/version").catch(() => null); }
}
const tab = await json("/json/new?about:blank", "PUT");
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener("message", (e) => {
	const m = JSON.parse(e.data);
	if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
	if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
	if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

await send("Runtime.enable");
await send("Network.enable");
await send("Network.setCookie", { name: "sessionid", value: session, domain: "localhost", path: "/" });
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: mobile ? 3 : 1, mobile });
await send("Page.enable");
await send("Page.navigate", { url });
await sleep(wait);
if (opt.js) {
	const r = await send("Runtime.evaluate", { expression: `(async () => { ${opt.js} })()`, awaitPromise: true, returnByValue: true });
	console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? r.result));
	await sleep(+(opt.after ?? 1500));
}
if (opt.shot) {
	await send("Runtime.evaluate", { expression: "document.getElementById('djDebug')?.remove()" });
	const full = opt.full === "1";
	const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
	writeFileSync(opt.shot, Buffer.from(shot.result.data, "base64"));
}
if (errors.length) console.log("CONSOLE ERRORS: " + JSON.stringify(errors.slice(0, 10)));
await json(`/json/close/${tab.id}`).catch(() => {});
ws.close();
process.exit(0);
