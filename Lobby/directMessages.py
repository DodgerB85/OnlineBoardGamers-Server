from datetime import timedelta

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.mail import send_mail
from django.db.models import Case, Count, Max, Q, When
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.utils.translation import gettext

from Lobby.forms import DirectMessageForm
from Lobby.models import DirectMessage, Profile, User
from Lobby.sharedFunctions.rateLimit import is_rate_limited, rate_limit
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage

RETENTION_DAYS = 90
MAX_SHOWN_MESSAGES = 500
ABUSE_REPORT_MESSAGES = 20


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


def unread_message_count(request):
    """Count unread messages once per request for the top bar and lobby."""
    user = request.user
    if not user.is_authenticated:
        return 0
    if not hasattr(request, "_unread_messages_count"):
        request._unread_messages_count = DirectMessage.objects.filter(recipient=user, is_read=False).count()
    return request._unread_messages_count


def unread_messages_context(request):
    return {"unreadMessages": unread_message_count(request)}


@login_required
@rate_limit("directMessage", 100, 3600, redirect_to="inbox")
def conversation(request, username):
    """Show the messages exchanged with one player; POST sends, blocks or reports."""
    player = request.user
    partner = get_object_or_404(User, username=username)
    if partner == player:
        messages.error(request, gettext("You cannot message yourself."))
        return redirect("inbox")
    if request.method == "POST":
        if request.POST.get("action") == "block":
            player.profile.blacklistedPlayers.add(partner)
            return redirect("conversation", partner.username)
        if request.POST.get("action") == "report":
            return report_abuse(request, partner)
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


def report_abuse(request, partner):
    """Email the admin and post to the website error webhook with the recent conversation."""
    player = request.user
    if is_rate_limited(f"dmReport:{player.id}", 5, 3600):
        messages.error(request, gettext("Too many requests. Please try again later."))
        return redirect("conversation", partner.username)
    recent = (
        DirectMessage.objects.filter(Q(sender=player, recipient=partner) | Q(sender=partner, recipient=player))
        .select_related("sender")
        .order_by("-sent_at")[:ABUSE_REPORT_MESSAGES]
    )
    transcript = "\n".join(
        f"[{entry.sent_at:%Y-%m-%d %H:%M} UTC] {entry.sender.username}: {entry.body}" for entry in recent
    ) or "No messages."
    report = (
        "DIRECT MESSAGE ABUSE REPORT\n"
        f"Reported player: {partner.username}\n"
        f"Reported by: {player.username} ({player.email})\n"
        f"Reported at: {timezone.now():%Y-%m-%d %H:%M} UTC\n"
        f"Most recent messages first:\n{transcript}\n"
    )
    try:
        sent = send_mail(
            f"Direct message abuse report: {partner.username}",
            report,
            settings.DEFAULT_FROM_EMAIL,
            [User.objects.get(username="admin").email],
        )
        if not sent:
            raise RuntimeError("Email backend did not accept the abuse report")
    except Exception as error:
        print(f"Abuse report email failed: {error}")
    SN_sendAdminErrorMessage(report[:1900], webhook_key="WEBHOOK_ALL_ADMIN_REPORTS")
    messages.success(request, gettext("Thank you. The admins have been notified."))
    return redirect("conversation", partner.username)


def delete_expired_messages():
    """Delete messages past RETENTION_DAYS; the site sweeper runs this daily."""
    cutoff = timezone.now() - timedelta(days=RETENTION_DAYS)
    deleted, _ = DirectMessage.objects.filter(sent_at__lt=cutoff).delete()
    return deleted
