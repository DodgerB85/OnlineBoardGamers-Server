from Lobby.models import Profile
from Lobby.sharedFunctions.constants import SUPER_USERNAMES


def _profile_flag(user, field):
    if not getattr(user, "is_authenticated", False):
        return False
    try:
        return bool(getattr(user.profile, field))
    except (Profile.DoesNotExist, AttributeError):
        return False


def is_site_admin(user):
    return _profile_flag(user, "is_site_admin")


def is_game_admin(user):
    return _profile_flag(user, "is_game_admin")


def is_super_user(user):
    return bool(getattr(user, "is_authenticated", False) and user.get_username() in SUPER_USERNAMES)


def can_act_in_game(user, game):
    """True when the user may change this game: a player, a game admin or a super user."""
    return is_game_admin(user) or is_super_user(user) or game.players.filter(player=user).exists()


def resolve_kickout_voter(request, presenter, json_data):
    """Return (voter, voter_gp) for a kickout: a super user or admin acts as the seat they view."""
    if is_super_user(request.user) or is_game_admin(request.user):
        seat = json_data.get("seat")
        if isinstance(seat, int) and not isinstance(seat, bool):
            gp = presenter.resolveGamePlayer(seat=seat)
            if gp and not gp.is_missing and not gp.is_kicked:
                return gp, gp
        name = json_data.get("BKSN")
        if isinstance(name, str) and name:
            gp = presenter.resolveGamePlayer(username=name)
            if gp and not gp.is_missing and not gp.is_kicked:
                return gp, gp
        if is_super_user(request.user):
            return request.user, None
    gp = presenter.getGamePlayer(request.user)
    return (gp if gp is not None else request.user), gp


def validated_actor_name(request, submitted_name=None, game=None):
    """A player may only charge their own flexi-time; admins and super users may act for a seat.

    Missing and kicked seats are also allowed: any player may finish their
    turns after a kickout, and bot play continues in those seats.
    """
    submitted_name = (submitted_name or "").strip()
    if submitted_name and (is_game_admin(request.user) or is_super_user(request.user)):
        return submitted_name
    if submitted_name and game is not None and submitted_name != request.user.username:
        target_gp = game.players.filter(player__username=submitted_name).first()
        if target_gp and (target_gp.is_missing or target_gp.is_kicked):
            return submitted_name
    return request.user.username


def latest_update_ok(request, submitted, current, game_data=""):
    """Allow normal optimistic saves, and the magic value only on first save or for admins."""
    if str(submitted) == str(current):
        return True
    if is_game_admin(request.user) and str(submitted) == "9999999999999":
        return True
    return str(submitted) == "9999999999999" and not game_data
