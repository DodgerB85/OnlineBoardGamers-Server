from django.db import migrations, models


def move_hidden_to_field(apps, schema_editor):
    GamePlayer = apps.get_model("Lobby", "GamePlayer")
    updates = []
    for gp in GamePlayer.objects.exclude(moveDataJSON=None).iterator():
        state = gp.moveDataJSON
        if not isinstance(state, dict) or "hidden" not in state:
            continue
        gp.hiddenData = state["hidden"]
        state = dict(state)
        state.pop("hidden", None)
        gp.moveDataJSON = state or None
        updates.append(gp)
    if updates:
        GamePlayer.objects.bulk_update(updates, ["hiddenData", "moveDataJSON"])


def move_hidden_back(apps, schema_editor):
    GamePlayer = apps.get_model("Lobby", "GamePlayer")
    updates = []
    for gp in GamePlayer.objects.exclude(hiddenData=None).iterator():
        state = gp.moveDataJSON if isinstance(gp.moveDataJSON, dict) else {}
        state = dict(state)
        state["hidden"] = gp.hiddenData
        gp.moveDataJSON = state
        gp.hiddenData = None
        updates.append(gp)
    if updates:
        GamePlayer.objects.bulk_update(updates, ["hiddenData", "moveDataJSON"])


class Migration(migrations.Migration):
    dependencies = [
        ("Lobby", "0004_rename_kfw_server_data"),
    ]

    operations = [
        migrations.AddField(
            model_name="gameplayer",
            name="hiddenData",
            field=models.JSONField(blank=True, default=None, null=True),
        ),
        migrations.RunPython(move_hidden_to_field, move_hidden_back),
    ]
