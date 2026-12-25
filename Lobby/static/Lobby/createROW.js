function selectPlayers() {
	const count = Number(document.getElementById("playerNumber").value)
	const practice = document.getElementById("trainingGame").checked
	const hasAI = document.getElementById("rowAI").checked
	for (let seat = 2; seat <= 4; seat++) {
		const input = document.getElementById("player" + seat)
		const visible = !hasAI && seat <= count
		document.getElementById("selPlayer" + seat).style.display = visible ? "flex" : "none"
		input.disabled = !visible
		if (practice && visible) {
			if (!input.value) input.value = SHADOW_NAMES[seat - 2]
		} else if (/^SHADOW(_\d+)?$/.test(input.value)) {
			input.value = ""
		}
	}
}

function toggleEditionOptions() {
	const second = document.getElementById("edition").value === "SECOND"
	for (const [option, enabled] of [["simmental", second], ["building11", !second], ["building13", !second]]) {
		document.getElementById(option + "Row").style.display = enabled ? "flex" : "none"
		document.getElementById(option).disabled = !enabled
	}
}

function toggleRowAI() {
	const checked = document.getElementById("rowAI").checked
	document.getElementById("rowAIDifficultyRow").style.display = checked ? "flex" : "none"
	for (const option of ["trainingGame", "privateGame", "learningGame", "experiencedGame"]) {
		if (checked) removeOption(option)
		else if (option !== "experiencedGame" || global.experienced) addOption(option)
	}
	const playerNumber = document.getElementById("playerNumber")
	if (checked) playerNumber.value = "2"
	playerNumber.disabled = checked || document.getElementById("learningGame").checked
	selectPlayers()
}

function validateOptions(change) {
	if (change === "privateGame") return
	validateGameType(change, ["rowAI"])
	document.getElementById("rowAI").disabled = ["trainingGame", "learningGame", "experiencedGame"]
		.some(id => document.getElementById(id).checked)
}

function initGameCreation(rematch) {
	if (global.MT_Creation) {
		global.invitedPlayersArr = []
		autocomplete(document.getElementById("playerToInviteMT"))
		document.getElementById("invitePlayerMTbutton").addEventListener("click", invitePlayerMT)
		toggleEditionOptions()
		return
	}
	document.getElementById("experiencedGame").disabled = !global.experienced
	for (let seat = 2; seat <= 4; seat++) autocomplete(document.getElementById("player" + seat))

	if (rematch) {
		if (rematch.fields.playerNumber === 1) document.getElementById("playerNumber").add(new Option("1", "1"))
		for (const [id, value] of Object.entries(rematch.fields)) document.getElementById(id).value = value
		const has = option => rematch.startingOptions.includes(option)
		document.getElementById("privateGame").checked = rematch.privateGame
		document.getElementById("edition").value = has(2) ? "SECOND" : has(3) ? "FIRST_RTTN" : "FIRST"
		document.getElementById("mode").value = has(20) ? "STRATEGIC" : "ORIGINAL"
		document.getElementById("buildings").value = has(21) ? "BEGINNER" : "RANDOMIZED"
		document.getElementById("playerOrder").value = has(22) ? "BIDDING" : "RANDOMIZED"
		document.getElementById("variant").value = has(23) ? "BALANCED" : "ORIGINAL"
		for (const [id, option] of Object.entries({
			simmental: 4, stationMasterPromos: 24, building11: 25, building13: 26,
			trainingGame: 102, learningGame: 110, experiencedGame: 120,
		})) document.getElementById(id).checked = has(option)
		const difficulty = ["EASY", "MEDIUM", "HARD", "VERY_HARD"].find((_, i) => has(i + 27))
		document.getElementById("rowAI").checked = Boolean(difficulty)
		if (difficulty) document.getElementById("difficulty").value = difficulty
		if (document.getElementById("rowAI").checked) toggleRowAI()
		else {
			const type = ["trainingGame", "learningGame", "experiencedGame"].find(id => document.getElementById(id).checked)
			if (type) {
				const playerNumber = document.getElementById("playerNumber")
				const count = playerNumber.value
				validateOptions(type)
				playerNumber.value = count
			}
		}
		rematch.playerNames.forEach((name, index) => {
			document.getElementById("player" + (index + 2)).value = name
		})
	}
	const kickout = document.getElementById("kickoutDuration")
	const duration = rematch ? rematch.kickoutDuration : kickout.value
	setKickoutOptions()
	if (rematch && ![...kickout.options].some(option => option.value === String(duration))) {
		const previous = Object.values(global.kickoutOptions).flat().find(([value]) => value === Number(duration))
		kickout.add(new Option(previous?.[1] ?? String(duration), duration))
	}
	kickout.value = duration
	toggleEditionOptions()
	selectPlayers()

	document.getElementById("gameCreationForm").addEventListener("submit", function (event) {
		const button = event.submitter || this.querySelector(".createNewGameButton")
		button.value = global.creatingText
		button.disabled = true
	})
}
