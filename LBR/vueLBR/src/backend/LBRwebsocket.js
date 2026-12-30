// Live updates from the shared socket service, one channel per game. A dropped
// socket is retried; the client only refetches when the socket reconnects.
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { checkForLatestData, loadChat } from "./LBR_IO.js";
import { retryDelay, createFallbackPoller, bindResyncOnFocus } from "../../../../Lobby/static/Lobby/common/liveRecovery.js";

const WS_URL = "wss://wss.s3.sitereview.io/ws/HomeLBRchannel";
const CONNECT_TIMEOUT = 4000;

let socket = null;
let socketEnabled = false;
let connectionPromise = null;
let retryCount = 0;
let retryTimer = null;
let focusBound = false;

const poller = createFallbackPoller(() => checkForLatestData());

export function startWebSocket() {
	const store = useModelStore();
	socketEnabled = true;
	if (socket && socket.readyState === WebSocket.OPEN) {
		poller.stop();
		return Promise.resolve(socket);
	}
	if (connectionPromise) return connectionPromise;
	if (!store.gameID) return Promise.resolve(null);
	if (!focusBound) {
		focusBound = true;
		bindResyncOnFocus(() => checkForLatestData());
	}
	if (retryTimer) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
	poller.start();
	const promise = new Promise((resolve) => {
		let settled = false;
		let timeout = null;
		const finish = (result) => {
			if (settled) return;
			settled = true;
			if (timeout) clearTimeout(timeout);
			timeout = null;
			if (connectionPromise === promise) connectionPromise = null;
			resolve(result);
		};
		timeout = setTimeout(() => {
			finish(null);
			store.connection = "offline";
			poller.start();
			if (socket && socket.readyState < WebSocket.CLOSING) socket.close?.();
			retry();
		}, CONNECT_TIMEOUT);
		const previous = socket;
		socket = null;
		if (previous && previous.readyState < WebSocket.CLOSING) previous.close?.();
		const ws = new WebSocket(`${WS_URL}${store.gameID}/`);
		socket = ws;
		ws.onopen = () => {
			if (socket !== ws) return;
			if (retryTimer) {
				clearTimeout(retryTimer);
				retryTimer = null;
			}
			retryCount = 0;
			poller.stop();
			store.connection = "online";
			finish(ws);
			checkForLatestData();
			// A save made while the socket was down was never announced; equal versions are ignored.
			if (store.latestUpdate) broadcastGameUpdate(store.latestUpdate);
		};
		ws.onclose = () => {
			if (socket !== ws) return;
			store.connection = "offline";
			poller.start();
			finish(null);
			retry();
		};
		ws.onerror = () => {
			if (socket !== ws) return;
			store.connection = "offline";
			finish(null);
			poller.start();
			if (ws.readyState < WebSocket.CLOSING) ws.close?.();
			retry();
		};
		ws.onmessage = receive;
	});
	connectionPromise = promise;
	return promise;
}

function retry() {
	if (retryTimer) return;
	const delay = retryDelay(retryCount);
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
