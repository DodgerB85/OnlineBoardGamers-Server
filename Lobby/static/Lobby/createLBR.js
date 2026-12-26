// LBR (Land Between Rivers) create page. Shared plumbing lives in createGamePage.js.

function initGameCreation(fillData, setupData = {}) {
	showBoardPreview()
	if (global.MT_Creation) {
		global.invitedPlayersArr = []
		autocomplete(document.getElementById("playerToInviteMT"))
		document.getElementById("invitePlayerMTbutton").addEventListener("click", invitePlayerMT)
		return
	}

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
		document.getElementById("privateGame").checked = Boolean(setupData.privateGame)

		var startingOptions = setupData.startingOptions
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
		if (!startingOptions.includes(102)) document.getElementById("aiGame").checked = setupData.aiGame
		for (var i = 0; i < setupData.playerNames.length; i++) {
			document.getElementById("player" + (i + 2)).value = setupData.playerNames[i]
		}
		syncAiSeats()
		const mapOption = startingOptions.find((option) => typeof option === "string" && option.startsWith("map:"))
		if (mapOption) {
			document.getElementById("mapName").value = mapOption.slice(4)
			showBoardPreview()
		}
		document.getElementById("finishRound").checked = startingOptions.includes("finishRound")
		const aiLevel = startingOptions.find((option) => typeof option === "string" && option.startsWith("ai:"))
		if (aiLevel) document.getElementById("aiLevel").value = aiLevel.slice(3)
		document.getElementById("aiWeaker").checked = startingOptions.includes("aiWeaker")
		document.getElementById("aiForget").checked = startingOptions.includes("aiForget")
		updateAiBadge()
	}
}

function validateOptions(change) {
	if (change == "pace") {
		setKickoutOptions()
		if (document.getElementById("pace").value != 10) {
			document.getElementById("playerNumber").disabled = false
			selectPlayers()
		}
	} else if (GAME_TYPE_OPTIONS.indexOf(change) !== -1) {
		const isChecked = document.getElementById(change).checked
		if (isChecked && ["learningGame", "experiencedGame"].includes(change)) {
			document.getElementById("aiGame").checked = false
		}
		validateGameType(change, ["aiGame"])
		syncAiSeats()
	}
}

function selectPlayers() {
	showSeats()
	syncAiSeats()
}

// An AI game covers every seat below the creator's, so one switch replaces the
// old per-seat toggles. It shows the AI account in each seat box and stays off
// while another game type is checked.
function toggleLBRai() {
	var checked = document.getElementById("aiGame").checked
	;["trainingGame", "privateGame", "learningGame", "experiencedGame"].forEach(function (option) {
		if (checked) removeOption(option)
		else addOption(option)
	})
	selectPlayers()
}

// Board thumbnail in the map icon popover; the game page builds the same paths.
function showBoardPreview() {
	var select = document.getElementById("mapName")
	var preview = document.getElementById("boardPreview")
	if (!select || !preview) return
	preview.src = global.boardImages[select.value]
	preview.alt = select.options[select.selectedIndex].textContent
}

function syncAiSeats() {
	var maxPlayers = parseInt(document.getElementById("playerNumber").value)
	var aiGame = document.getElementById("aiGame").checked
	var aiNames = global.aiNames || []
	document.getElementById("aiGame").disabled = ["trainingGame", "learningGame", "experiencedGame"].some(function (id) {
		return document.getElementById(id).checked
	})
	if (aiGame) document.getElementById("player2help").innerHTML = global.player2aiText
	var aiOptions = document.getElementById("aiOptions")
	if (aiOptions) aiOptions.hidden = !aiGame
	for (var seat = 2; seat <= 4; seat++) {
		var input = document.getElementById("player" + seat)
		if (!input) continue
		if (aiGame && seat <= maxPlayers) input.value = aiNames[seat - 2]
		else if (aiNames.indexOf(input.value) !== -1) input.value = ""
		input.disabled = aiGame
		input.style.opacity = aiGame ? 0.5 : 1
	}
	updateAiBadge()
}

// Mirror the selected strength and handicaps onto the shared AI icon.
function updateAiBadge() {
	var levelSelect = document.getElementById("aiLevel")
	var badge = document.getElementById("aiPreviewLevel")
	if (!levelSelect || !badge) return
	var easy = levelSelect.value == "easy"
	badge.textContent = easy ? "E" : "H"
	badge.className = "lbrAiBadge lbrAiLevel " + (easy ? "easy" : "hard")
	var weaker = document.getElementById("aiWeaker")
	var forget = document.getElementById("aiForget")
	var weakerBadge = document.getElementById("aiPreviewImpulsive")
	var forgetBadge = document.getElementById("aiPreviewForgetful")
	if (weakerBadge && weaker) weakerBadge.hidden = !weaker.checked
	if (forgetBadge && forget) forgetBadge.hidden = !forget.checked
}
