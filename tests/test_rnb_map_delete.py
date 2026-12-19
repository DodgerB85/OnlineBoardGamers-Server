import json

from django.test import TestCase
from django.urls import reverse

from Lobby.models import User
from RNB.models import RNBmap


class RNBMapDeleteTests(TestCase):
    def setUp(self):
        self.creator = User.objects.create_user(username="rnb-map-creator", password="pw")
        self.other = User.objects.create_user(username="rnb-map-other", password="pw")
        self.admin = User.objects.create_user(username="rnb-map-admin", password="pw")
        self.admin.profile.is_site_admin = True
        self.admin.profile.save(update_fields=["is_site_admin"])
        self.own_map = RNBmap.objects.create(
            name="Own draft", description="draft", playerCount=2, hexData=[{"UK": 1}], uniqueID=1, isVerified=False, creator=self.creator
        )
        self.verified_map = RNBmap.objects.create(
            name="Official", description="official", playerCount=2, hexData=[{"UK": 2}], uniqueID=2, isVerified=True, creator=self.creator
        )

    def delete(self, user, map_id):
        self.client.force_login(user)
        return self.client.post(
            reverse("RNB:deleteRNBmap"),
            data=json.dumps({"mapId": map_id}),
            content_type="application/json",
        )

    def test_creator_can_delete_own_unverified_map(self):
        response = self.delete(self.creator, self.own_map.id)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(RNBmap.objects.filter(id=self.own_map.id).exists())

    def test_non_creator_cannot_delete(self):
        response = self.delete(self.other, self.own_map.id)
        self.assertEqual(response.status_code, 403, response.content)
        self.assertTrue(RNBmap.objects.filter(id=self.own_map.id).exists())

    def test_creator_cannot_delete_verified_map(self):
        response = self.delete(self.creator, self.verified_map.id)
        self.assertEqual(response.status_code, 403, response.content)
        self.assertTrue(RNBmap.objects.filter(id=self.verified_map.id).exists())

    def test_admin_can_delete_verified_map(self):
        response = self.delete(self.admin, self.verified_map.id)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(RNBmap.objects.filter(id=self.verified_map.id).exists())

    def test_get_maps_reports_can_delete(self):
        def flags_for(user):
            self.client.force_login(user)
            response = self.client.get(reverse("RNB:getRNBmaps"))
            self.assertEqual(response.status_code, 200, response.content)
            return {m["id"]: m["canDelete"] for m in response.json()["maps"]}

        self.assertEqual(flags_for(self.creator), {self.own_map.id: True, self.verified_map.id: False})
        self.assertEqual(flags_for(self.other), {self.own_map.id: False, self.verified_map.id: False})
        self.assertEqual(flags_for(self.admin), {self.own_map.id: True, self.verified_map.id: True})
