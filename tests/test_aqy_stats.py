from django.test import SimpleTestCase

from siteUtils.calcStats_AQY import get_first_saint


class AQYFirstSaintTests(SimpleTestCase):
    def test_first_choice_wins_over_later_switch_and_other_players(self):
        history = [
            [11, 0, 0, [[], [], [], [], [], 3, 0]],  # player 0 picks San Nicolo
            [11, 1, 0, [[], [], [], [], [], 4, 0]],  # player 1 picks Santa Maria
            [11, 0, 0, [[], [], [], [], [], 1, 1]],  # player 0 switches to Santa Barbara
        ]
        self.assertEqual(get_first_saint(history, 0, 1), 3)
        self.assertEqual(get_first_saint(history, 1, 4), 4)

    def test_never_chose_returns_none_saint(self):
        history = [[11, 0, 0, [[], [], [], [], [], -1, 0]]]
        self.assertEqual(get_first_saint(history, 0, -1), 5)

    def test_missing_history_falls_back_to_final_saint(self):
        self.assertEqual(get_first_saint([], 0, 2), 2)
