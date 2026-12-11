// PPF create page. Shared plumbing lives in createGamePage.js.

const PPF_OPTIONAL_RULES = ["nationBuilding", "badal", "wazirs", "khyberKnives"]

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

		var startingOptions = setupData.startingOptions
		if (startingOptions.includes(102)) {
			document.getElementById("trainingGame").checked = true
			validateOptions("trainingGame")
		}
		if (startingOptions.includes(110)) document.getElementById("learningGame").checked = true
		if (startingOptions.includes(120)) document.getElementById("experiencedGame").checked = true
		if (!startingOptions.includes(102)) {
			for (var i = 0; i < setupData.playerNames.length; i++) {
				document.getElementById("player" + (i + 2)).value = setupData.playerNames[i]
			}
		}
		for (const rule of PPF_OPTIONAL_RULES) document.getElementById(rule).checked = startingOptions.includes(rule)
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
}
