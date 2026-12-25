<script setup>
import { computed, ref } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as view from "../js/DDLview.js"
import * as codec from "../js/DDLcodec.js"
import { buildBgStatsUrl } from "../js/DDL_bgStats.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

function isMissingSeat(player) {
	return !!(player && (player.missing || player.displayName === rf.BOT_NAME || player.name === rf.BOT_NAME))
}

function seatName(player) {
	if (!player) return ""
	if (isMissingSeat(player)) return player.name || player.displayName || ""
	return player.displayName || player.name || ""
}

function seatLabel(player) {
	const name = seatName(player)
	return name && isMissingSeat(player) ? `${name} (L)` : name
}

const reasonText = computed(() => {
	const raw = store.gameflow.endReason
	let type = ""
	let name = ""
	if (typeof raw === "string") {
		type = raw
	} else if (raw && typeof raw === "object") {
		type = raw.type || raw.reason || raw.kind || raw.code || ""
		name = raw.name || raw.player || raw.playerName || raw.username || ""
	}
	if (!name) {
		name = store.gameflow.endReasonName || store.gameflow.endReasonPlayer || ""
	}
	if (!name) {
		const missingEntry = [...(store.history || [])].reverse().find((entry) => entry && entry[0] === rf.HIST_MISSING)
		const params = missingEntry?.[3] || []
		const indices = Array.isArray(params[0]) ? params[0] : []
		const missingName = indices.map((idx) => store.players?.[idx]?.name).find(Boolean)
		name = missingName || (store.players || []).find((player) => player?.missing)?.name || ""
	}
	if (!type) return t("action.reasonDefault")
	const normalized = String(type).replace(/[^a-z]/gi, "").toLowerCase()
	if (["actiontrack", "reasonactiontrack", "turns", "turn24", "24turns", "actiontrackcomplete"].includes(normalized)) return t("action.reasonActionTrack")
	if (["notenoughplayers", "reasonnotenoughplayers", "fewerplayers", "missingplayers"].includes(normalized)) return t("action.reasonNotEnoughPlayers")
	if (["admin", "reasonadmin", "endnow", "adminstop"].includes(normalized)) return t("action.reasonAdmin")
	if (["resign", "resigned", "resignation", "reasonresign"].includes(normalized)) return t("action.reasonResign", { name: name || t("action.somePlayer") })
	if (["kickout", "kicked", "kickoutvote", "reasonkickout"].includes(normalized)) return t("action.reasonKickout", { name: name || t("action.somePlayer") })
	// An unknown non-key string is treated as the 24-turn default so the panel
	// never shows a raw internal code.
	return t("action.reasonDefault")
})

function breakdownFor(index, player) {
	let built = 0
	let sold = 0
	for (const entry of store.history || []) {
		if (!entry || entry[1] !== index) continue
		const action = rf.actionTypeByCode(entry[0]) ? codec.expandHistoryAction(entry[0], Array.isArray(entry[3]) ? entry[3][0] : null) : null
		if (!action) continue
		if (action.type === rf.ActionType.BUILD_FACTORY || action.type === rf.ActionType.BUILD_SITE) built += Number(action.points) || 0
		if (action.type === rf.ActionType.TRADE_CONSUMER) sold += Number(action.points) || 0
	}
	return { built, sold, other: (Number(player.score) || 0) - built - sold }
}

const standings = computed(() => {
	const players = store.players || []
	const positions = Array.isArray(store.gameflow.finalPositions) && store.gameflow.finalPositions.length > 0
		? store.gameflow.finalPositions
		: rules.computeFinalPositions({ players })
	const placeBySeat = new Map()
	const ordered = []
	positions.forEach((group, rank) => {
		for (const idx of group || []) {
			if (!players[idx] || placeBySeat.has(idx)) continue
			placeBySeat.set(idx, rank + 1)
			ordered.push(idx)
		}
	})
	for (let idx = 0; idx < players.length; idx++) {
		if (placeBySeat.has(idx)) continue
		placeBySeat.set(idx, positions.length + 1)
		ordered.push(idx)
	}
	const winnerSeats = new Set(
		(positions[0] || []).filter((idx) => players[idx] && !isMissingSeat(players[idx]))
	)
	return ordered.map((index) => {
		const player = players[index]
		const breakdown = breakdownFor(index, player)
		const place = placeBySeat.get(index)
		return {
			index,
			player,
			place,
			placeLabel: view.placeLabel(place),
			name: seatLabel(player),
			colour: personal.getCorrectedColourHex(player.colour),
			winner: winnerSeats.has(index),
			missing: isMissingSeat(player),
			built: breakdown.built,
			sold: breakdown.sold,
			other: breakdown.other,
			bid: Number(player.auctionBid) || 0,
			total: rules.finalScore(player),
		}
	})
})

const winnerSeats = computed(() => standings.value.filter((row) => row.winner).map((row) => row.index))
const winnerNames = computed(() => standings.value.filter((row) => row.winner).map((row) => seatName(row.player)).filter(Boolean).join(", "))
const winnerLine = computed(() => {
	if (!winnerNames.value) return ""
	return winnerSeats.value.length > 1
		? t("action.jointWinners", { names: winnerNames.value })
		: t("action.winnerLine", { names: winnerNames.value })
})
const viewerWon = computed(() => {
	if (!winnerSeats.value.length) return false
	if (personal.trainingGame || personal.trainingOwner === true) return true
	return personal.pov >= 0 && winnerSeats.value.includes(personal.pov)
})

const bgStatsUrl = computed(() => {
	const init = typeof window !== "undefined" ? window.initData || {} : {}
	if (init.bgStatsEnabled !== 1) return undefined
	if (personal.trainingGame || personal.trainingOwner === true) return undefined
	if (!(init.playerNames || []).includes(personal.name)) return undefined
	if (store.gameflow.phase !== rf.PHASE_GAME_OVER) return undefined
	try {
		return buildBgStatsUrl()
	} catch (error) {
		console.error("Unable to build BG Stats URL:", error)
		return undefined
	}
})
const showBgStatsQr = ref(false)
const bgStatsCopied = ref(false)
const bgStatsQrSvg = computed(() => {
	if (!showBgStatsQr.value || !bgStatsUrl.value) return ""
	const qr = typeof window !== "undefined" ? window.OBGQR : undefined
	return qr && typeof qr.toSvg === "function" ? qr.toSvg(bgStatsUrl.value) : ""
})

function copyBgStatsLink() {
	const url = bgStatsUrl.value
	if (!url) return
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		navigator.clipboard.writeText(url).then(() => {
			bgStatsCopied.value = true
			setTimeout(() => (bgStatsCopied.value = false), 2000)
		}).catch((error) => console.error("Unable to copy BG Stats link:", error))
	}
}

const rematchUrl = computed(() => `/createDDLpage/${personal.gameID}/`)
</script>

<template>
	<section class="gameOverPanel" aria-labelledby="gameOverTitle">
		<h2 id="gameOverTitle">{{ $t("action.gameOver") }}</h2>
		<p class="reason">{{ reasonText }}</p>
		<p v-if="winnerLine" class="winnerLine">{{ winnerLine }}</p>
		<p v-if="viewerWon" class="congratulations">{{ $t("action.congratulations") }}</p>

		<div class="standings">
			<article v-for="row in standings" :key="row.index" class="standing" :class="{ winner: row.winner, missing: row.missing }" :style="{ borderTopColor: row.colour }">
				<h3>
					<span v-if="row.winner" class="crown" aria-hidden="true">♛</span>
					<span class="place">{{ row.placeLabel }}</span>
					<span class="standingName">{{ row.name }}</span>
				</h3>
				<dl class="breakdown">
					<dt>{{ $t("results.built") }}</dt><dd>{{ row.built }}</dd>
					<dt>{{ $t("results.sold") }}</dt><dd>{{ row.sold }}</dd>
					<dt>{{ $t("results.other") }}</dt><dd>{{ row.other }}</dd>
					<dt>{{ $t("results.bid") }}</dt><dd>−{{ row.bid }}</dd>
					<dt class="totalLabel"><b>{{ $t("results.total") }}</b></dt><dd><b class="totalValue">{{ row.total }}</b></dd>
				</dl>
			</article>
		</div>

		<p class="rematch">
			<span>{{ $t("action.rematchPrompt") }}</span>
			<a :href="rematchUrl" class="actionsLineButton">{{ $t("action.rematch") }}</a>
		</p>

		<div v-if="bgStatsUrl" id="bgStatsDiv" class="bgStats">
			<a :href="bgStatsUrl" target="_blank" rel="noopener">{{ $t("action.bgStats") }}</a>
			<button type="button" class="actionsLineButton" @click="copyBgStatsLink">{{ bgStatsCopied ? $t("action.bgStatsCopied") : $t("action.bgStatsCopy") }}</button>
			<button type="button" class="actionsLineButton" :aria-expanded="showBgStatsQr" @click="showBgStatsQr = !showBgStatsQr">{{ $t("action.bgStatsQr") }}</button>
			<a href="/profile/#bgStatsEnabled">{{ $t("action.bgStatsSettings") }}</a>
			<div v-if="bgStatsQrSvg" class="bgStatsQr" role="img" :aria-label="$t('action.bgStats')" v-html="bgStatsQrSvg"></div>
		</div>
	</section>
</template>

<style scoped>
.gameOverPanel {
	width: min(100%, 1100px);
	margin: 6px auto 18px;
	padding: 14px 18px 16px;
	box-sizing: border-box;
	border: 1px solid #b9a978;
	border-radius: 8px;
	background: #f7f0dd;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
	text-align: center;
	color: #172f42;
}
.gameOverPanel h2 { margin: 0; font-size: 24px; letter-spacing: 0.03em; }
.reason { margin: 6px 0 0; font-weight: bold; color: #56636c; }
.winnerLine { margin: 10px 0 0; font-size: 22px; font-weight: bold; }
.congratulations { margin: 6px 0 0; font-size: 26px; font-weight: bold; color: #1b6e20; }
.standings {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
	gap: 10px;
	margin-top: 14px;
	text-align: left;
}
.standing {
	padding: 8px 10px 10px;
	border: 1px solid #b9a978;
	border-top: 6px solid;
	border-radius: 6px;
	background: #fffdf5;
	box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}
.standing.winner { background: #fff6cf; box-shadow: 0 0 0 2px #d4a514, 0 2px 6px rgba(0, 0, 0, 0.2); }
.standing.missing { opacity: 0.85; }
.standing h3 { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; font-size: 17px; overflow-wrap: anywhere; }
.crown { color: #c08a00; margin-right: 2px; }
.place { font-weight: bold; }
.breakdown {
	display: grid;
	grid-template-columns: 1fr auto;
	gap: 2px 8px;
	margin: 0;
	font-size: 14px;
}
.breakdown dt { margin: 0; }
.breakdown dd { margin: 0; text-align: right; }
.totalLabel, .totalValue { font-size: 16px; }
.rematch { margin: 14px 0 0; }
.rematch .actionsLineButton { margin-left: 6px; text-decoration: none; color: #172f42; }
.bgStats {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 6px 10px;
	margin-top: 12px;
	font-size: 15px;
}
.bgStats a { color: #1c4f8b; }
.bgStatsQr { flex: 1 1 100%; width: 100%; }
.bgStatsQr :deep(svg) { display: block; width: 100%; max-width: 564px; height: auto; margin: 8px auto; border: 1px solid #000; }
.actionsLineButton {
	margin: 4px;
	width: fit-content;
	border: 2px solid green;
	border-radius: 5px;
	font-weight: bolder;
	padding: 5px 10px;
	cursor: pointer;
	background: #f7fff7;
	font: bold 15px Arial, sans-serif;
}
.actionsLineButton:hover { background: lightgrey; }
</style>
