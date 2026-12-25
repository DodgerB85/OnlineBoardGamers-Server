from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("Lobby", "0003_profile_preferredrowoptions"),
        ("LBR", "0001_initial"),
    ]

    operations = [
        migrations.CreateModel(
            name="LBRMiniTournament",
            fields=[],
            options={
                "verbose_name": "LBR Mini Tournament",
                "verbose_name_plural": "LBR Mini Tournaments",
                "proxy": True,
                "indexes": [],
                "constraints": [],
            },
            bases=("Lobby.tournament",),
        ),
    ]
