// UND (Undaunted Normandy) create page. Shared plumbing lives in createGamePage.js.
// The scenario option is stored as SO_SCENARIO_BASE (1000) + scenario id.

function selectPlayers() {
	const input = document.getElementById("player2")
	if (!input) return
	const practice = document.getElementById("trainingGame") && document.getElementById("trainingGame").checked
	if (practice) {
		if (!input.value) input.value = SHADOW_NAMES[0]
	} else if (/^SHADOW(_\d+)?$/.test(input.value)) {
		input.value = ""
	}
}

function applyGameType(change) {
	if (change === "privateGame") return
	if (GAME_TYPE_OPTIONS.indexOf(change) !== -1) validateGameType(change)
}

function validateOptions(change) {
	applyGameType(change)
}

function initGameCreation(rematch) {
	const experienced = document.getElementById("experiencedGame")
	if (experienced) experienced.disabled = !global.experienced
	const player2 = document.getElementById("player2")
	if (player2) autocomplete(player2)

	selectPlayers()

	if (rematch) {
		const fields = rematch.fields || {}
		document.getElementById("name").value = fields.name || ""
		document.getElementById("description").value = fields.description || ""
		document.getElementById("pace").value = fields.pace || "30"
		const playerNumber = document.getElementById("playerNumber")
		if (playerNumber) playerNumber.value = "2"

		document.getElementById("privateGame").checked = !!rematch.privateGame
		const options = rematch.startingOptions || []
		const has = (option) => options.indexOf(option) !== -1
		if (document.getElementById("trainingGame")) document.getElementById("trainingGame").checked = has(102)
		if (document.getElementById("learningGame")) document.getElementById("learningGame").checked = has(110)
		if (document.getElementById("experiencedGame")) document.getElementById("experiencedGame").checked = has(120)

		const checkedType = ["trainingGame", "learningGame", "experiencedGame"].find(
			(id) => document.getElementById(id) && document.getElementById(id).checked
		)
		if (checkedType) applyGameType(checkedType)

		const scenarioOption = options.find(
			(option) => typeof option === "number" && option >= 1001 && option <= 1021
		)
		document.getElementById("scenario").value = String(scenarioOption ? scenarioOption - 1000 : 1)

		if (rematch.playerNames && rematch.playerNames.length) {
			document.getElementById("player2").value = rematch.playerNames[0] || ""
		}
	}

	const kickout = document.getElementById("kickoutDuration")
	const duration = rematch ? rematch.kickoutDuration : kickout.value
	setKickoutOptions()
	if (rematch && ![...kickout.options].some((option) => option.value === String(duration))) {
		const previous = Object.values(global.kickoutOptions)
			.flat()
			.find(([value]) => value === Number(duration))
		kickout.add(new Option(previous ? previous[1] : String(duration), duration))
	}
	kickout.value = duration
	selectPlayers()

	document.getElementById("gameCreationForm").addEventListener("submit", function (event) {
		const button = event.submitter || this.querySelector(".createNewGameButton")
		if (!button) return
		button.value = global.creatingText
		button.disabled = true
	})
}
