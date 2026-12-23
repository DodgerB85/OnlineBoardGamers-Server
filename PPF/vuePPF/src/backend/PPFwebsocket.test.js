import assert from "node:assert/strict";
import test from "node:test";
import { broadcastChatUpdate, broadcastGameUpdate, startWebSocket, stopWebSocket } from "./PPFwebsocket.js";

test("live updates fetch newer versions, correct older ones and settle on equal ones", (t) => {
	const originalWebSocket = globalThis.WebSocket;
	const originalAlert = globalThis.alert;
	t.after(() => {
		stopWebSocket();
		if (originalWebSocket === undefined) delete globalThis.WebSocket;
		else globalThis.WebSocket = originalWebSocket;
		if (originalAlert === undefined) delete globalThis.alert;
		else globalThis.alert = originalAlert;
	});

	const sent = [];
	let socket;
	globalThis.WebSocket = class {
		constructor(url) {
			this.url = url;
			this.readyState = 1;
			socket = this;
		}
		send(message) {
			sent.push(message);
		}
		close() {
			this.readyState = 3;
		}
	};

	const states = [];
	const newer = { count: 0 };
	let chats = 0;
	const options = {
		gameID: 42,
		getLatest: () => "1792732000000",
		onConnection: (state) => states.push(state),
		onNewer: () => (newer.count += 1),
		onChat: () => (chats += 1),
	};

	startWebSocket(options);
	assert.equal(socket.url, "wss://wss.s3.sitereview.io/ws/HomePPFchannel42/");
	assert.deepEqual(states, [], "the dot waits for the socket before changing");
	socket.onopen();
	assert.deepEqual(states, ["online"]);
	assert.equal(newer.count, 1, "opening the socket catches up once");

	const notification = `NEWDATATS421792732000000`;
	broadcastGameUpdate(42, "1792732000000");
	assert.deepEqual(sent, [notification]);

	socket.onmessage({ data: notification });
	assert.equal(newer.count, 1, "an echo of our own version must not refetch");
	assert.deepEqual(sent, [notification]);

	socket.onmessage({ data: "NEWDATATS421792731999999" });
	assert.deepEqual(sent, [notification, notification], "a lagging client is told the current version");

	socket.onmessage({ data: "NEWDATATS421792732000001" });
	assert.equal(newer.count, 2, "a newer version fetches the position");

	socket.onmessage({ data: "NEWCHATTS42" });
	assert.equal(chats, 1, "a chat notice refreshes chat");
	broadcastChatUpdate(42);
	assert.equal(sent.at(-1), "NEWCHATTS42");

	socket.onerror();
	assert.deepEqual(states, ["online", "offline"], "an error turns the dot red");
});
