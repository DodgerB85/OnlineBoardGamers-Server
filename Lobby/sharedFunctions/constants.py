from typing import Final

# Accounts allowed to act for any seat. Keep in step with
# Lobby/static/Lobby/common/superUsers.js.
SUPER_USERNAMES = {"BotKickStarter", "mihai_dev"}

# Ordered list of shadow player usernames (used when creating training games)
SHADOW_PLAYER_NAMES = ["SHADOW", "SHADOW_2", "SHADOW_3", "SHADOW_4", "SHADOW_5"]
# Full set of bot/shadow usernames for membership checks (is-my-move, kickout, etc.)
FCM_CAP3_USERNAMES = ("FcmAI", "FcmAI_2", "FcmAI_3", "FcmAI_4", "FcmAI_5")
SHADOW_USERNAMES = {*SHADOW_PLAYER_NAMES, FCM_CAP3_USERNAMES[0]}
# Accounts that must never be taken through registration or a username change.
RESERVED_USERNAMES = {
    *SHADOW_USERNAMES,
    *FCM_CAP3_USERNAMES,
    "AqyBot",
    "BusBot",
    "BotKickStarter",
    "CnsBot",
    "DdlBot",
    "FCMtourneyAdmin",
    "FcmBot",
    "HcBot",
    "HlcBot",
    "IndBot",
    "KfwBot",
    "LBR AI",
    "LBR Bot",
    "LbrBot",
    "LBRAI",
    "LBRAI2",
    "LBRAI3",
    "LBRAI4",
    "PPFAI",
    "PPFAI2",
    "PPFAI3",
    "PPFAI4",
    "PPFAI5",
    "NtrBot",
    "PaxBot",
    "RnbBot",
    "RowAI",
    "RowBot",
    "UndBot",
    "TGZtourneyAdmin",
    "TgzBot",
    "UrBot",
    "WebBot",
    "admin",
    "mihai_dev",
}
RESERVED_USERNAMES_CASEFOLD = {name.casefold() for name in RESERVED_USERNAMES}
DELETE_VOTE_TOPIC: Final = "delete_game_votes"
STATS_EXCLUDE_VOTE_TOPIC = "stats_exclude_votes"
REWIND_CONSENT_VOTE_TOPIC = "rewind_consent_votes"
KICKOUT_VOTE_TOPIC = "kickout_player_votes"
# A player whose kickout vote is this old may kick out alone (no majority needed)
KICKOUT_VOTE_SOLO_DELAY_SECONDS = 2 * 24 * 60 * 60
BLANK_MESSAGE_TEMPLATE = {
    "gameID": 0,
    "gameName": "NO_GAME_NAME",
    "gameCode": "NON",
    "maxPlayers": 0,
    "username": "NO_USERNAME",
    "currentPlayersString": "NO_CURRENT_PLAYERS",
    "domain": "www.onlineboardgamers.com",
    "relatedMainTournamentID": 0,
    "relatedMiniTournamentID": 0,
}

# PACE
PACE_LIVE = 10
PACE_FAST = 20
PACE_STANDARD = 30
PACE_SLOW = 40
PACE_CASUAL = 50

# KICKOUT DURATIONS
KICKOUT_5_MINUTES = 5
KICKOUT_10_MINUTES = 10
KICKOUT_20_MINUTES = 20
KICKOUT_12_HOURS = 50
KICKOUT_1_DAY = 100
KICKOUT_2_DAYS = 200
KICKOUT_3_DAYS = 300
KICKOUT_5_DAYS = 500

# COMMON STARTING OPTIONS
SO_TRAINING_GAME = 102
SO_LEARNING_GAME = 110
SO_EXPERIENCED_GAME = 120
