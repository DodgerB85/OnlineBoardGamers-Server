import base64
import datetime
import gzip
import json
import os
import sys
import time
from pathlib import Path

import django
from decouple import config
from django.db.models import Q

DEBUG = config("DEBUG", default=False, cast=bool)
PRINT_TIME = True

# Repo root (siteUtils/..); works in this repo and in Docker's /app.
ROOT_DIR = Path(__file__).resolve().parents[1]

if DEBUG:
    os.environ["LOCAL_DB_NAME"] = str(
        config("LOCAL_DB_NAME", default="password", cast=str)
    )
    os.environ["LOCAL_DB_USER"] = str(
        config("LOCAL_DB_USER", default="password", cast=str)
    )
    os.environ["LOCAL_DB_PWD"] = str(
        config("LOCAL_DB_PWD", default="password", cast=str)
    )
    os.environ["LOCAL_DB_HOST"] = "127.0.0.1"

BASE_DIR = ROOT_DIR

# 3. Now sys.path.append is much cleaner
sys.path.append(str(BASE_DIR))

os.environ.setdefault(
    "DJANGO_SETTINGS_MODULE",
    "OnlineBoardGamers.settings",
)

# print(BASE_DIR)

django.setup()
start_calc_time = time.perf_counter()

from Lobby.models import Game

# Saints
SAINT_GIORGIO = 0
SAINT_BARBARA = 1
SAINT_CHRISTOFORI = 2
SAINT_NICOLO = 3
SAINT_MARIA = 4
SAINT_NONE = 5  ## NB THIS IS ACTUALLY -1 IN GAME

# Win history
GAME_WIN_LAST_MAN_STANING = 0
GAME_WIN_ONLY_SAINT_WINNER = 1
GAME_WIN_ONLY_POLLUTION_WINNER = 2
GAME_WIN_TIE = 4

HIST_CITY_BUILD = 11

SAINT_STAT_KEYS = ("saint_stats", "first_saint_stats")
SWITCH_STAT_FIELDS = ("won_with_first_saint", "won_after_switching", "switched")
SAINT_NAMES = [
    "San Giorgio",  # NB_GIORGIO",
    "Santa Barbara",  # NB_BARBARA",
    "San Christofori",  # NB_CHRISTOFORI",
    "San Nicolo",  # NB_NICOLO",
    "Santa Maria",
    "None",
]


##### UTILS
def get_first_saint(history, player_index, final_saint):
    """First saint chosen in history; falls back to the final saint for old games without a recorded pick."""
    for entry in history:
        if (
            entry[0] == HIST_CITY_BUILD
            and entry[1] == player_index
            and len(entry) > 3
            and len(entry[3]) > 5
            and entry[3][5] != -1
        ):
            return entry[3][5]
    return final_saint if final_saint != -1 else SAINT_NONE


def merge_player_counts(data_dict, keys_to_combine, new_key):
    # Initialize the structure based on the format of your data
    combined = {
        "finishedGamesCount": 0,
        "avg_turns_overall": 0,
        "saint_stats": {},
        "first_saint_stats": {},
    }

    total_weighted_turns = 0
    # Dictionary to keep track of total turns for won games per saint to calculate weighted avg
    saint_won_turns_accumulator = {stats_key: {} for stats_key in SAINT_STAT_KEYS}

    for k in keys_to_combine:
        if k not in data_dict:
            continue

        source = data_dict[k]
        count = source.get("finishedGamesCount", 0)
        combined["finishedGamesCount"] += count

        # Accumulate total turns (avg * count) to find the true weighted mean later
        total_weighted_turns += source.get("avg_turns_overall", 0) * count

        for stats_key in SAINT_STAT_KEYS:
            for saint, stats in source.get(stats_key, {}).items():
                if saint not in combined[stats_key]:
                    # Initialize saint entry
                    combined[stats_key][saint] = {
                        "available": 0,
                        "picked": 0,
                        "picked_game_ids": [],
                        "won": 0,
                        "won_game_ids": [],
                        "lost": 0,
                        "lost_game_ids": [],
                        "not_picked": 0,
                        "not_picked_game_ids": [],
                        "picked_percentage": 0,
                        "won_percentage": 0,
                        "won_when_picked_percentage": 0,
                        "bar_chart_data": [0, 0, 0],
                        "avg_turns_when_won": 0,
                    }
                    if stats_key == "first_saint_stats":
                        for field in SWITCH_STAT_FIELDS:
                            combined[stats_key][saint][field] = 0
                            combined[stats_key][saint][f"{field}_game_ids"] = []
                            combined[stats_key][saint][f"{field}_percentage"] = 0
                    saint_won_turns_accumulator[stats_key][saint] = 0

                target = combined[stats_key][saint]

                # Weighted turns for this saint's wins: (avg_turns * number_of_wins)
                wins = stats.get("won", 0)
                saint_won_turns_accumulator[stats_key][saint] += (
                    stats.get("avg_turns_when_won", 0) * wins
                )

                # Aggregate totals
                target["available"] += stats.get("available", 0)
                target["picked"] += stats.get("picked", 0)
                target["won"] += stats.get("won", 0)
                target["lost"] += stats.get("lost", 0)
                target["not_picked"] += stats.get("not_picked", 0)

                # Merge ID lists
                target["picked_game_ids"].extend(stats.get("picked_game_ids", []))
                target["won_game_ids"].extend(stats.get("won_game_ids", []))
                target["lost_game_ids"].extend(stats.get("lost_game_ids", []))
                target["not_picked_game_ids"].extend(stats.get("not_picked_game_ids", []))
                if stats_key == "first_saint_stats":
                    for field in SWITCH_STAT_FIELDS:
                        target[field] += stats.get(field, 0)
                        target[f"{field}_game_ids"].extend(stats.get(f"{field}_game_ids", []))

    # 1. Finalize Overall Average Turns
    if combined["finishedGamesCount"] > 0:
        combined["avg_turns_overall"] = round(
            total_weighted_turns / combined["finishedGamesCount"], 2
        )

    # Recalculate percentages and bar_chart_data for the new combined entry
    for stats_key in SAINT_STAT_KEYS:
        for saint, stats in combined[stats_key].items():
            # Avoid division by zero
            avail = stats["available"] if stats["available"] > 0 else 1
            pick = stats["picked"] if stats["picked"] > 0 else 1
            wins = stats["won"] if stats["won"] > 0 else 1

            stats["picked_percentage"] = round((stats["picked"] / avail) * 100)
            stats["won_percentage"] = round((stats["won"] / avail) * 100)
            stats["won_when_picked_percentage"] = round((stats["won"] / pick) * 100)
            stats["bar_chart_data"] = [stats["won"], stats["lost"], stats["not_picked"]]
            if stats_key == "first_saint_stats":
                for field in SWITCH_STAT_FIELDS:
                    stats[f"{field}_percentage"] = round(stats[field] / pick * 100)

            # Calculate weighted average for wins: (Total Won Turns / Total Wins)
            stats["avg_turns_when_won"] = round(
                saint_won_turns_accumulator[stats_key][saint] / wins, 2
            )

    data_dict[new_key] = combined


## END UTILS

PLAYER_COUNTS = [2, 3, 4]


def fetch_games_to_analyse():
    """Fetches every game to analyse for a run in one pass, shared by all player counts.

    Each player count used to run its own full scan of the finished AQY games, so the same
    rows (and the same decompression work) were repeated per player count. One query for all
    of them, split by maxPlayers in Python - order_by("id") matches the order the per-player
    count queries returned, so the game id lists in the output are unchanged.
    """
    query = Q(
        gameStatus="FINISHED",
        statsExcludedGame=False,
        turn__gte=4,
        maxPlayers__in=PLAYER_COUNTS,
        gameCode="AQY",
    )
    query &= ~Q(players__player__username="SHADOW")
    query &= ~Q(players__is_missing=True)

    rows_by_player_count = {playerCount: [] for playerCount in PLAYER_COUNTS}
    for game_data_encoded, game_id, game_turn, max_players in (
        Game.objects.filter(query)
        .order_by("id")
        .values_list("gameData", "id", "turn", "maxPlayers")
    ):
        rows_by_player_count[max_players].append((game_data_encoded, game_id, game_turn))

    return rows_by_player_count


def analyze_games(player_count_index):
    """Analyzes game data for a given player count."""
    NUM_SAINT_OPTIONS = 6
    SAINTS_PICKED: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    SAINTS_WON: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    SAINTS_NOT_PICKED: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    SAINTS_LOST: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    SAINTS_WON_TURNS: dict[int, list[int]] = {
        i: [] for i in range(6)
    }  # Track turns for wins
    FIRST_SAINTS_PICKED: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_WON: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_LOST: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_NOT_PICKED: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_WON_TURNS: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_WON_WITH_SAINT: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_WON_AFTER_SWITCHING: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    FIRST_SAINTS_SWITCHED: dict[int, list[int]] = {i: [] for i in range(NUM_SAINT_OPTIONS)}
    total_turns_list = []

    playerCount = player_count_index

    dataSet = FETCHED_GAMES[playerCount]

    finishedGamesCount = len(dataSet)

    for game_data_encoded, game_id, game_turn in dataSet:
        try:
            decompressed_string = gzip.decompress(base64.b64decode(game_data_encoded)).decode("utf-8")
            raw_data = json.loads(decompressed_string)
        except Exception as e:
            print(f"Game ERROR - COULD NOT DECOMPRESS: {e}")
            continue

        # TRACK WHICH SAINTS ARE PICKED IN THIS SPECIFIC GAME
        saints_picked_in_this_game = set()
        first_saints_picked_in_this_game = set()

        total_turns_list.append(game_turn)
        playerData = raw_data[1]
        history = raw_data[3]
        # find the last history entry
        last_history = history[-1]
        # get the last turn
        last_entry3 = last_history[3]
        # get the last turn winner_reason
        winner_reason = last_entry3[0]
        if winner_reason == GAME_WIN_LAST_MAN_STANING:
            print(f"ERROR: LAST MAN STANDING WIN FOUND IN GAME {game_id}")
            pass
        winners_arr = last_entry3[1]

        for playedIdx, player in enumerate(playerData):
            player_saint = player[3]

            # -1 is no saint, but change to 5 for east of use
            if player_saint == -1:
                player_saint = 5

            SAINTS_PICKED[player_saint].append(game_id)
            saints_picked_in_this_game.add(player_saint)

            first_saint = get_first_saint(history, playedIdx, player[3])
            FIRST_SAINTS_PICKED[first_saint].append(game_id)
            first_saints_picked_in_this_game.add(first_saint)
            switched = first_saint != player_saint
            if switched:
                FIRST_SAINTS_SWITCHED[first_saint].append(game_id)

            # print(f"{player_name} picked saint {player_saint} winners_arr {winners_arr} player_name in winners_arr {player_name in winners_arr}")
            is_winner = playedIdx in winners_arr

            # Update stats for winner
            if is_winner:
                SAINTS_WON[player_saint].append(game_id)
                SAINTS_WON_TURNS[player_saint].append(game_turn)
                FIRST_SAINTS_WON[first_saint].append(game_id)
                FIRST_SAINTS_WON_TURNS[first_saint].append(game_turn)
                if switched:
                    FIRST_SAINTS_WON_AFTER_SWITCHING[first_saint].append(game_id)
                else:
                    FIRST_SAINTS_WON_WITH_SAINT[first_saint].append(game_id)
            else:
                SAINTS_LOST[player_saint].append(game_id)
                FIRST_SAINTS_LOST[first_saint].append(game_id)

        for s_id in range(NUM_SAINT_OPTIONS):
            if s_id not in saints_picked_in_this_game:
                SAINTS_NOT_PICKED[s_id].append(game_id)
            if s_id not in first_saints_picked_in_this_game:
                FIRST_SAINTS_NOT_PICKED[s_id].append(game_id)

    # if player_count_index == 3:
    #    print(finishedGamesCount)
    #    print(SAINTS_PICKED[SAINT_MARIA])
    #    print(len(SAINTS_PICKED[SAINT_MARIA]))

    return (
        finishedGamesCount,
        SAINTS_NOT_PICKED,
        SAINTS_PICKED,
        SAINTS_WON,
        SAINTS_LOST,
        # SPEC_WON,
        playerCount,
        # seat_wins_4p,
        # seat_wins_4p_ids,
        # seat_wins_4pT,
        # seat_wins_4pT_ids,
        total_turns_list,
        SAINTS_WON_TURNS,
        FIRST_SAINTS_NOT_PICKED,
        FIRST_SAINTS_PICKED,
        FIRST_SAINTS_WON,
        FIRST_SAINTS_LOST,
        FIRST_SAINTS_WON_TURNS,
        FIRST_SAINTS_WON_WITH_SAINT,
        FIRST_SAINTS_WON_AFTER_SWITCHING,
        FIRST_SAINTS_SWITCHED,
    )


def calculate_stats(
    SAINTS_NOT_PICKED,
    SAINTS_PICKED,
    SAINTS_WON,
    SAINTS_LOST,
    # SPEC_WON,
    finishedGamesCount,
    playerCount,
    # schism_games,
    total_turns_list,
    SAINTS_WON_TURNS,
):
    """Calculates statistics based on the game data."""
    # Calculate overall average for this player count
    avg_turns_overall = (
        sum(total_turns_list) / len(total_turns_list) if total_turns_list else 0
    )

    SAINT_STATS_DATA = {}
    # all_game_ids = list(set(SAINTS_AVAILABLE[0] + SAINTS_AVAILABLE[1] + SAINTS_AVAILABLE[2] + SAINTS_AVAILABLE[3] + SAINTS_AVAILABLE[4] + SAINTS_AVAILABLE[5]))

    for i in range(len(SAINT_NAMES)):
        saint_name = SAINT_NAMES[i]
        # if saint_name == "None":
        #    not_picked_game_ids = []
        #    not_picked_count = 0  # placeholder 0
        # else:

        win_turns = SAINTS_WON_TURNS[i]
        avg_turns_when_won = sum(win_turns) / len(win_turns) if win_turns else 0

        not_picked_game_ids = list(
            set(SAINTS_NOT_PICKED[i])
        )  # - set(SAINTS_PICKED[i]))  # Available but not picked
        not_picked_count = len(not_picked_game_ids)

        picked_count = len(SAINTS_PICKED[i])
        picked_game_ids = SAINTS_PICKED[i]
        won_count = len(SAINTS_WON[i])
        won_game_ids = SAINTS_WON[i]
        lost_game_ids = SAINTS_LOST[i]
        lost_count = len(lost_game_ids)

        available_count = finishedGamesCount

        picked_percentage = (
            round(picked_count / (available_count * playerCount) * 100)
            if available_count != 0
            else 0
        )
        won_percentage = (
            round(won_count / available_count * 100) if available_count != 0 else 0
        )
        won_when_picked_percentage = (
            round(won_count / picked_count * 100) if picked_count != 0 else 0
        )

        SAINT_STATS_DATA[saint_name] = {
            "available": available_count,
            # "available_game_ids": not_picked_game_ids,
            "picked": picked_count,
            "picked_game_ids": picked_game_ids,
            "won": won_count,
            "won_game_ids": won_game_ids,
            "lost": lost_count,
            "lost_game_ids": lost_game_ids,
            "not_picked": not_picked_count,
            "not_picked_game_ids": not_picked_game_ids,
            "picked_percentage": picked_percentage,
            "won_percentage": won_percentage,
            "won_when_picked_percentage": won_when_picked_percentage,
            "bar_chart_data": [won_count, lost_count, not_picked_count],
            "avg_turns_when_won": round(avg_turns_when_won, 2),
        }

    return SAINT_STATS_DATA, round(avg_turns_overall, 2)


def generate_stats_data():
    """Generates the stats data for all player counts."""
    ALL_DATA: dict[str, str | int | object] = {}

    # Get the current UTC time
    current_time = datetime.datetime.now(datetime.UTC)
    time_string = current_time.strftime("%H:%M GMT - %d %B %Y")
    ALL_DATA["time_string"] = time_string

    ALL_DATA["player_counts"] = {}

    for playerCountIndex in PLAYER_COUNTS:
        (
            finishedGamesCount,
            SAINTS_NOT_PICKED,
            SAINTS_PICKED,
            SAINTS_WON,
            SAINTS_LOST,
            # SPEC_WON,
            playerCount,
            # seat_wins_4p,
            # seat_wins_4p_ids,
            # seat_wins_4pT,
            # seat_wins_4pT_ids,
            total_turns_list,
            SAINTS_WON_TURNS,
            FIRST_SAINTS_NOT_PICKED,
            FIRST_SAINTS_PICKED,
            FIRST_SAINTS_WON,
            FIRST_SAINTS_LOST,
            FIRST_SAINTS_WON_TURNS,
            FIRST_SAINTS_WON_WITH_SAINT,
            FIRST_SAINTS_WON_AFTER_SWITCHING,
            FIRST_SAINTS_SWITCHED,
        ) = analyze_games(playerCountIndex)

        SAINT_STATS_DATA, avg_turns_overall = calculate_stats(
            SAINTS_NOT_PICKED,
            SAINTS_PICKED,
            SAINTS_WON,
            SAINTS_LOST,
            # SPEC_WON,
            finishedGamesCount,
            playerCount,
            # schism_games,
            total_turns_list,
            SAINTS_WON_TURNS,
        )

        FIRST_SAINT_STATS_DATA, _ = calculate_stats(
            FIRST_SAINTS_NOT_PICKED,
            FIRST_SAINTS_PICKED,
            FIRST_SAINTS_WON,
            FIRST_SAINTS_LOST,
            finishedGamesCount,
            playerCount,
            total_turns_list,
            FIRST_SAINTS_WON_TURNS,
        )

        for i, saint_name in enumerate(SAINT_NAMES):
            saint_stats = FIRST_SAINT_STATS_DATA[saint_name]
            picked = saint_stats["picked"]
            for field, game_ids in (
                ("won_with_first_saint", FIRST_SAINTS_WON_WITH_SAINT[i]),
                ("won_after_switching", FIRST_SAINTS_WON_AFTER_SWITCHING[i]),
                ("switched", FIRST_SAINTS_SWITCHED[i]),
            ):
                saint_stats[field] = len(game_ids)
                saint_stats[f"{field}_game_ids"] = game_ids
                saint_stats[f"{field}_percentage"] = round(len(game_ids) / picked * 100) if picked else 0

        player_data = {
            "finishedGamesCount": finishedGamesCount,
            "avg_turns_overall": avg_turns_overall,
            "saint_stats": SAINT_STATS_DATA,
            "first_saint_stats": FIRST_SAINT_STATS_DATA,
            # "spec_stats": S_STATS_DATA,
        }

        ALL_DATA["player_counts"][playerCount] = player_data

    # Now combined playercounts 2,3,4 into a combined data set under 9 players

    # ALL_DATA["player_counts"]["9"] = {
    #    "finishedGamesCount": ALL_DATA["player_counts"][2]["finishedGamesCount"] + ALL_DATA["player_counts"][3]["finishedGamesCount"] + ALL_DATA["player_counts"][4]["finishedGamesCount"],
    #    "saint_stats": ALL_DATA["player_counts"][2]["saint_stats"] + ALL_DATA["player_counts"][3]["saint_stats"] + ALL_DATA["player_counts"][4]["saint_stats"],
    # }
    # Convert your dicts to Counters and add them
    merge_player_counts(ALL_DATA["player_counts"], [2, 3, 4], "combined_2_3_4")

    #### END OF 2/3/4 PLAYERS

    return ALL_DATA


if __name__ == "__main__":
    FETCHED_GAMES = fetch_games_to_analyse()

    # Generate regular stats
    ALL_DATA = generate_stats_data()

    file_path = BASE_DIR / "AQY" / "AQYstats" / "AQY_stats.json"

    # Write then swap in, so AQYstats never reads a half-written file.
    tmp_path = file_path.with_name(file_path.name + ".tmp")
    with open(tmp_path, mode="w") as filehandle:
        json.dump(ALL_DATA, filehandle, indent=4)
    os.replace(tmp_path, file_path)

    # Calculate and print execution time
    calc_time = time.perf_counter() - start_calc_time
    if PRINT_TIME:
        print("****** calc time: " + str(calc_time))
