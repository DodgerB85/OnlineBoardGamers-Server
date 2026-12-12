from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("Lobby", "0010_profile_preferredppfoptions"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="preferredLBRoptions",
            field=models.CharField(blank=True, max_length=30),
        ),
    ]
