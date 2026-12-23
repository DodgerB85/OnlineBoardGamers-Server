# Bug reports and suggestions

The game menu opens a shared panel above the game, which slides down to show
it like the RNB notes panel. It has a report type, one public-description box,
optional private details, a Discord mention checkbox when the reporter has a
Discord ID in their profile, and the publication-consent checkbox.
Screenshot upload is disabled for now: the panel tells reporters they can
upload a screenshot to Discord. Every Vue game uses the shared form; the older
HLC page mirrors it with a native form, and TGT uses the shared endpoint too.

The reporter must agree that their description may be posted on GitHub and
Discord. The description is sent to GitHub and Discord; a short issue title is
derived from it. Full game/player records, emails, notes, client state, rewind
data and the optional private-details field are sent only to the admin's email
address. Public output deliberately omits the game URL: an unlisted game's link
should not be published automatically. Reporters must remove hidden hands, chat
and other private information from public text themselves. Existing stored
screenshots still attach to delivery where present.

The diagnostic email is rendered when submitted, preserving the position being
reported. Its body travels through the existing private ORM task queue; it is
not stored on the public report record. Existing clients posting the legacy
JSON payload keep the previous email/Discord behavior and do not create GitHub
issues without publication consent.

## GitHub setup

Create a fine-grained personal access token in GitHub's **Settings → Developer
settings → Personal access tokens → Fine-grained tokens**. Choose the repository
owner, allow only the issue repository, and grant **Issues: Read and write**.
Choose an expiry and arrange renewal; an organization may require approval.
No permission to write repository contents is needed.

Set these in the live server's private environment configuration:

```text
BUG_REPORT_GITHUB_REPO=owner/repository
BUG_REPORT_GITHUB_TOKEN=your-fine-grained-token
```

Restart the web process and Django Q worker after changing them. Do not commit
the token. Issues must be enabled in the chosen repository. Choose its visibility
with the publication notice in mind; reporters do not need GitHub accounts.

Create these repository labels before enabling the integration:

- `bug`, `enhancement`, `needs-triage`
- `game:CODE` for each game (for example `game:PPF`)
- `stage:alpha`, `stage:beta`, `stage:released`

The stage is captured at submission. Website reports are authored by the token's
account; the reporter's email and Discord ID are not included in the issue.
User-entered GitHub mentions are neutralized.

## Delivery and uploads

Run the normal database migrations and install `requirements.txt` before
deploying. The existing Django Q worker delivers the reports. Report creation,
any legacy uploaded images and the queued snapshot commit together. The returned
report reference confirms that submission was saved; external delivery is
asynchronous.

Each destination records successful delivery. Failed deliveries retry through
Django Q up to the configured attempt limit, skipping successful destinations.
The issue body contains a report marker, which is checked before creating an
issue again. Discord retains the existing per-game routing and shared fallback.
Only the opted-in reporter's configured Discord ID is allowed to ping;
Discord's channel access and notification settings still apply.

GitHub failure does not block email or Discord. Those messages include the
report reference and say the issue was not published. If GitHub succeeds on a
later retry, already-sent messages are not resent. Inspect failed tasks in the
Django Q admin after the retry limit; retry their original arguments to retain
the private diagnostic snapshot. If both GitHub variables are empty, submissions
continue by email and Discord. A partially configured integration fails visibly
in the task log while those other destinations still run. When `DEBUG` is on,
nothing is posted to GitHub and no Discord webhook is sent.

The current form has no screenshot upload; it points reporters to Discord. The
server still accepts legacy uploads, decoding only PNG, JPEG or WebP images, at
most 5 MB and 16 million pixels each. Images are resized to fit 2560×2560 and
re-encoded as WebP at quality 85, stripping metadata and filenames. The server
validates images independently of the browser. Keep the reverse proxy's total
request limit bounded and large enough for uploaded images plus the diagnostic
payload (for example 20 MB).

Sanitized screenshots have unguessable public URLs so GitHub and Discord can
display them. They are public to anyone with the URL, even before an issue is
created. They are backed up with the database; no media volume is required.
Deleting a report and its image rows removes the site's copies, but cannot
retract copies cached or downloaded elsewhere.

shortcut: screenshots live in the database for low-volume reports; move them to
dedicated object storage when their volume materially affects backups or DB size.

## Focused checks

```sh
python manage.py test tests.test_bug_reports tests.test_bug_report_email tests.test_game_stages tests.test_admin_webhook_guard
node --test PPF/vuePPF/src/utilityPanels.test.js PPF/vuePPF/src/bugReportForm.test.js
cd ROW/vueROW && npx vitest run src/components/TopMenuViews.test.js
```

GitHub and Discord delivery are mocked in tests. No report is sent to a live
service by these checks.
