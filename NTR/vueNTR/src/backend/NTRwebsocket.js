// Live updates from the shared socket service, one channel per game, as in the other games.
// App.vue polls while the socket is down.
import { useModelStore } from '../stores/NTRstore'
import { checkForLatestData, loadChat } from './NTR_IO'

const WS_URL = 'wss://wss.s3.sitereview.io/ws/HomeNTRchannel'
const BASE_RETRY_DELAY = 2000
const MAX_RETRY_DELAY = 60000

let socket = null
let retryCount = 0

export const socketOpen = () => socket?.readyState === 1

// Not for practice games (nobody else to tell), shared replays, or visitors, who cannot fetch the update.
export function startWebSocket() {
  const store = useModelStore()
  if (store.practice || window.initData.spoilerFree || !window.initData.name) return
  socket = new WebSocket(`${WS_URL}${store.gameID}/`)
  socket.onopen = () => {
    retryCount = 0
    store.connected = true
    checkForLatestData()
    // A move saved while the socket was down has not been announced yet.
    broadcastGameUpdate()
  }
  socket.onclose = () => setTimeout(startWebSocket, Math.min(BASE_RETRY_DELAY * 2 ** retryCount++, MAX_RETRY_DELAY))
  socket.onmessage = receive
}

export function broadcastGameUpdate() {
  const store = useModelStore()
  if (socketOpen()) socket.send(`NEWDATATS${store.gameID}${store.latestUpdate}`)
}

export function broadcastChatUpdate() {
  if (socketOpen()) socket.send(`NEWCHATTS${useModelStore().gameID}`)
}

function receive({ data }) {
  if (typeof data !== 'string') return
  const store = useModelStore()
  if (data === `NEWCHATTS${store.gameID}`) {
    // Loading the chat clears the unread mark, so only for a player who has it open.
    if (store.viewSettings.showChat) loadChat(store.gameID)
    return
  }
  if (data.slice(0, 9) !== 'NEWDATATS' || data.slice(9, -13) !== String(store.gameID)) return
  const version = Number(data.slice(-13))
  // Fetch a newer version, tell a client that has an older one; equal versions stop the exchange.
  if (version > Number(store.latestUpdate)) checkForLatestData()
  else if (version < Number(store.latestUpdate)) broadcastGameUpdate()
}
