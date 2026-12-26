// Chooses a bot seat's turn off the page thread: the trained net's search if there are weights, else Deep-Fry Bot.
// The Wasm engine and the weights load once, on the first request.
let chooseTurn

async function load({ glue, wasm, weights }) {
	const [module, response] = await Promise.all([import(/* @vite-ignore */ glue), weights && fetch(weights)])
	const loaded = await module.default({ locateFile: () => wasm })
	if (!weights) return loaded.chooseObgTurn
	if (!response.ok) throw new Error(`FCM net HTTP ${response.status}`)
	const failure = loaded.loadNet(new Uint8Array(await response.arrayBuffer()))
	if (failure) throw new Error(failure)
	return loaded.chooseNetTurn
}

self.onmessage = async ({ data }) => {
	try {
		chooseTurn ||= await load(data.assets)
		self.postMessage(JSON.parse(chooseTurn(JSON.stringify(data.position))))
	} catch (failure) {
		self.postMessage({ error: String(failure) })
	}
}
