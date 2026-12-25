from django.db import migrations

OLD_KFW_DEFAULT = "[[40, 40, 40, 0], [16, 16, 16]]"


def clear_legacy_default(apps, schema_editor):
    Game = apps.get_model("Lobby", "Game")
    Game.objects.exclude(gameCode="KFW").filter(serverData=OLD_KFW_DEFAULT).update(serverData="")


class Migration(migrations.Migration):
    dependencies = [
        ("Lobby", "0005_gameplayer_hidden_data"),
    ]

    operations = [
        migrations.RunPython(clear_legacy_default, migrations.RunPython.noop),
    ]
