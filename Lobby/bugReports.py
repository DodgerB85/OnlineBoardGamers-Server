import io
import re
import uuid

import requests
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.core.mail import send_mail
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils.translation import gettext
from django.views.decorators.http import require_GET
from django_q.tasks import async_task
from PIL import Image, ImageOps, UnidentifiedImageError

from Lobby.models import BugReport, BugReportImage, GameWebhook, User
from Lobby.sharedFunctions.db_mutex import db_mutex
from Lobby.sharedFunctions.sharedNotifications import SN_sendAdminErrorMessage, build_bug_report_email

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGE_PIXELS = 16_000_000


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
        "imagesHint": gettext("You can upload a screenshot to Discord."),
        "private": gettext("Private details (optional, these will only be emailed to the admin)"),
        "mention": gettext("Mention me on Discord when this report is posted."),
        "consent": gettext("My description may be posted on GitHub and Discord for info/bug fixing."),
        "send": gettext("Send report"), "sending": gettext("Sending…"), "cancel": gettext("Close"),
        "success": gettext("Report received. Thank you!"), "reference": gettext("Report reference"),
        "error": gettext("The report could not be sent. Your draft has been kept; please try again."),
        "descriptionRequired": gettext("Enter a public description."),
        "consentRequired": gettext("Tick the box confirming your description may be posted on GitHub and Discord."),
    }})


@require_GET
def report_image(request, image_id):
    image = get_object_or_404(BugReportImage, pk=image_id)
    response = HttpResponse(bytes(image.data), content_type="image/webp")
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "public, max-age=86400"
    response["X-Robots-Tag"] = "noindex, nofollow"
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
            image.thumbnail((2560, 2560))
            output = io.BytesIO()
            # A fresh image discards EXIF, comments, profiles and original filenames.
            Image.frombytes("RGB", image.size, image.tobytes()).save(output, "WEBP", quality=85)
            return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError(gettext("Upload a valid PNG, JPEG or WebP screenshot.")) from error


def create_report(request, game, extra_info):
    data = request.POST
    title = data.get("title", "").strip()
    description = data.get("description", "").strip()
    private_details = data.get("privateDetails", "")
    kind = data.get("kind", "bug")
    if not description or len(description) > 5000 or len(private_details) > 5000:
        return JsonResponse({"error": gettext("Enter a description. Each details field allows up to 5000 characters.")}, status=400)
    if title and (len(title) > 150 or "\n" in title or "\r" in title):
        return JsonResponse({"error": gettext("Enter a title of up to 150 characters.")}, status=400)
    if not title:
        title = " ".join(description.split())[:150]
    if kind not in ("bug", "suggestion") or data.get("publicConsent") != "true":
        return JsonResponse({"error": gettext("Confirm that your description may be posted on GitHub and Discord.")}, status=400)
    try:
        report_id = uuid.UUID(data.get("submissionID", ""))
    except ValueError:
        return JsonResponse({"error": gettext("Invalid report reference. Reload the page and try again.")}, status=400)
    uploads = request.FILES.getlist("screenshots")
    if len(uploads) > 3 or set(request.FILES) - {"screenshots"}:
        return JsonResponse({"error": gettext("You can attach up to three screenshots.")}, status=400)
    try:
        images = [clean_image(upload) for upload in uploads]
    except ValueError as error:
        return JsonResponse({"error": str(error)}, status=400)

    with transaction.atomic():
        report, created = BugReport.objects.get_or_create(id=report_id, defaults={
            "reporter": request.user, "game_code": game.gameCode, "game_id": game.id,
            "stage": settings.GAME_STAGES.get(game.gameCode, "RELEASED"),
            "kind": kind, "title": title, "description": description,
            "mention_reporter": data.get("mentionReporter") == "true",
        })
        if report.reporter_id != request.user.id or report.game_id != game.id:
            return JsonResponse({"error": gettext("Invalid report reference.")}, status=400)
        if created:
            BugReportImage.objects.bulk_create([BugReportImage(report=report, data=image) for image in images])
            email_body = build_bug_report_email(
                request.user.username, request.user.email, game.gameCode, game.id,
                data.get("gameData", ""), description, game.rewindData, extra_info,
            )
            email_body += f"\nPRIVATE DETAILS (email only)\n{private_details}\n"
            # The ORM queue commits alongside the report; a queue failure rolls both back.
            async_task("Lobby.bugReports.deliver_report", str(report.id), email_body, ack_failure=False)
    return JsonResponse({"bugEntrySuccess": True, "reportReference": str(report.id)})


def image_url(image):
    return "https://www.onlineboardgamers.com" + reverse("bugReportImage", args=[image.id])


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
    for index, image in enumerate(report.images.all(), start=1):
        body += f"\n\n![Screenshot {index}]({image_url(image)})"
    response = requests.post(endpoint, headers=headers, json={
        "title": f"[{report.game_code}] {report.title}".replace("@", "@\u200b"), "body": body,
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
                    f"{report.game_code} {report.kind}: {report.title}",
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
            message = f"BUG REPORT · {report.game_code} · {report.stage} · {report.kind}\n{report.title}\nReported by {author}\n{report.description[:900]}\n{issue_line}"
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
