// Hex create page. Setup choices are sent as POST fields (hexSize, hexSwap, hexRed)
// and stored in startingOptions as strings by HEX/common.py.
function initGameCreation(fillData, setupData = {}) {
	if (global.MT_Creation) {
		global.invitedPlayersArr = []
		autocomplete(document.getElementById("playerToInviteMT"))
		document.getElementById("invitePlayerMTbutton").addEventListener("click", invitePlayerMT)
		return
	}
	if (global.experienced) document.getElementById("experiencedGame").disabled = false
	selectPlayers()
	setKickoutOptions()

	if (fillData) {
		document.getElementById("name").value = setupData.gameName
		document.getElementById("description").value = setupData.gameDescription
		document.getElementById("pace").value = setupData.gamePace
		if (document.getElementById("pace").value == "") document.getElementById("pace").selectedIndex = "2"
		setKickoutOptions()
		validateOptions("pace")

		document.getElementById("kickoutDuration").value = setupData.kickoutDuration
		if (document.getElementById("kickoutDuration").value == "") document.getElementById("kickoutDuration").selectedIndex = "0"

		const startingOptions = setupData.startingOptions || []
		for (const option of startingOptions) {
			if (typeof option !== "string") continue
			if (option.startsWith("hexSize:")) {
				document.getElementById("hexSize").value = option.slice("hexSize:".length)
			} else if (option.startsWith("hexSwap:")) {
				document.getElementById("hexSwap").checked = option.slice("hexSwap:".length) !== "0"
			} else if (option.startsWith("hexRed:")) {
				document.getElementById("hexRed").value = option.slice("hexRed:".length)
			}
		}
		if (startingOptions.includes(102)) {
			document.getElementById("trainingGame").checked = true
			validateOptions("trainingGame")
		}
		if (startingOptions.includes(110)) {
			document.getElementById("learningGame").checked = true
			validateOptions("learningGame")
		}
		if (startingOptions.includes(120)) {
			document.getElementById("experiencedGame").checked = true
			validateOptions("experiencedGame")
		}
		// Set the saved practice aliases after the practice seat placeholders.
		if (setupData.playerNames && setupData.playerNames.length > 0) {
			document.getElementById("player2").value = setupData.playerNames[0]
		}
	}
}

function validateOptions(change) {
	if (change == "pace") {
		setKickoutOptions()
	} else if (GAME_TYPE_OPTIONS.indexOf(change) !== -1) {
		validateGameType(change)
	}
}

// Only two seats exist; the shared create helpers expect a playerNumber select.
function selectPlayers() {
	document.getElementById("playerNumber").value = "2"
	showSeats()
}
