// Live updates from the shared socket service, one channel per game. A dropped
// socket is retried; the client only refetches when the socket reconnects.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { checkForLatestData, loadChat } from "./LBR_IO.js";

const WS_URL = "wss://wss.s3.sitereview.io/ws/HomeLBRchannel";
const MAX_RETRIES = 13;
const BASE_RETRY_DELAY = 2000;
const CONNECT_TIMEOUT = 4000;

let socket = null;
let socketEnabled = false;
let connectionPromise = null;
let retryCount = 0;
let retryTimer = null;

export function startWebSocket() {
	const store = useModelStore();
	socketEnabled = true;
	if (socket && socket.readyState === WebSocket.OPEN) return Promise.resolve(socket);
	if (connectionPromise) return connectionPromise;
	if (!store.gameID) return Promise.resolve(null);
	if (retryTimer) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
	const promise = new Promise((resolve) => {
		let settled = false;
		const finish = (result) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			if (connectionPromise === promise) connectionPromise = null;
			resolve(result);
		};
		const timeout = setTimeout(() => {
			finish(null);
			if (socket && socket.readyState < WebSocket.CLOSING) socket.close?.();
			retry();
		}, CONNECT_TIMEOUT);
		if (!socket || socket.readyState >= WebSocket.CLOSING) {
			socket = new WebSocket(`${WS_URL}${store.gameID}/`);
		}
		socket.onopen = () => {
			retryCount = 0;
			store.connection = "online";
			finish(socket);
			checkForLatestData();
		};
		socket.onclose = () => {
			store.connection = "offline";
			finish(null);
			retry();
		};
		socket.onerror = () => {
			store.connection = "offline";
			finish(null);
		};
		socket.onmessage = receive;
	});
	connectionPromise = promise;
	return promise;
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

function send(message, openSocket) {
	if (openSocket && openSocket.readyState === WebSocket.OPEN) openSocket.send(message);
}

export async function broadcastGameUpdate(latestUpdate) {
	if (!socketEnabled) return;
	const store = useModelStore();
	const open = socket && socket.readyState === WebSocket.OPEN ? socket : await startWebSocket();
	send(`NEWDATATS${store.gameID}${latestUpdate}`, open);
}

export async function broadcastChatUpdate() {
	if (!socketEnabled) return;
	const store = useModelStore();
	const open = socket && socket.readyState === WebSocket.OPEN ? socket : await startWebSocket();
	send(`NEWCHATTS${store.gameID}`, open);
}

function receive(event) {
	if (typeof event.data !== "string") return;
	if (event.data.slice(0, 16) === "MESSAGEFROMADIN=") {
		alert(event.data.slice(16));
		return;
	}
	const store = useModelStore();
	if (event.data.slice(0, 9) === "NEWCHATTS") {
		if (usePersonalStore().name && event.data.slice(9) == store.gameID) loadChat().catch(() => {});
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
