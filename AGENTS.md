# AGENTS.md

## Hosting terminology — local only
Never name the hosting provider or the deployment platform in tracked files, docs, comments, commit messages, branches, issues, PRs, PDFs or screenshots. Use neutral wording: "the live server", "the host platform", "the deployment platform", "the reverse proxy". Never commit the server IP. The full rule is in `private/AGENTS_HOSTING.md` (gitignored).

## Git — commit only on explicit instruction
Do not run `git commit`, `git commit --amend`, `git rebase`, `git reset`, `git cherry-pick`, or any other command that creates or rewrites a commit unless the user explicitly instructs it. When instructed, stage only the files named or clearly implied by the instruction (`git add <paths>`), never `git add -A`, `git add .` or `git add -u` unless the user explicitly asks for everything, and leave unrelated changes in the working tree. Without an explicit instruction, leave every change uncommitted for the user to review.

## Taste — the Zen of Python (PEP 20)
Beautiful is better than ugly. Explicit is better than implicit.
Simple is better than complex. Complex is better than complicated.
Flat is better than nested. Sparse is better than dense. Readability counts.
Special cases aren't special enough to break the rules. Practicality beats purity.
Errors should never pass silently. Unless explicitly silenced.
In the face of ambiguity, refuse the temptation to guess.
There should be one—and preferably only one—obvious way to do it.
Now is better than never. Although never is often better than right now.
If the implementation is hard to explain, it's a bad idea.
If the implementation is easy to explain, it may be a good idea.

## Process — lazy senior dev
Best code is the code never written: solve the whole problem with the least new code.

Before writing: read the task and the code it touches. List everywhere the change must reach (callers, tests, templates, built frontend, docs) and what it could break (saved games, rewind stacks, notifications, other game apps). That is scope; extra features are not.

Smallest complete change — first option that fully works:
1. Does it need to exist? Skip unrequested features/options/flexibility; name them in one line.
2. Already in this codebase (see shared code below, or a sibling game's view)? Use it the way surrounding code does.
3. Standard library or platform feature? Use it, unless the project has its own.
4. An installed dependency? Use it. Never add one for a few lines.
5. One line a reader gets at a glance? One line.
6. Otherwise: the minimum code that works.

Lazy about the solution, never about the change: finish every part the task needs, including the callers, tests and fixtures your change breaks.
No abstraction, wrapper, type conversion, option, config or "for later" code nobody asked for. Deletion beats addition.
Keep the structure and style the file already has. This repo is mixed-era and mixed-style by design: no mass reformatting, no renaming sweeps, no converting tabs to spaces.
Shortest working diff wins, once you know everything it must touch. A one-liner that needs decoding is not short.
Comment only the why the code cannot show, in one line.
Bug fix: grep every caller of the function you touch, then fix the root cause once in the shared code.
Code you move or merge keeps its error handling and validation.
Equal-size options: take the one that is correct on edge cases.
Non-trivial new logic (a branch, a loop, a parser, or a whole new endpoint) leaves one small test. Trivial changes need none.
A shortcut with a known limit gets: `shortcut: <the limit>, <when to upgrade>`.

## House rules — this project is deliberately "dumb server"
The client owns the rules: move generation, legality, replay, most gameplay flow. The server owns persistence, turn coordination, kickouts, notifications and the page shell. Never move game logic to the server because it looks cleaner. Fix a rule on the client.

Migrating the backend toward JS is a separate project. Do not advance it as a side quest.

A bug confined to one game gets fixed in that game. Do not generalize across game apps: the similarity is historical, the differences are load-bearing.

Shared code: `Lobby/presenters.py` (per-game game behavior), `Lobby/gameViewHelpers.py` (show-page setup, notes, votes, zoom, bug reports, `process_game_with_mutex`), `Lobby/sharedFunctions/` (notifications, refs, `db_mutex`, kickout maths, matchmaking). Extend there when the behavior is already shared.

Never cut:
- the user's request itself; validation at trust boundaries; security; error handling that prevents data loss.
- stale-write rejection: mutating endpoints compare the request `latestUpdate` against the DB value and reject the mismatch. Do not remove or reorder that check.
- the mutex: game-mutating views go through `process_game_with_mutex(request, handler, mutex_prefix=...)`. Do not bypass or unwrap it.
- save-before-notify ordering on turn endpoints, kickout/flexi-time bookkeeping, rewind handling, and presenter `endGame` cleanup (`clearGeneralDataOnGameEndWithoutSave`).
- legacy data shapes. They differ per game on purpose and old games are still loaded:
  - `zoomLevels` is JSON in most games, a fixed-width string in older FCM code
  - `chatData` may be gzip+base64 or `lzstring`
  - `rewindData` has newer JSON-array handling plus legacy compatibility shims
  - old URLs resolve through `original_id`; those redirects must keep working for games that have no `original_id`
  Never assume one game's storage format applies to another. Never migrate a field's format during a small task.
- `gettext` on user-facing strings.
- the closest existing test when you touch a covered flow.

## Security — accepted decisions
`docs/SECURITY.md` is the operational security reference. These are deliberate owner decisions, not bugs; do not "fix" them without asking:
- chat is open to any authenticated user, including spectators, with entry/length caps only;
- private games are unlisted, not invite-only: anyone with the link may join while the game is not `ACTIVE`/`FINISHED`;
- registration/login deliberately reveal an already-registered email and an inactive account; password reset stays generic;
- existing weak passwords are not force-reset; the policy applies on the next change/reset;
- QuickSetup and docker-compose defaults are development-only, never production;
- game rules are client-side by design (see the "dumb server" rule above); the server enforces persistence, permission, mutex, stale-write and payload checks.
Production HTTPS uses Cloudflare only: Full (Strict) + Always Use HTTPS. The origin terminates TLS in its reverse proxy and forwards `X-Forwarded-Proto: https`; Django keeps `SECURE_SSL_REDIRECT` on behind that trusted proxy. Do not add a second public redirect layer.

## Build and test traps
Prefer WebP for new raster assets: lossy `quality=85` is ~25–35% smaller than JPEG and every browser we target reads it. Keep JPEG only for `GAME_BOX_IMAGES` in `Lobby/views.py` (it feeds `og:image`/`twitter:image` on join links, where some social crawlers still fail on WebP). Many games build asset paths as `name + ".jpg"`, so a new WebP asset needs its builder changed in the same commit. Leave `NTR/static/NTR/images/map.jpg` byte-identical: `NTR/tools/detect_printed_marks.py` derives `NTRprinted.json` from it and even a high-quality re-encode loses printed marks (175 → 164 at q85).
Frontend source is `<GAME>/vue<GAME>/src`. `<GAME>/static/<GAME>/<GAME>vuedist` is build output: never edit it by hand, and never include dist/build output in a commit.
Build it with `node tools/build_vue.mjs` (`--ci` for a clean install); it also
deletes the stray `images/` dir the Vite configs leave (RNB also `help/`).
`Dockerfile.prod` runs the same script, so the image always builds the dist
from source. The `*vuedist` output is gitignored; never commit it.

Rust-backed games: follow `docs/rust-backend.md` "Engine location, builds and releases"; never copy engine builds by hand.

The `<game>.bat` scripts hardcode the maintainer's
Windows paths and don't run here.
Backend tests: root `/tests/test_*.py`, plain `unittest`, `manage.py test tests.test_x`. No pytest, no per-app `tests.py`. Frontend tests: `npm test` in the game's `vue<GAME>` folder; `docs/UNIT_TESTS.md` lists the games that have them and what each covers. Some suites are Vitest in `src/**/*.test.js`, some use Node's test runner; RNB runs both.

Run only the specific tests covering the work just done (one `node --test tests/<file>.test.js`, the matching Vitest file, or `manage.py test tests.test_x`). Do not run the full suite as a routine step. If the change is broad enough that the general suite should run, ask the user first.
If you change behavior described in `/docs/`, update that doc.

End each reply with one or two lines: what you skipped or did not check, and any risk the user must know.
