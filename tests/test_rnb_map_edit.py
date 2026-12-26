"""RNB map creators can update only the name and description of their verified maps."""

import json

from django.test import TestCase
from django.urls import reverse

from Lobby.models import User
from RNB.models import RNBmap


class RNBMapDetailsTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="mapper", password="pw")
        self.other = User.objects.create_user(username="other", password="pw")
        self.map = RNBmap.objects.create(
            name="Old name",
            description="Old description",
            playerCount=2,
            hexData=[[0, 0, 0, 1], {"UK": 7}],
            uniqueID=7,
            isVerified=True,
            creator=self.owner,
        )
        self.url = reverse("RNB:updateRNBmapDetails")
        self.client.force_login(self.owner)

    def _post(self, **overrides):
        payload = {"mapId": self.map.id, "mapName": "New name", "mapDescription": "New description"}
        payload.update(overrides)
        return self.client.post(self.url, data=json.dumps(payload), content_type="application/json")

    def test_creator_updates_only_name_and_description(self):
        response = self._post(mapData=[], hexData=[], playerCount=6, isVerified=False)

        self.assertEqual(response.status_code, 200)
        self.map.refresh_from_db()
        self.assertEqual(self.map.name, "New name")
        self.assertEqual(self.map.description, "New description")
        self.assertEqual(self.map.hexData, [[0, 0, 0, 1], {"UK": 7}])
        self.assertEqual(self.map.playerCount, 2)
        self.assertTrue(self.map.isVerified)
        self.assertEqual(self.map.creator, self.owner)

    def test_other_user_cannot_update(self):
        self.client.force_login(self.other)
        response = self._post()

        self.assertEqual(response.status_code, 403)
        self.map.refresh_from_db()
        self.assertEqual(self.map.name, "Old name")
        self.assertEqual(self.map.description, "Old description")

    def test_blank_name_or_description_rejected(self):
        for overrides in ({"mapName": " "}, {"mapDescription": ""}):
            response = self._post(**overrides)
            self.assertEqual(response.status_code, 400)

        self.map.refresh_from_db()
        self.assertEqual(self.map.name, "Old name")
        self.assertEqual(self.map.description, "Old description")

    def test_map_list_exposes_creator_details_permission(self):
        response = self.client.get(reverse("RNB:getRNBmaps"))
        self.assertTrue(response.json()["maps"][0]["canEditDetails"])

        self.client.force_login(self.other)
        response = self.client.get(reverse("RNB:getRNBmaps"))
        self.assertFalse(response.json()["maps"][0]["canEditDetails"])
