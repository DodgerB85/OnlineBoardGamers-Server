from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("Lobby", "0003_profile_preferredrowoptions"),
    ]

    operations = [
        migrations.RenameField(
            model_name="game",
            old_name="KFWserverData",
            new_name="serverData",
        ),
        migrations.AlterField(
            model_name="game",
            name="serverData",
            field=models.TextField(blank=True, default=""),
        ),
    ]
