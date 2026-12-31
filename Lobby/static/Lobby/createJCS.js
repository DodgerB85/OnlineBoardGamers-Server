// JCS create page. Shared plumbing lives in createGamePage.js.

const JCS_SCENARIOS = ["1710", "1758", "1813", "long1710"]
const JCS_DIFFICULTIES = ["easy", "normal", "hard", "expert"]

function initGameCreation(fillData, setupData = {}) {
	if (global.experienced) document.getElementById("experiencedGame").disabled = false

	selectPlayers()

	if (fillData) {
		document.getElementById("name").value = setupData.gameName
		document.getElementById("description").value = setupData.gameDescription
		document.getElementById("pace").value = setupData.gamePace
		if (document.getElementById("pace").value == "") document.getElementById("pace").selectedIndex = "2"
		validateOptions("pace")
		document.getElementById("playerNumber").value = setupData.playerNumber
		selectPlayers()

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
		document.getElementById("scenario").value = JCS_SCENARIOS.find((s) => startingOptions.includes(s)) || JCS_SCENARIOS[0]
		document.getElementById("setupDraft").checked = startingOptions.includes("setupDraft")
		document.getElementById("privateChat").checked = startingOptions.includes("privateChat")
		document.getElementById("difficulty").value = JCS_DIFFICULTIES.find((d) => startingOptions.includes(d)) || "normal"
	}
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
	}
}

function selectPlayers() {
	showSeats()
	// the Crown only plays with 1 or 2 players
	document.getElementById("difficultyRow").style.display = document.getElementById("playerNumber").value <= 2 ? "" : "none"
}
