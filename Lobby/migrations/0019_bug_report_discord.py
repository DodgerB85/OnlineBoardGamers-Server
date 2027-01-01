from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('Lobby', '0018_directmessage'),
    ]

    operations = [
        migrations.RemoveField(
            model_name='bugreport',
            name='mention_reporter',
        ),
        migrations.AddField(
            model_name='bugreport',
            name='game_discord_sent',
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name='bugreport',
            name='post_to_game_discord',
            field=models.BooleanField(default=False),
        ),
    ]
