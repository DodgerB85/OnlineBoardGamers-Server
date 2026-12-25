from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("Lobby", "0011_profile_preferredlbroptions"),
    ]

    operations = [
        migrations.AddField(
            model_name="gameplayer",
            name="teamNumber",
            field=models.SmallIntegerField(blank=True, default=None, null=True),
        ),
    ]
