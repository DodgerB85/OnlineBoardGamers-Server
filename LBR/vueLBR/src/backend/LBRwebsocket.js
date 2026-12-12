// Live updates from the shared socket service, one channel per game. A dropped
// socket is retried; the client only refetches when the socket reconnects.
import { useModelStore } from "../stores/LBRstore.js";
import { checkForLatestData, loadChat } from "./LBR_IO.js";

const WS_URL = "wss://wss.s3.sitereview.io/ws/HomeLBRchannel";
const MAX_RETRIES = 13;
const BASE_RETRY_DELAY = 2000;

let socket = null;
let retryCount = 0;
let retryTimer = null;

export function startWebSocket() {
	if (socket && socket.readyState < WebSocket.CLOSING) return;
	if (retryTimer) return;
	const store = useModelStore();
	socket = new WebSocket(`${WS_URL}${store.gameID}/`);
	socket.onopen = () => {
		retryCount = 0;
		store.connection = "online";
		checkForLatestData();
	};
	socket.onclose = () => {
		store.connection = "offline";
		retry();
	};
	socket.onerror = () => {
		store.connection = "offline";
	};
	socket.onmessage = receive;
}

function retry() {
	if (retryTimer || retryCount >= MAX_RETRIES) return;
	const delay = BASE_RETRY_DELAY * 2 ** retryCount;
	retryCount += 1;
	retryTimer = setTimeout(() => {
		retryTimer = null;
		startWebSocket();
	}, delay);
}

function send(message) {
	if (socket && socket.readyState === WebSocket.OPEN) socket.send(message);
}

export function broadcastGameUpdate(latestUpdate) {
	const store = useModelStore();
	send(`NEWDATATS${store.gameID}${latestUpdate}`);
}

export function broadcastChatUpdate() {
	const store = useModelStore();
	send(`NEWCHATTS${store.gameID}`);
}

function receive(event) {
	if (typeof event.data !== "string") return;
	if (event.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		alert(event.data.slice(16));
		return;
	}
	const store = useModelStore();
	if (event.data.slice(0, 9) === "NEWCHATTS") {
		if (event.data.slice(9) == store.gameID) loadChat().catch(() => {});
		return;
	}
	if (event.data.slice(0, 9) !== "NEWDATATS" || event.data.slice(9, -13) != store.gameID) return;
	const version = Number(event.data.slice(-13));
	if (!Number.isFinite(version)) return;
	// A newer position is fetched rather than adopted, so the imported data and
	// the version always move together. Equal versions stop; older ones are told.
	if (version > Number(store.latestUpdate)) checkForLatestData();
	else if (version < Number(store.latestUpdate)) broadcastGameUpdate(store.latestUpdate);
}
