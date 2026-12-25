"""The official-rulings help page renders and cites designer posts."""

import re

from django.test import TestCase


class FcmRulingsHelpTests(TestCase):
    def test_rulings_page_is_linked_and_cites_designer_posts(self):
        main = self.client.get("/FCM/help/")
        self.assertContains(main, "/FCM/rulingsHelp/")

        response = self.client.get("/FCM/rulingsHelp/")
        self.assertEqual(response.status_code, 200)
        body = response.content.decode()
        self.assertIn("Food Chain Magnate Official Rulings", body)
        for designer in ("Jeroen Doumen", "Joris Wiersinga"):
            self.assertIn(designer, body)
        self.assertGreaterEqual(
            len(re.findall(r'href="https://boardgamegeek\.com/thread/\d+/article/\d+', body)),
            20,
        )
