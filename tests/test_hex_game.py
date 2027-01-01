import copy
import json
import time
from unittest.mock import patch

from django.test import RequestFactory, TestCase, override_settings
from django.urls import reverse

from HEX import HEXconstants as rfHEX
from HEX import codec
from Lobby.models import Game, User


class HexCodecTests(TestCase):
    def test_initial_data_round_trips_with_compression(self):
        data = codec.initial_data(2, False)
        encoded = codec.encode(data)
        self.assertNotIn("stones", encoded)
        self.assertEqual(codec.decode(encoded), data)
        self.assertEqual(codec.decode(encoded)[1][codec.STATE_SIZE], 2)

    def test_malformed_payloads_are_rejected(self):
        data = codec.initial_data(1, True)
        data[0] = 99
        with self.assertRaises(ValueError):
            codec.encode(data)
        with self.assertRaises(ValueError):
            codec.decode("not-base64!!")
        with self.assertRaises(ValueError):
            codec.decode("aGVsbG8=")

    def test_finish_on_departure_sets_winner_and_history(self):
        data = codec.initial_data(1, True)
        codec.finish_on_departure(data, 0, rfHEX.HIST_LEAVE, created_ms=int(time.time() * 1000))
        self.assertEqual(data[1][codec.STATE_WINNER], 1)
        self.assertEqual(data[1][codec.STATE_ACTIVE], -1)
        row = data[2][-1]
        self.assertEqual(row[0], rfHEX.HIST_LEAVE)
        self.assertEqual(row[1], 0)
        self.assertGreaterEqual(row[2], 0)


def make_move(old_data, actor_seat, cell=None, swap=False, winner=None):
    new = copy.deepcopy(old_data)
    state = new[1]
    history = new[2]
    if swap:
        state[codec.STATE_SWAPPED] = 1
        state[codec.STATE_COLOR0], state[codec.STATE_COLOR1] = state[codec.STATE_COLOR1], state[codec.STATE_COLOR0]
        history.append([rfHEX.HIST_SWAP_COLORS, actor_seat, 0])
    else:
        color = state[codec.STATE_COLOR0 + actor_seat]
        state.extend([cell, color])
        history.append([rfHEX.HIST_PLACE_STONE, actor_seat, 0, [cell]])
    state[codec.STATE_TURN] += 1
    new[3] = state[codec.STATE_TURN]
    state[codec.STATE_ACTIVE] = 1 - actor_seat
    if winner is not None:
        state[codec.STATE_WINNER] = winner
        state[codec.STATE_ACTIVE] = -1
    return new


@override_settings(SHOW_IN_DEV_GAME_TO=set())
class HexGameFlowTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="creator", password="pw")
        self.invited = User.objects.create_user(username="invited", password="pw")
        self.spectator = User.objects.create_user(username="spectator", password="pw")
        for name in ("SHADOW", "SHADOW_2"):
            User.objects.create_user(username=name, password="pw")
        self.client.force_login(self.creator)

    def _create(self, **overrides):
        post = {
            "playerNumber": "2",
            "gameName": "HEX test",
            "gameDescription": "",
            "pace": "40",
            "kickoutDuration": "100",
            "player2": "invited",
            "hexSize": "11",
            "hexSwap": "1",
            "hexRed": "creator",
        }
        post.update(overrides)
        return self.client.post(reverse("HEX:createHEXgame"), post)

    def _start(self, game):
        request = RequestFactory().post("/")
        request.user = self.creator
        with patch("django_q.tasks.async_task"):
            game.presenter().startGame(request)
        game.refresh_from_db()
        return game

    def _turn_request(self, game, client_actor, data, latest_update=None, **extra):
        client_actor.force_login(self.creator if client_actor is self.client else self.invited)
        payload = {
            "action": "saveGame",
            "gameID": game.id,
            "latestUpdate": latest_update or game.latestUpdate,
            "gameData": codec.encode(data),
            "turn": data[3],
            "phase": 1 if data[1][codec.STATE_WINNER] != -1 else 0,
        }
        payload.update(extra)
        return client_actor.post(reverse("HEX:processHEXturn"), data=json.dumps(payload), content_type="application/json")

    def test_create_stores_options_and_start_puts_chosen_red_on_seat_zero(self):
        response = self._create(hexSize="13", hexSwap="0", hexRed="opponent")
        self.assertEqual(response.status_code, 302)
        game = Game.objects.get(gameCode="HEX")
        self.assertEqual(game.gameStatus, "WAITING")
        setup = rfHEX.parse_starting_options(json.loads(game.startingOptions))
        self.assertEqual(setup, {"size_index": 2, "swap_rule": False, "red_choice": "opponent"})
        self.assertEqual(game.maxPlayers, 2)

        self._start(game)
        seats = list(game.players.order_by("seat_order"))
        self.assertEqual([gp.player.username for gp in seats], ["invited", "creator"])
        self.assertTrue(seats[0].is_current)
        self.assertFalse(seats[1].is_current)
        self.assertEqual(game.serverCurrentPlayerNamesInTurnOrder, ["invited", "creator"])

    def test_practice_game_handover_of_shadow_display_name(self):
        response = self._create(trainingGame="102", player2="Practice Pal")
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse("indexListType", kwargs={"listType": "current"}))
        game = Game.objects.get(gameCode="HEX")
        self.assertEqual(game.gameStatus, "ACTIVE")
        self.assertTrue(game.statsExcludedGame)
        self.assertEqual(json.loads(game.players.get(player=self.creator).notes), ["Practice Pal"])
        page = self.client.get(reverse("HEX:showHEXgame", args=[game.pk]))
        self.assertEqual(page.status_code, 200)
        self.assertEqual(page.context["displayNames"], {"SHADOW": "Practice Pal"})
        self.assertEqual(page.context["notes"], "")
        self.assertTrue(page.context["trainingGame"])
        # Reloading before the first save still gets the alias; the handover notes stay until then.
        self.assertEqual(self.client.get(reverse("HEX:showHEXgame", args=[game.pk])).context["displayNames"], {"SHADOW": "Practice Pal"})
        self.assertEqual(json.loads(game.players.get(player=self.creator).notes), ["Practice Pal"])

        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        first = make_move(old, 0, cell=0)
        first.append({"SHADOW": "Practice Pal"})
        saved = self.client.post(
            reverse("HEX:processHEXturn"),
            data=json.dumps({"action": "saveGame", "gameID": game.id, "latestUpdate": game.latestUpdate, "gameData": codec.encode(first), "turn": 2, "phase": 0}),
            content_type="application/json",
        )
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(codec.decode(saved.json()["gameData"])[5], {"SHADOW": "Practice Pal"})
        self.assertEqual(game.players.get(player=self.creator).notes, "")

    def test_save_advances_turn_enforces_turn_order_and_stale_writes(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        self.assertEqual(game.players.get(player=self.creator).seat_order, 0)
        old = codec.initial_data_from_options(json.loads(game.startingOptions))

        # Non-current player cannot save.
        invited_client = self.client_class()
        wrong = self._turn_request(game, invited_client, make_move(old, 0, cell=0))
        self.assertEqual(wrong.status_code, 403)

        before_first = game.latestUpdate
        first = self._turn_request(game, self.client, make_move(old, 0, cell=0))
        self.assertEqual(first.status_code, 200)
        payload = first.json()
        self.assertFalse(payload["finishedGame"])
        game.refresh_from_db()
        self.assertEqual(game.turn, 2)
        self.assertEqual(game.players.get(player=self.invited).is_current, True)
        self.assertEqual(game.players.get(player=self.creator).is_current, False)
        saved = codec.decode(game.gameData)
        self.assertEqual(saved[1][codec.STATE_ACTIVE], 1)
        self.assertEqual(saved[2][-1][0], rfHEX.HIST_PLACE_STONE)

        # The outgoing player can no longer save because it is not their turn.
        not_turn = self._turn_request(game, self.client, make_move(saved, 1, cell=1))
        self.assertEqual(not_turn.status_code, 403)

        # A stale save from the current player is rejected without writing.
        stale = self._turn_request(game, invited_client, make_move(saved, 1, cell=1), latest_update=before_first)
        self.assertTrue(stale.json().get("syncError"))

        # Current player moves; a forged actor seat is rejected.
        old = saved
        forged = copy.deepcopy(make_move(old, 0, cell=1))
        forged[2][-1][1] = 0  # actor seat 0, but seat 1 is current
        bad_actor = self._turn_request(game, invited_client, forged)
        self.assertEqual(bad_actor.status_code, 400)

        second = self._turn_request(game, invited_client, make_move(old, 1, cell=1))
        self.assertEqual(second.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.players.get(player=self.creator).is_current, True)
        self.assertEqual(game.turn, 3)

    def test_swap_colours_action_and_turn_checks(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        first = self._turn_request(game, self.client, make_move(old, 0, cell=0))
        self.assertEqual(first.status_code, 200)
        game.refresh_from_db()
        old = codec.decode(game.gameData)
        invited_client = self.client_class()
        swapped = make_move(old, 1, swap=True)
        response = self._turn_request(game, invited_client, swapped)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        saved = codec.decode(game.gameData)
        self.assertEqual(saved[1][codec.STATE_SWAPPED], 1)
        self.assertEqual(saved[1][codec.STATE_COLOR0], 1)
        self.assertEqual(saved[1][codec.STATE_COLOR1], 0)
        self.assertEqual(saved[1][codec.STATE_ACTIVE], 0)
        self.assertEqual(saved[2][-1][0], rfHEX.HIST_SWAP_COLORS)
        self.assertTrue(game.players.get(player=self.creator).is_current)
        # A second swap is not legal.
        old = saved
        again = self._turn_request(game, self.client, make_move(old, 0, swap=True))
        self.assertEqual(again.status_code, 400)

    def test_invalid_payloads_rejected(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        untouched = codec.encode(old)
        response = self.client.post(
            reverse("HEX:processHEXturn"),
            data=json.dumps({"action": "saveGame", "gameID": game.id, "latestUpdate": game.latestUpdate, "gameData": untouched, "turn": 1, "phase": 0}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        bogus = self.client.post(
            reverse("HEX:processHEXturn"),
            data=json.dumps({"action": "saveGame", "gameID": game.id, "latestUpdate": game.latestUpdate, "gameData": "garbage", "turn": 1, "phase": 0}),
            content_type="application/json",
        )
        self.assertEqual(bogus.status_code, 400)

    def test_rewind_restores_previous_position_and_records_the_rewinder(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        first = self._turn_request(game, self.client, make_move(old, 0, cell=0))
        self.assertEqual(first.status_code, 200)
        game.refresh_from_db()
        first_update = game.latestUpdate
        old = codec.decode(game.gameData)
        invited_client = self.client_class()
        second = self._turn_request(game, invited_client, make_move(old, 1, cell=1))
        self.assertEqual(second.status_code, 200)
        game.refresh_from_db()
        second_update = game.latestUpdate
        self.assertEqual(len(json.loads(game.rewindData)), 2)

        invited_client.force_login(self.invited)
        rewind = invited_client.post(
            reverse("HEX:processHEXturn"),
            data=json.dumps({"action": "loadRewind", "gameID": game.id, "latestUpdate": second_update}),
            content_type="application/json",
        )
        self.assertEqual(rewind.status_code, 200)
        restored = codec.decode(rewind.json()["gameData"])
        self.assertEqual(restored[1][codec.STATE_TURN], 2)
        self.assertEqual(len(restored[1]) - codec.STATE_STONES, 2)
        self.assertEqual(restored[2][-1][0], rfHEX.HIST_REWIND)
        self.assertEqual(restored[2][-1][1], 1)
        game.refresh_from_db()
        self.assertEqual(game.players.get(player=self.invited).is_current, True)
        self.assertEqual(len(json.loads(game.rewindData)), 1)

    def test_winning_save_finishes_game_and_notifies(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        winning = make_move(old, 0, cell=0, winner=0)
        with patch("django_q.tasks.async_task") as async_task:
            response = self._turn_request(game, self.client, winning)
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(game.players.get(player=self.creator).winner)
        self.assertFalse(game.players.get(player=self.invited).winner)
        self.assertEqual(game.rewindData, "")
        self.assertTrue(any(call.args and call.args[0].endswith("SN_M_sendEndGameNotificationAnyGame") for call in async_task.call_args_list))
        self.assertTrue(response.json()["finishedGame"])

    def test_resign_finishes_game_for_the_other_player(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        with patch("django_q.tasks.async_task") as async_task:
            response = self.client.post(
                reverse("HEX:processHEXturn"),
                data=json.dumps({"action": "resign", "gameID": game.id, "latestUpdate": game.latestUpdate}),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["finishedGame"])
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(game.players.get(player=self.invited).winner)
        self.assertTrue(game.players.get(player=self.creator).is_missing)
        saved = codec.decode(game.gameData)
        self.assertEqual(saved[1][codec.STATE_WINNER], 1)
        self.assertEqual(saved[2][-1][0], rfHEX.HIST_LEAVE)
        self.assertTrue(any(call.args and call.args[0].endswith("SN_M_sendEndGameNotificationAnyGame") for call in async_task.call_args_list))

    def test_save_resets_kickout_state_and_returns_flexi_bank(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        new = make_move(old, 0, cell=0)
        game.latestUpdate = str((int(time.time()) - 5 * 24 * 60 * 60) * 1000)
        game.save(update_fields=["latestUpdate"])
        response = self._turn_request(game, self.client, new)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        for field in ("secondsToNextKickout", "kickoutRequired", "KickoutFlexiDataArray", "kickoutVotesData", "kickoutVoteThreshold"):
            self.assertIn(field, body)
        self.assertEqual(body["kickoutRequired"], 0)
        self.assertTrue(any(entry[0] == "creator" and entry[1] > 0 for entry in body["KickoutFlexiDataArray"]))

    def test_kickout_finishes_game_for_the_other_player(self):
        self._create(kickoutDuration="10")
        game = self._start(Game.objects.get(gameCode="HEX"))
        old = codec.initial_data_from_options(json.loads(game.startingOptions))
        first = self._turn_request(game, self.client, make_move(old, 0, cell=0))
        self.assertEqual(first.status_code, 200)
        game.refresh_from_db()
        # Make seat 1's turn look expired.
        game.kickoutDuration = 10
        game.latestUpdate = str((int(time.time()) - 1200) * 1000)
        game.save(update_fields=["kickoutDuration", "latestUpdate"])
        invited_client = self.client_class()
        invited_client.force_login(self.creator)  # creator observes/acts as the other active player
        with patch("django_q.tasks.async_task"):
            response = invited_client.post(
                reverse("HEX:processHEXturn"),
                data=json.dumps({
                    "action": "kickout",
                    "gameID": game.id,
                    "latestUpdate": game.latestUpdate,
                    "kickedSeat": 1,
                    "kickedName": "invited",
                    "seat": 0,
                }),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        game.refresh_from_db()
        self.assertEqual(game.gameStatus, "FINISHED")
        self.assertTrue(game.players.get(player=self.creator).winner)
        self.assertTrue(game.players.get(player=self.invited).is_kicked)
        saved = codec.decode(game.gameData)
        self.assertEqual(saved[1][codec.STATE_WINNER], 0)
        self.assertEqual(saved[2][-1][0], rfHEX.HIST_KICK)

    def test_show_page_and_data_endpoints(self):
        self._create()
        game = self._start(Game.objects.get(gameCode="HEX"))
        page = self.client.get(reverse("HEX:showHEXgame", args=[game.pk]))
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, 'name="viewport" content="width=1280, interactive-widget=resizes-content"')
        self.assertContains(page, "initData.startingOptions")
        data = self.client.post(
            reverse("HEX:HEXdata", args=[1]),
            data=json.dumps({"gameID": game.id}),
            content_type="application/json",
        )
        self.assertEqual(data.status_code, 200)
        self.assertEqual(data.json()["latestUpdate"], game.latestUpdate)
        poll = self.client.post(
            reverse("HEX:HEXdata", args=[3]),
            data=json.dumps({"gameID": game.id, "latestUpdate": game.latestUpdate}),
            content_type="application/json",
        )
        self.assertTrue(poll.json()["latest"])
