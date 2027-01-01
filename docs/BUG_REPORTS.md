# Bug reports and suggestions

The game menu opens a shared panel above the game, which slides down to show
it like the RNB notes panel. It has a report type, one public-description box,
optional private details, and a checkbox labelled "Post to discord to improve
response time", checked by default, to also post the report to a game's
dedicated Discord channel when one exists. Reporters can add or paste up to
three screenshots. Every Vue game uses the shared form; the older HLC page
mirrors it with a native form without screenshots, and TGT uses the shared
endpoint too.

Reports are always posted to GitHub and to the website-bug-reports Discord
channel. Reports are titled `JCS issue 1`, `JCS issue 2` and so on.
`BugReportCounter` holds the last number per game, so a deleted report's number
is not reused.

The GitHub issue holds the description, the screenshots and basic facts: game
ID, status, turn, phase, player count, options and time. For games whose stage
is not `RELEASED` it also holds the game data the reporter's browser had, which
can include hidden information. Chat, notes and email fields are removed, as is
anything that looks like an email address. Data over 50,000 characters is left
out because of GitHub's issue size limit. Released games never publish game
data, because it could reveal hands to opponents.

Full game/player records, emails, notes, rewind data and the private-details
field go only to the admin's email and to the snapshot at
`/bugReports/<report id>/snapshot/`. Only site admins (`is_site_admin`) and
super users (`SUPER_USERNAMES`) can open it. Reporters must keep private
information out of the description and screenshots themselves.

The diagnostic email is rendered when submitted, preserving the position being
reported. Its body travels through the existing private ORM task queue and is
stored as the report's snapshot. Legacy JSON clients use the same report
pipeline with defaults: bug report, no screenshots or private details, and no
dedicated-channel post.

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
with the public report content in mind; reporters do not need GitHub accounts.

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
issue again. Discord always posts to the website-bug-reports channel
(`WEBHOOK_BUG_REPORTS`). When the reporter leaves the Discord checkbox ticked
and the game has a `GameWebhook` row, the report is also posted to that
dedicated channel; both Discord posts record success independently. Reports
never mention or ping the reporter. Discord's channel access and notification
settings still apply.

GitHub failure does not block email or Discord. Those messages include the
game link and report reference and say the issue was not published. If GitHub
succeeds on a later retry, already-sent messages are not resent. Inspect failed tasks in the
Django Q admin after the retry limit; retry their original arguments to retain
the private diagnostic snapshot. If both GitHub variables are empty, submissions
continue by email and Discord. A partially configured integration fails visibly
in the task log while those other destinations still run. When `DEBUG` is on,
nothing is posted to GitHub and no Discord webhook is sent.

The server decodes only PNG, JPEG or WebP images, at most 5 MB and 16 million
pixels each. Images are resized to fit 2560×2560 and re-encoded as WebP,
stripping metadata and filenames, and shrunk further if over 1 MB. The server
validates images independently of the browser. Keep the reverse proxy's total
request limit bounded and large enough for uploaded images plus the diagnostic
payload (for example 20 MB).

Sanitized screenshots have unguessable public URLs so GitHub and Discord can
display them. They are public to anyone with the URL, even before an issue is
created. They are backed up with the database; no media volume is required.
Deleting a report and its image rows removes the site's copies, but cannot
retract copies cached or downloaded elsewhere.

Limits are counted in the database, so they hold across workers and restarts:

- 20 reports and 10 screenshots per user per day
- 300 stored screenshots across the site (about 300 MB)

At a screenshot limit the report is still sent, without images, and the reporter
is told. Site staff can delete a report and its images from the Django admin.

## 30-day cleanup

`delete_expired_report_data()` in `Lobby/bugReports.py` deletes `BugReportImage`
rows and blanks `BugReport.snapshot` and `BugReport.public_details` once the
report's `created_at` is over 30 days old. The report rows stay.
`siteUtils/AutoSiteSweeper.py` calls it first on every run, so that script must
be scheduled daily. A failure is sent to the admin Discord webhook. Images in
older GitHub issues stop loading; game data already in an issue stays there.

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
