"""One-time: turn on the BG Stats export preference for existing profiles.

Run after deploying the opt-out default:

    python manage.py enable_bg_stats
"""

from django.core.management.base import BaseCommand

from Lobby.models import Profile


class Command(BaseCommand):
    help = "Enable BG Stats export for every profile that still has it off"

    def handle(self, *args, **options):
        updated = Profile.objects.filter(bgStatsEnabled=False).update(bgStatsEnabled=True)
        self.stdout.write(f"Enabled BG Stats for {updated} profile(s).")
