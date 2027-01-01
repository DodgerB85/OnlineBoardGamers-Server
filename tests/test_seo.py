"""Public pages must be crawlable with their own canonical URL and title."""

from http import HTTPStatus

from django.test import TestCase, override_settings


class SeoTests(TestCase):
    def test_sitemap_lists_public_pages(self):
        response = self.client.get("/sitemap.xml")

        self.assertEqual(response.status_code, HTTPStatus.OK)
        body = response.content.decode()
        self.assertIn("<loc>https://www.onlineboardgamers.com/help/</loc>", body)
        for path in ("/FCM/help/", "/FCM/rulingsHelp/", "/HLC/help/", "/RNB/help/", "/URR/help/"):
            self.assertIn(path, body)

    @override_settings(GAMES_IN_DEV=set())
    def test_sitemap_lists_lbr_help_when_not_in_dev(self):
        response = self.client.get("/sitemap.xml")

        self.assertIn("<loc>https://www.onlineboardgamers.com/LBR/help/</loc>", response.content.decode())
        self.assertIn("<loc>https://www.onlineboardgamers.com/ROW/help/</loc>", response.content.decode())
        self.assertIn("<loc>https://www.onlineboardgamers.com/UND/help/</loc>", response.content.decode())
        self.assertIn("<loc>https://www.onlineboardgamers.com/NTR/help/</loc>", response.content.decode())
        self.assertContains(self.client.get("/llms.txt"), "https://www.onlineboardgamers.com/LBR/help/")
        self.assertContains(self.client.get("/llms.txt"), "https://www.onlineboardgamers.com/NTR/help/")
        self.assertContains(self.client.get("/llms.txt"), "https://www.onlineboardgamers.com/UND/help/")

    @override_settings(GAMES_IN_DEV={"LBR", "ROW", "NTR", "UND"})
    def test_sitemap_omits_a_development_game(self):
        response = self.client.get("/sitemap.xml")

        self.assertNotIn("<loc>https://www.onlineboardgamers.com/LBR/help/</loc>", response.content.decode())
        self.assertNotIn("<loc>https://www.onlineboardgamers.com/ROW/help/</loc>", response.content.decode())
        self.assertNotIn("/NTR/help/", response.content.decode())
        self.assertNotIn("/UND/help/", response.content.decode())
        self.assertNotContains(self.client.get("/llms.txt"), "/LBR/help/")
        self.assertNotContains(self.client.get("/llms.txt"), "/NTR/help/")
        self.assertNotContains(self.client.get("/llms.txt"), "/UND/help/")

    def test_llms_txt_is_served(self):
        response = self.client.get("/llms.txt")

        self.assertEqual(response.status_code, HTTPStatus.OK)
        self.assertTrue(response["content-type"].startswith("text/plain"))
        self.assertContains(response, "https://www.onlineboardgamers.com/FCM/help/")
        self.assertContains(response, "https://www.onlineboardgamers.com/ROW/help/")

    def test_help_page_canonical_is_its_own_url(self):
        response = self.client.get("/FCM/help/")

        self.assertEqual(response.status_code, HTTPStatus.OK)
        self.assertContains(
            response,
            '<link rel="canonical" href="https://www.onlineboardgamers.com/FCM/help/">',
        )
        self.assertContains(response, "Food Chain Magnate Help | Online Board Gamers")

    def test_utility_pages_are_noindex(self):
        pages = [
            "/login/",
            "/register/",
            "/donate/success/",
            "/password_reset/",
            "/reset/done/",
        ]
        for path in pages:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, HTTPStatus.OK)
                self.assertContains(response, '<meta name="robots" content="noindex, follow">')

    def test_donate_cancel_is_noindex(self):
        response = self.client.get("/donate/cancel/")

        self.assertEqual(response.status_code, HTTPStatus.OK)
        self.assertEqual(response["X-Robots-Tag"], "noindex")
        self.assertNotIn("X-Robots-Tag", self.client.get("/donate/"))

    def test_game_root_pages_are_noindex(self):
        for code in ("FCM", "HLC", "TGZ", "CNS", "AQY", "IND", "KFW", "WEB", "BUS", "RNB", "LBR", "NTR", "URR", "DDL", "ROW", "UND", "PPF", "JCS"):
            with self.subTest(code=code):
                response = self.client.get(f"/{code}/")
                self.assertEqual(response.status_code, HTTPStatus.OK)
                self.assertEqual(response["X-Robots-Tag"], "noindex")

    @override_settings(GAMES_IN_DEV=set())
    def test_public_pages_render_with_own_canonical(self):
        pages = [
            "/",
            "/help/",
            "/helpTournaments/",
            "/helpTournamentsMini/",
            "/FCM/help/",
            "/FCM/rulingsHelp/",
            "/FCM/coffeeHelp/",
            "/FCM/chinaHelp/",
            "/FCM/fanExpansionsHelp/",
            "/HLC/help/",
            "/TGZ/help/",
            "/CNS/help/",
            "/AQY/help/",
            "/IND/help/",
            "/KFW/help/",
            "/WEB/help/",
            "/BUS/help/",
            "/RNB/help/",
            "/RNB/RNBmapHelp/",
            "/URR/help/",
            "/ROW/help/",
            "/UND/help/",
            "/LBR/help/",
            "/NTR/help/",
            "/about/",
            "/contact/",
            "/privacy/",
            "/terms/",
            "/changelog/",
        ]
        for path in pages:
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, HTTPStatus.OK)
                self.assertContains(
                    response,
                    f'<link rel="canonical" href="https://www.onlineboardgamers.com{path}">',
                )
