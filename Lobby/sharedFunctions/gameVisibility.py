from django.conf import settings


def hidden_game_codes(user):
    if settings.DEBUG:
        return frozenset()
    if user.is_authenticated and user.get_username() in settings.SHOW_IN_DEV_GAME_TO:
        return frozenset()
    return settings.GAMES_IN_DEV


def lobby_hidden_game_codes(user):
    """Beta games are hidden elsewhere, but players must find them in the lobby to join."""
    return frozenset(code for code in hidden_game_codes(user) if settings.GAME_STAGES.get(code) != "BETA")


def game_is_hidden(user, game_code):
    return game_code in hidden_game_codes(user)


def game_visibility_context(request):
    return {
        "hidden_game_codes": hidden_game_codes(request.user),
        "beta_game_codes": [code for code, stage in settings.GAME_STAGES.items() if stage == "BETA"],
    }
