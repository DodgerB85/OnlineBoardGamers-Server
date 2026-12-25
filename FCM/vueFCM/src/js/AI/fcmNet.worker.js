// Runs the trained net's search for a bot seat off the page thread.
// The Wasm engine and the weights load once, on the first request.
let engine

async function load({ glue, wasm, weights }) {
	const [module, response] = await Promise.all([import(/* @vite-ignore */ glue), fetch(weights)])
	if (!response.ok) throw new Error(`FCM net HTTP ${response.status}`)
	const loaded = await module.default({ locateFile: () => wasm })
	const failure = loaded.loadNet(new Uint8Array(await response.arrayBuffer()))
	if (failure) throw new Error(failure)
	return loaded
}

self.onmessage = async ({ data }) => {
	try {
		engine ||= await load(data.assets)
		self.postMessage(JSON.parse(engine.chooseNetTurn(JSON.stringify(data.position))))
	} catch (failure) {
		self.postMessage({ error: String(failure) })
	}
}
