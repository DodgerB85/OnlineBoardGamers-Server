from datetime import timedelta

from django.contrib.auth.decorators import login_required
from django.db.models import Case, Count, Max, Q, When
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone

from Lobby.forms import DirectMessageForm
from Lobby.models import DirectMessage, Profile, User
from Lobby.sharedFunctions.rateLimit import rate_limit

RETENTION_DAYS = 90
MAX_SHOWN_MESSAGES = 500


@login_required
def inbox(request):
    """List the player's conversations, most recent first."""
    player = request.user
    # The other player of each message, whichever of the two sent it.
    partner = Case(When(sender=player, then="recipient__username"), default="sender__username")
    conversations = (
        DirectMessage.objects.filter(Q(sender=player) | Q(recipient=player))
        .values(partner=partner)
        .annotate(last_sent=Max("sent_at"), unread=Count("id", filter=Q(recipient=player, is_read=False)))
        .order_by("-last_sent")
    )
    return render(request, "Lobby/inbox.html", {"conversations": conversations, "retention_days": RETENTION_DAYS})


@login_required
@rate_limit("directMessage", 100, 3600, redirect_to="inbox")
def conversation(request, username):
    """Show the messages exchanged with one player; POST sends them another."""
    player = request.user
    partner = get_object_or_404(User, username=username)
    is_blocked = Profile.objects.filter(
        Q(user=player, blacklistedPlayers=partner) | Q(user=partner, blacklistedPlayers=player)
    ).exists()
    form = DirectMessageForm(request.POST or None, instance=DirectMessage(sender=player, recipient=partner))
    if form.is_valid() and not is_blocked:
        form.save()
        return redirect("conversation", partner.username)

    DirectMessage.objects.filter(sender=partner, recipient=player, is_read=False).update(is_read=True)
    # shortcut: older messages are not shown, add paging if conversations outgrow MAX_SHOWN_MESSAGES
    thread = (
        DirectMessage.objects.filter(Q(sender=player, recipient=partner) | Q(sender=partner, recipient=player))
        .select_related("sender")
        .order_by("-sent_at")[:MAX_SHOWN_MESSAGES]
    )
    return render(request, "Lobby/conversation.html", {"partner": partner, "form": form, "thread": thread, "is_blocked": is_blocked})


def delete_expired_messages():
    """Delete messages past RETENTION_DAYS; the site sweeper runs this daily."""
    cutoff = timezone.now() - timedelta(days=RETENTION_DAYS)
    deleted, _ = DirectMessage.objects.filter(sent_at__lt=cutoff).delete()
    return deleted
