// Live updates from the shared socket service, one channel per game. A dropped
// socket is retried; the client only refetches when the socket reconnects.
const WS_URL = "wss://wss.s3.sitereview.io/ws/HomePPFchannel";
const MAX_RETRIES = 13;
const BASE_RETRY_DELAY = 2000;

let socket = null;
let retryCount = 0;
let retryTimer = null;
let context = null;

export function startWebSocket(options) {
	if (!options?.gameID) return;
	context = options;
	if (typeof WebSocket === "undefined") {
		options.onConnection?.("offline");
		return;
	}
	if (socket && socket.readyState < 2) return;
	if (retryTimer) return;
	const current = new WebSocket(`${WS_URL}${options.gameID}/`);
	socket = current;
	current.onopen = () => {
		if (socket !== current) return;
		retryCount = 0;
		options.onConnection?.("online");
		options.onNewer?.();
	};
	current.onclose = () => {
		if (socket !== current) return;
		socket = null;
		options.onConnection?.("offline");
		retry();
	};
	current.onerror = () => {
		if (socket !== current) return;
		options.onConnection?.("offline");
	};
	current.onmessage = (event) => receive(event, options);
}

export function stopWebSocket() {
	if (retryTimer) clearTimeout(retryTimer);
	retryTimer = null;
	retryCount = 0;
	context = null;
	const current = socket;
	socket = null;
	if (current) {
		current.onopen = current.onclose = current.onerror = current.onmessage = null;
		try {
			current.close();
		} catch {
			// already closed
		}
	}
}

function retry() {
	if (retryTimer || retryCount >= MAX_RETRIES || !context) return;
	const delay = BASE_RETRY_DELAY * 2 ** retryCount;
	retryCount += 1;
	retryTimer = setTimeout(() => {
		retryTimer = null;
		if (context) startWebSocket(context);
	}, delay);
}

function send(message) {
	if (socket && socket.readyState === 1) socket.send(message);
}

export function broadcastGameUpdate(gameID, latestUpdate) {
	send(`NEWDATATS${gameID}${latestUpdate}`);
}

export function broadcastChatUpdate(gameID) {
	send(`NEWCHATTS${gameID}`);
}

function receive(event, options) {
	if (typeof event.data !== "string") return;
	if (event.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		alert(event.data.slice(16));
		return;
	}
	if (event.data.slice(0, 9) === "NEWCHATTS") {
		if (event.data.slice(9) == options.gameID) options.onChat?.();
		return;
	}
	if (event.data.slice(0, 9) !== "NEWDATATS" || event.data.slice(9, -13) != options.gameID) return;
	const version = Number(event.data.slice(-13));
	if (!Number.isFinite(version)) return;
	const latest = Number(options.getLatest());
	if (version > latest) options.onNewer?.();
	else if (version < latest) send(`NEWDATATS${options.gameID}${options.getLatest()}`);
}
