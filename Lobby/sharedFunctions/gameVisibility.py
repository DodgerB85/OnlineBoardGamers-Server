from django.conf import settings


def hidden_game_codes(user):
    missing_optional = frozenset(
        code for code in getattr(settings, "OPTIONAL_GAME_APPS", ()) if code not in settings.INSTALLED_APPS
    )
    if settings.DEBUG:
        return missing_optional
    if user.is_authenticated and user.get_username() in settings.SHOW_IN_DEV_GAME_TO:
        return missing_optional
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
