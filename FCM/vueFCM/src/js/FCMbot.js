import * as rf from "./FCMreference"
import * as model from "./FCMmodel"
import * as controller from "./FCMcontroller"
import * as rules from "./FCMrules"
import * as plyr from "./FCMplayer"
import * as IO from "../backend/FCM_IO"

import { useModelStore } from "../stores/FCMstore.js"
import { usePersonalStore } from "../stores/FCMpersonal"

export function makeBot(player) {
	player.displayName = rf.BOT_NAME
	if (player.money > 0) player.money *= -1
	else player.money = -1
}

export function removeBotPlayers() {
    const store = useModelStore()
	// During gifts only advance the gift queue, never the suspended phase.
	if (store.bailout.pending) {
		controller.settleAutomaticBailoutClaims()
		return
	}
	store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => store.players[idx].displayName != rf.BOT_NAME)
}

export function generatePaydayDefaultMove(playerIndex) {
	const store = useModelStore()
	const playerObj = store.players[playerIndex]
	const due = rules.salary(playerIndex)

	if (due === 0) return [[-8], []]
	if (plyr.hasMilestone(playerIndex, rf.FIRST_TRAINER_USED) && due > playerObj.money) return [[-5], []]

	let unitarySalary = plyr.unitarySalary(playerIndex)
	let fired = []
	const payableWithFood = rules.baseSalary(playerIndex)
	let remaining = due

	if (plyr.hasMilestone(playerIndex, rf.FIRST_BEER_SOLD)) {
		let itemCount = playerObj.resources.filter((r) => r !== rf.COFFEE).length
		remaining = rules.headhuntSalaryDue(playerIndex) + Math.max(payableWithFood - itemCount * unitarySalary, 0)
	}

	// Work on a copy: this generator also runs on the pressing client, and the
	// real gameData is applied downstream via fireEmployee — mutating the store
	// here would double-apply the firing on that client. baseSalary reads the
	// live employee list, so the copy is temporarily swapped in while computing.
	const savedEmployees = playerObj.employees
	playerObj.employees = [...savedEmployees]

	while (remaining > playerObj.money) {
		let fireIndex = -1
		for (let i = playerObj.employees.length - 1; i >= 0; i--) {
			const emp = playerObj.employees[i]
			if (rf.REQUIRE_SALARY.includes(emp) && !rf.NON_FIREABLE_EMPLOYEES.includes(emp)) {
				fireIndex = i
				break
			}
		}
		if (fireIndex === -1) break
		fired.push(playerObj.employees.splice(fireIndex, 1)[0])
		const normalAfterFood = Math.max(rules.baseSalary(playerIndex) - (plyr.hasMilestone(playerIndex, rf.FIRST_BEER_SOLD) ? playerObj.resources.filter((r) => r !== rf.COFFEE).length * unitarySalary : 0), 0)
		remaining = rules.headhuntSalaryDue(playerIndex) + normalAfterFood
	}

	playerObj.employees = savedEmployees

	if (fired.length > 0) return [fired, []]
	if (plyr.hasMilestone(playerIndex, rf.FIRST_BEER_SOLD)) return [[-4], []]
	return [[-8], []]
}

export function generateCleanupDefaultMove(playerIndex) {
	const store = useModelStore()
	const playerObj = store.players[playerIndex]
	if (!rules.isRequiredToPlayCleanUp(playerIndex)) return [-8]
	if (playerObj.resources.length <= 10) return [-1]
	return playerObj.resources.slice(10)
}

export async function passKickout() {
    const store = useModelStore()
    const personal = usePersonalStore()
	personal.kickoutRequired = 0
	if (store.bailout.pending) return controller.declineCurrentBailoutClaim()
	let timedOutPlayerIndex = store.gameflow.turnOrder[0]
	if (!Number.isInteger(timedOutPlayerIndex) || !store.players[timedOutPlayerIndex]) return
	const targetName = store.players[timedOutPlayerIndex].name

	if (!controller.isSimulPhase()) {
		// The timed-out player's default move is composed on whoever clicked the
		// kickout button. resetContext deliberately keeps preMoveData, justFired
		// and justBinned (the simul replay path reads them), so clear them here:
		// otherwise A's skip picks up B's leftovers and composes the wrong move.
		store.context.preMoveData = [[[-9], []], [-9]]
		store.context.justFired.splice(0)
		store.context.justBinned.splice(0)
		if (store.gameflow.phase === rf.PHASE_PAYDAY && store.startingOptions.strictPaydayFridge) {
			// Apply the default firing for real - the strict payday path in
			// endPlayerTurn reads justFired and the live employee list, exactly
			// as a played turn would. Mirrors localFireEmployee.
			const paydayMove = generatePaydayDefaultMove(timedOutPlayerIndex)
			const fired = paydayMove[0][0] >= 0 ? paydayMove[0] : []
			for (const token of fired) {
				if (plyr.fireEmployee(timedOutPlayerIndex, token)) {
					store.availableEmployees[rf.decodeFiredEmployee(token)]++
					store.context.justFired.push(token)
				}
			}
		} else if (store.gameflow.phase === rf.PHASE_CLEAN_UP && store.startingOptions.strictPaydayFridge) {
			// The non-simul cleanup path has no auto-binning: a skipped player
			// just keeps their first 10 resources and discards the rest.
			if (rules.isRequiredToPlayCleanUp(timedOutPlayerIndex)) store.players[timedOutPlayerIndex].resources.splice(10)
		}
		controller.endPlayerTurn(true, false, { passKickoutFor: targetName, passKickoutSeat: timedOutPlayerIndex })
		return
	}

	let moveData = []
	if (store.gameflow.phase === rf.PHASE_SETUP_RESERVE) {
		// A timed-out player never chose a reserve card. Give them the explicit
		// RES_CARD_NONE (RES_CARD_NOT_CHOSEN stays reserved for "not chosen"), and always
		// wrap in an array so the saved move matches the shape the server and
		// processSimulMoveData expect.
		if (store.reserveCards[timedOutPlayerIndex] === rf.RES_CARD_NOT_CHOSEN) store.reserveCards[timedOutPlayerIndex] = rf.RES_CARD_NONE
		moveData = [store.reserveCards[timedOutPlayerIndex]]
	} else if (store.gameflow.phase === rf.PHASE_RESTRUCTURING) {
		let p = store.players[timedOutPlayerIndex]
		// Strip blank slots, exactly as endPlayerTurn does: a kicked player who never
		// placed anyone still has [BLANK_EMPLOYEE_SPACE x ceoSlots] in employees, and
		// saving those poisons the move data for every client that renders the
		// CHOOSE_STRUCTURE history entry
		moveData = [[...p.beach], p.employees.filter((e) => e !== rf.BLANK_EMPLOYEE_SPACE), parseInt(p.OOBpreference) || 0]
	} else if (store.gameflow.phase === rf.PHASE_PAYDAY) {
		let paydayMove = generatePaydayDefaultMove(timedOutPlayerIndex)
		moveData = [paydayMove, [-9]]
	} else if (store.gameflow.phase === rf.PHASE_CLEAN_UP) {
		moveData = [[[-9], []], generateCleanupDefaultMove(timedOutPlayerIndex)]
	}

	let savedPov = personal.pov
	personal.pov = timedOutPlayerIndex
	store.gameflow.turnOrder = store.gameflow.turnOrder.filter((idx) => idx !== timedOutPlayerIndex)
	IO.saveSimulMove(moveData, false, targetName, timedOutPlayerIndex)
	personal.pov = savedPov
}

export async function actionPlayerKickout(targetIndex) {
    const store = useModelStore()
    const personal = usePersonalStore()
	const claimant = rules.currentBailoutPlayer()
	const timedOutPlayerIndex = claimant >= 0 ? claimant : Number.isInteger(targetIndex) && targetIndex >= 0 ? targetIndex : store.gameflow.turnOrder[0]
	if (personal.kickoutRequired !== 2 || !Number.isInteger(timedOutPlayerIndex) || !store.players[timedOutPlayerIndex]) return

	const player = store.players[timedOutPlayerIndex]
	// A recorded vote or a failed request is not a kick: never mark the seat
	// bot-like or write kickout history until the server confirms it.
	const result = await IO.kickout(timedOutPlayerIndex)
	if (!result || result.voteCast) return
	personal.kickoutRequired = 0
	model.addHistory(rf.HIST_KICKOUT, [timedOutPlayerIndex, personal.pov], personal.pov, 0)
	makeBot(player)

	// Count remaining human players
	const botCount = store.players.filter((p) => p.displayName === rf.BOT_NAME).length
	if (botCount >= store.players.length - 1) {
		model.endGame()
		await IO.saveGameNormal(false, false, false)
		return
	}

	// A kicked claimant gets the neutral default gift move, then the queue
	// advances without waiting for the missing seat.
	if (store.bailout.pending) {
		await controller.declineCurrentBailoutClaim()
		return
	}

	// Advance turn - match old JS main.js flow
	if (store.gameflow.phase === rf.PHASE_TURN_ORDER) {
		for (let i = 0; i < store.gameflow.newTurnOrder.length; i++) {
			if (store.gameflow.newTurnOrder[i] === -1) {
				store.gameflow.newTurnOrder[i] = timedOutPlayerIndex
				break
			}
		}
	}
	if (controller.isSimulPhase(store.gameflow.phase)) {
		await IO.saveGameNormal(false, true, false)
	} else {
		await controller.endPlayerTurn(true, false)
	}
}

export function actionResign() {
    const store = useModelStore()
    const personal = usePersonalStore()
	const playerIndex = personal.pov >= 0 ? personal.pov : store.gameflow.turnOrder[0]
	let player = store.players[playerIndex]
	model.addHistory(rf.HIST_RESIGN, [], playerIndex, 0)
	makeBot(player)
	store.context.action = rf.ACT_NONE
	IO.resign(player.name)
}
