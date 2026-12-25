import io
import json
import re
import uuid
from datetime import timedelta

import requests
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.mail import send_mail
from django.db import transaction
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from django.utils.translation import gettext
from django.views.decorators.http import require_GET
from django_q.tasks import async_task
from PIL import Image, ImageOps, UnidentifiedImageError

from Lobby.models import BugReport, BugReportCounter, BugReportImage, GameWebhook, User
from Lobby.sharedFunctions.db_mutex import db_mutex
from Lobby.sharedFunctions.permissions import is_site_admin, is_super_user
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage, build_bug_report_email

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 16_000_000
MAX_STORED_IMAGE_BYTES = 1024 * 1024
MAX_USER_IMAGES_PER_DAY = 10
MAX_USER_REPORTS_PER_DAY = 20
# Bounds the whole site to about 300 MB of screenshots.
MAX_STORED_IMAGES = 300
RETENTION_DAYS = 30
# GitHub rejects issue bodies over 65,536 characters; the rest is description and links.
MAX_PUBLIC_GAME_DATA = 50_000
PRIVATE_KEYS = {"chat", "chatdata", "notes", "email"}


@login_required
@require_GET
def report_options(request):
    return JsonResponse({"hasDiscord": bool(request.user.profile.discord_id), "labels": {
        "heading": gettext("Report a bug or suggestion"),
        "intro": gettext("Help us improve the game. Your report will be tracked on GitHub and shared on Discord."),
        "kind": gettext("Report type"), "bug": gettext("Bug"), "suggestion": gettext("Suggestion"),
        "publicDescription": gettext("Public Description (Shown on Discord & GitHub)"),
        "hint": gettext("What happened, and what did you expect? For suggestions, describe the change and why it would help."),
        "images": gettext("Screenshots (optional)"),
        "imagesHint": gettext("Add or paste up to 3 PNG, JPEG or WebP images, 5 MB each. They are public and removed after 30 days."),
        "addImages": gettext("Add screenshots"), "remove": gettext("Remove"),
        "imageError": gettext("Choose up to 3 PNG, JPEG or WebP images, 5 MB each."),
        "imagesSkipped": gettext("The screenshot limit was reached, so your report was sent without screenshots."),
        "private": gettext("Private details (optional, these will only be emailed to the admin)"),
        "mention": gettext("Mention me on Discord when this report is posted."),
        "consent": gettext("My description, screenshots and, for games still in testing, the game data I can see may be posted publicly on GitHub and Discord."),
        "send": gettext("Send report"), "sending": gettext("Sending…"), "cancel": gettext("Close"),
        "success": gettext("Report received. Thank you!"), "reference": gettext("Report reference"),
        "error": gettext("The report could not be sent. Your draft has been kept; please try again."),
        "descriptionRequired": gettext("Enter a public description."),
        "consentRequired": gettext("Tick the box confirming your report may be posted on GitHub and Discord."),
    }})


@require_GET
def report_image(request, image_id):
    image = get_object_or_404(BugReportImage, pk=image_id)
    response = HttpResponse(bytes(image.data), content_type="image/webp")
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "public, max-age=86400"
    response["X-Robots-Tag"] = "noindex, nofollow"
    return response


@login_required
@require_GET
def report_snapshot(request, report_id):
    if not (is_site_admin(request.user) or is_super_user(request.user)):
        raise Http404(gettext("Page not found"))
    report = get_object_or_404(BugReport, pk=report_id)
    response = HttpResponse(report.snapshot or "This snapshot has been removed.", content_type="text/plain; charset=utf-8")
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, no-store"
    return response


def clean_image(upload):
    if upload.size > MAX_IMAGE_BYTES:
        raise ValueError(gettext("Each screenshot must be 5 MB or smaller."))
    try:
        with Image.open(upload, formats=("PNG", "JPEG", "WEBP")) as image:
            if image.width * image.height > MAX_IMAGE_PIXELS:
                raise ValueError(gettext("Screenshots must be 16 megapixels or smaller."))
            image.load()
            image = ImageOps.exif_transpose(image).convert("RGB")
            for side, quality in ((2560, 85), (1600, 75), (1280, 60)):
                image.thumbnail((side, side))
                output = io.BytesIO()
                # A fresh image discards EXIF, comments, profiles and original filenames.
                Image.frombytes("RGB", image.size, image.tobytes()).save(output, "WEBP", quality=quality)
                if output.tell() <= MAX_STORED_IMAGE_BYTES:
                    return output.getvalue()
            raise ValueError(gettext("That screenshot is too large. Crop it and try again."))
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError(gettext("Upload a valid PNG, JPEG or WebP screenshot.")) from error


def image_limit_reached(user, count):
    recent = BugReportImage.objects.filter(report__reporter=user, report__created_at__gte=timezone.now() - timedelta(days=1)).count()
    return recent + count > MAX_USER_IMAGES_PER_DAY or BugReportImage.objects.count() + count > MAX_STORED_IMAGES


def without_private_keys(value):
    if isinstance(value, dict):
        return {key: without_private_keys(item) for key, item in value.items() if key.lower() not in PRIVATE_KEYS}
    if isinstance(value, list):
        return [without_private_keys(item) for item in value]
    return value


def build_public_details(game, game_data):
    details = (
        f"Game ID: {game.id}\nStatus: {game.gameStatus}\nTurn: {game.turn}\nPhase: {game.phase}\n"
        f"Players: {game.players.count()}\nOptions: {game.startingOptions}\nReported: {timezone.now():%Y-%m-%d %H:%M} UTC"
    )
    # Released games are played for real: their data can reveal hands to opponents.
    if settings.GAME_STAGES.get(game.gameCode, "RELEASED") == "RELEASED" or not game_data:
        return details
    try:
        game_data = json.dumps(without_private_keys(json.loads(game_data)), ensure_ascii=False, separators=(",", ":"))
    except ValueError:
        pass  # Some games send a packed string instead of JSON.
    if len(game_data) > MAX_PUBLIC_GAME_DATA:
        return details + "\n\nGame data is too large for GitHub; see the admin snapshot."
    # The {1,64} bound keeps this fast on long packed strings.
    game_data = re.sub(r"[\w.+-]{1,64}@[\w-]+(?:\.[\w-]+)+", "[email removed]", game_data).replace("```", "'''")
    return details + f"\n\n<details><summary>Game data (as the reporter saw it)</summary>\n\n```json\n{game_data}\n```\n\n</details>"


def delete_expired_report_data():
    """Drop screenshots and diagnostics past RETENTION_DAYS; the reports themselves stay."""
    cutoff = timezone.now() - timedelta(days=RETENTION_DAYS)
    images, _ = BugReportImage.objects.filter(report__created_at__lt=cutoff).delete()
    reports = BugReport.objects.filter(created_at__lt=cutoff).exclude(snapshot="", public_details="").update(snapshot="", public_details="")
    return images, reports


def create_report(request, game, extra_info):
    data = request.POST
    description = data.get("description", "").strip()
    private_details = data.get("privateDetails", "")
    kind = data.get("kind", "bug")
    if not description or len(description) > 5000 or len(private_details) > 5000:
        return JsonResponse({"error": gettext("Enter a description. Each details field allows up to 5000 characters.")}, status=400)
    if kind not in ("bug", "suggestion") or data.get("publicConsent") != "true":
        return JsonResponse({"error": gettext("Confirm that your report may be posted on GitHub and Discord.")}, status=400)
    try:
        report_id = uuid.UUID(data.get("submissionID", ""))
    except ValueError:
        return JsonResponse({"error": gettext("Invalid report reference. Reload the page and try again.")}, status=400)
    uploads = request.FILES.getlist("screenshots")
    if len(uploads) > 3 or set(request.FILES) - {"screenshots"}:
        return JsonResponse({"error": gettext("You can attach up to three screenshots.")}, status=400)
    recent_reports = BugReport.objects.filter(reporter=request.user, created_at__gte=timezone.now() - timedelta(days=1))
    if recent_reports.exclude(pk=report_id).count() >= MAX_USER_REPORTS_PER_DAY:
        return JsonResponse({"error": gettext("Too many bug reports. Please try again later.")}, status=429)
    try:
        images = [] if image_limit_reached(request.user, len(uploads)) else [clean_image(upload) for upload in uploads]
    except ValueError as error:
        return JsonResponse({"error": str(error)}, status=400)

    BugReportCounter.objects.get_or_create(game_code=game.gameCode)
    with transaction.atomic():
        # The row lock gives simultaneous reports for one game different numbers.
        counter = BugReportCounter.objects.select_for_update().get(game_code=game.gameCode)
        report, created = BugReport.objects.get_or_create(id=report_id, defaults={
            "reporter": request.user, "game_code": game.gameCode, "game_id": game.id,
            "stage": settings.GAME_STAGES.get(game.gameCode, "RELEASED"),
            "kind": kind, "title": f"{game.gameCode} issue {counter.last_number + 1}", "description": description,
            "mention_reporter": data.get("mentionReporter") == "true",
        })
        if report.reporter_id != request.user.id or report.game_id != game.id:
            return JsonResponse({"error": gettext("Invalid report reference.")}, status=400)
        if created:
            counter.last_number += 1
            counter.save()
            BugReportImage.objects.bulk_create([BugReportImage(report=report, data=image) for image in images])
            email_body = build_bug_report_email(
                request.user.username, request.user.email, game.gameCode, game.id,
                data.get("gameData", ""), description, game.rewindData, extra_info,
            )
            email_body += f"\nPRIVATE DETAILS (admins only)\n{private_details}\n"
            report.snapshot = email_body
            report.public_details = build_public_details(game, data.get("gameData", ""))
            report.save(update_fields=["snapshot", "public_details"])
            # The ORM queue commits alongside the report; a queue failure rolls both back.
            async_task("Lobby.bugReports.deliver_report", str(report.id), email_body, ack_failure=False)
    return JsonResponse({
        "bugEntrySuccess": True, "reportReference": str(report.id),
        "imagesSkipped": bool(uploads) and not report.images.exists(),
    })


def image_url(image):
    return "https://www.onlineboardgamers.com" + reverse("bugReportImage", args=[image.id])


def snapshot_url(report):
    return "https://www.onlineboardgamers.com" + reverse("bugReportSnapshot", args=[report.id])


def publish_issue(report):
    if settings.DEBUG:
        return ""
    repo = settings.BUG_REPORT_GITHUB_REPO
    token = settings.BUG_REPORT_GITHUB_TOKEN
    if not repo and not token:
        return ""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not token:
        raise ValueError("Configure both BUG_REPORT_GITHUB_REPO and BUG_REPORT_GITHUB_TOKEN")
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    endpoint = f"https://api.github.com/repos/{repo}/issues"
    marker = f"<!-- obg-report:{report.id} -->"
    # Recover an issue if a previous attempt reached GitHub but its response was lost.
    page = 1
    while True:
        response = requests.get(endpoint, headers=headers, params={
            "state": "all", "since": report.created_at.isoformat(), "per_page": 100, "page": page,
        }, timeout=10)
        response.raise_for_status()
        issues = response.json()
        for issue in issues:
            if marker in (issue.get("body") or ""):
                return issue["html_url"]
        if len(issues) < 100:
            break
        page += 1
    public_text = report.description.replace("@", "@\u200b")
    body = f"{marker}\nGame: {report.game_code}\nStage: {report.stage}\nType: {report.kind}\nReport: {report.id}\n\n{public_text}"
    if report.public_details:
        body += f"\n\n---\n{report.public_details}"
    body += f"\n\nFull snapshot (site admins only): {snapshot_url(report)}\nScreenshots and the snapshot are removed after {RETENTION_DAYS} days."
    for index, image in enumerate(report.images.all(), start=1):
        body += f"\n\n![Screenshot {index}]({image_url(image)})"
    response = requests.post(endpoint, headers=headers, json={
        "title": report.title, "body": body,
        "labels": ["bug" if report.kind == "bug" else "enhancement", f"game:{report.game_code}", f"stage:{report.stage.lower()}", "needs-triage"],
    }, timeout=10)
    response.raise_for_status()
    return response.json()["html_url"]


def deliver_report(report_id, email_body):
    with db_mutex(f"bug-report:{report_id}") as acquired:
        if not acquired:
            raise RuntimeError("Bug report delivery is already running")
        report = BugReport.objects.select_related("reporter__profile").get(pk=report_id)
        failures = []
        if not settings.DEBUG and not report.github_url:
            try:
                report.github_url = publish_issue(report)
                report.save(update_fields=["github_url"])
            except Exception as error:
                failures.append(f"GitHub: {type(error).__name__}")
                print(f"Bug report {report.id}: GitHub delivery failed: {error}")

        issue_line = f"GitHub: {report.github_url or 'not published'}\nReport: {report.id}\n"
        if not report.email_sent:
            try:
                screenshots = "\n".join(image_url(image) for image in report.images.all())
                sent = send_mail(
                    f"{report.title} ({report.kind})",
                    issue_line + email_body + f"\nSCREENSHOTS\n{screenshots}\n",
                    settings.DEFAULT_FROM_EMAIL, [User.objects.get(username="admin").email],
                )
                if not sent:
                    raise RuntimeError("Email backend did not accept the report")
                report.email_sent = True
                report.save(update_fields=["email_sent"])
            except Exception as error:
                failures.append(f"Email: {type(error).__name__}")
                print(f"Bug report {report.id}: email delivery failed: {error}")

        if not settings.DEBUG and not report.discord_sent:
            discord_id = report.reporter.profile.discord_id if report.reporter and report.mention_reporter else None
            if not (discord_id and discord_id.isascii() and discord_id.isdigit()):
                discord_id = None
            author = f"<@{discord_id}>" if discord_id else "a player"
            message = (
                f"BUG REPORT · {report.game_code} · {report.stage} · {report.kind}\n"
                f"{report.title}\nReported by {author}\n"
                f"Game: https://www.onlineboardgamers.com/{report.game_code}/{report.game_id}/show/\n"
                f"{report.description[:900]}\n{issue_line}"
            )
            for image in report.images.all():
                message += image_url(image) + "\n"
            webhook = GameWebhook.objects.filter(gameCode=report.game_code).first()
            kwargs = {"mention_user_id": discord_id}
            sent = webhook and SN_sendAdminErrorMessage(message, webhook_url=webhook.url, **kwargs)
            if not sent:
                sent = SN_sendAdminErrorMessage(message, webhook_key="WEBHOOK_BUG_REPORTS", **kwargs)
            if sent:
                report.discord_sent = True
                report.save(update_fields=["discord_sent"])
            else:
                failures.append("Discord: delivery failed")
        if failures:
            raise RuntimeError(f"Bug report {report.id}: " + "; ".join(failures))
