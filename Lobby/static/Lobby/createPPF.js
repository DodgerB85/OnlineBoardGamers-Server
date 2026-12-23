// PPF create page. Shared plumbing lives in createGamePage.js.

const PPF_OPTIONAL_RULES = ["nationBuilding", "badal", "wazirs", "khyberKnives", "openHands"]

function updatePPFExpansions() {
	const hasKhyberKnives = document.getElementById("khyberKnives").checked
	const nationBuilding = document.getElementById("nationBuilding")
	const wazirs = document.getElementById("wazirs")
	if (hasKhyberKnives) {
		nationBuilding.checked = true
		wazirs.checked = false
	}
	nationBuilding.disabled = hasKhyberKnives
	wazirs.disabled = hasKhyberKnives
}

function initGameCreation(fillData, setupData = {}) {
	if (global.experienced) document.getElementById("experiencedGame").disabled = false

	showSeats()

	if (fillData) {
		document.getElementById("name").value = setupData.gameName
		document.getElementById("description").value = setupData.gameDescription
		document.getElementById("pace").value = setupData.gamePace
		if (document.getElementById("pace").value == "") document.getElementById("pace").selectedIndex = "2"
		validateOptions("pace")
		document.getElementById("playerNumber").value = setupData.playerNumber
		showSeats()

		document.getElementById("kickoutDuration").value = setupData.kickoutDuration
		if (document.getElementById("kickoutDuration").value == "") document.getElementById("kickoutDuration").selectedIndex = "0"

		document.getElementById("privateGame").checked = Boolean(setupData.privateGame)
		var startingOptions = setupData.startingOptions
		if (startingOptions.includes(102)) {
			document.getElementById("trainingGame").checked = true
			validateOptions("trainingGame")
		}
		if (startingOptions.includes(110)) document.getElementById("learningGame").checked = true
		if (startingOptions.includes(120)) document.getElementById("experiencedGame").checked = true
		for (var i = 0; i < setupData.playerNames.length; i++) {
			document.getElementById("player" + (i + 2)).value = setupData.playerNames[i]
		}
		for (const rule of PPF_OPTIONAL_RULES) document.getElementById(rule).checked = startingOptions.includes(rule)
		if (setupData.aiGame) {
			document.getElementById("aiGame").checked = true
			document.getElementById("aiAggressive").checked = startingOptions.includes("aiAggressive")
			togglePPFai()
		}
	}
	updatePPFExpansions()
}

function validateOptions(change) {
	if (change == "pace") {
		setKickoutOptions()
		if (document.getElementById("pace").value != 10) {
			document.getElementById("playerNumber").disabled = false
			showSeats()
		}
	} else if (GAME_TYPE_OPTIONS.indexOf(change) !== -1) {
		validateGameType(change)
	} else if (PPF_OPTIONAL_RULES.includes(change)) {
		updatePPFExpansions()
	}
}

function selectPlayers() {
	showSeats()
	syncAiSeats()
}

// An AI game puts the AI in every seat but the creator's; it stays off while
// another game type is checked.
function togglePPFai() {
	var checked = document.getElementById("aiGame").checked
	document.getElementById("aiOptions").hidden = !checked
	;["trainingGame", "privateGame", "learningGame", "experiencedGame"].forEach(function (option) {
		if (checked) removeOption(option)
		else addOption(option)
	})
	selectPlayers()
}

function syncAiSeats() {
	var maxPlayers = parseInt(document.getElementById("playerNumber").value)
	var aiGame = document.getElementById("aiGame").checked
	var aiNames = global.aiNames || []
	document.getElementById("aiGame").disabled = ["trainingGame", "learningGame", "experiencedGame"].some(function (id) {
		return document.getElementById(id).checked
	})
	if (aiGame) document.getElementById("player2help").innerHTML = global.player2aiText
	for (var seat = 2; seat <= 5; seat++) {
		var input = document.getElementById("player" + seat)
		if (!input) continue
		if (aiGame && seat <= maxPlayers) input.value = aiNames[seat - 2]
		else if (aiNames.indexOf(input.value) !== -1) input.value = ""
		input.disabled = aiGame
		input.style.opacity = aiGame ? 0.5 : 1
	}
}
