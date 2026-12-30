import test from "node:test";
import assert from "node:assert/strict";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { broadcastGameUpdate, startWebSocket } from "./LBRwebsocket.js";

test("live updates wait for the socket, fetch newer versions, correct older ones and settle on equal ones", async (t) => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	personal.name = "alice";
	store.gameID = 42;
	store.latestUpdate = "1792732000000";

	const originalWebSocket = globalThis.WebSocket;
	const originalDocument = globalThis.document;
	t.after(() => {
		globalThis.WebSocket = originalWebSocket;
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	});
	globalThis.document = { querySelector: () => null, cookie: "" };

	const sent = [];
	let socket;
	globalThis.WebSocket = class {
		static CONNECTING = 0;
		static OPEN = 1;
		static CLOSING = 2;
		constructor(url) {
			this.url = url;
			this.readyState = 0;
			socket = this;
		}
		send(message) {
			sent.push(message);
		}
	};

	let fetches = 0;
	t.mock.method(globalThis, "fetch", async () => {
		fetches++;
		return { ok: true, json: async () => ({ latest: true }) };
	});

	assert.equal(store.connection, "offline", "the dot is red until the socket opens");
	const connecting = startWebSocket();
	assert.equal(socket.url, "wss://wss.s3.sitereview.io/ws/HomeLBRchannel42/");
	const notification = `NEWDATATS42${store.latestUpdate}`;
	const broadcast = broadcastGameUpdate(store.latestUpdate);
	assert.deepEqual(sent, [], "a save waits for the socket instead of dropping its notice");
	socket.readyState = 1;
	socket.onopen();
	await connecting;
	await broadcast;
	assert.equal(store.connection, "online");
	assert.deepEqual([...new Set(sent)], [notification], "opening announces the version, so an offline save is not lost");
	sent.length = 1;
	const openFetches = fetches;

	await socket.onmessage({ data: notification });
	assert.equal(fetches, openFetches, "an echo of our own version must not refetch");
	assert.deepEqual(sent, [notification]);

	await socket.onmessage({ data: "NEWDATATS421792731999999" });
	assert.deepEqual(sent, [notification, notification], "a lagging client is told the current version");
	await socket.onmessage({ data: notification });
	assert.equal(sent.length, 2, "the correction settles when echoed");

	await socket.onmessage({ data: "NEWDATATS421792732000001" });
	assert.equal(fetches, openFetches + 1, "a newer version fetches the position");

	const beforeChat = fetches;
	await socket.onmessage({ data: "NEWCHATTS42" });
	assert.equal(fetches, beforeChat + 1, "a chat notice reloads the chat");

	personal.name = "";
	const beforeAnonymousChat = fetches;
	await socket.onmessage({ data: "NEWCHATTS42" });
	assert.equal(fetches, beforeAnonymousChat, "anonymous viewers do not load chat");

	socket.onerror();
	assert.equal(store.connection, "offline", "an error turns the dot red");
});
