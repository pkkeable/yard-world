# How it was built and checked

Yard world started inside a private project that models one real backyard. This repository is a scrubbed copy: the
same engine and editor, a made-up sample yard, and a history that starts with one clean commit. This page records
how that copy was reviewed and audited before it went public, and how it is tested now.

## Reviews

Before it went public, the code had separate blind reviews by two AI models, Google's Gemini and OpenAI's
ChatGPT. "Blind" here means each reviewer got the repository and the same brief, with no notes from the author and
no sight of the other's findings. Between them they raised 27 findings and 8 minor comments. Every bug that
reproduced was fixed with a test that failed before the fix; the findings that did not reproduce are listed below
the table.

| Area | Findings | Examples |
|---|---|---|
| Saving | 5 | Autosave could overwrite another program's edit and still say "saved". Now every save is one PUT with `If-Match` on a SHA-256 ETag, and a 412 loads the outside change. Two "Save as" at once both succeeded; now the second request gets 409. |
| Graphics memory | 7 | Instanced meshes never disposed; one multisampled render target per baked plant picture (about 22 for the sample yard) kept alive after baking. |
| Editing | 4 | Locked items could be deleted or dragged. |
| Drawing | 3 | A door drawn as a floating window pane; things standing on decks sank to the ground. |
| Setup, licenses, docs | 4 | Only Node 26 was accepted. Now 22.12 and up is accepted with a warning: 26 is tested, 22.12 and up is expected to work but untested. The build had no license texts for the bundled packages. |
| Tests | 1 | The automatic quality step-down had no test. The five new tests found a bug in it. |
| Other | 3 | Grass rebuilt on every pointer move; latitudes replaced by generic values; a stray reviewer ref in `.git`. |

Some findings were closed with evidence instead of a fix: part of one rendering bug did not reproduce, a package
reported as bundled is not in the bundle, and a temp-file collision could not be produced (writes are
synchronous), so the test shows a stray temp file being consumed instead.

Still before going public, a third, targeted review by Gemini read only the fixes and raised seven more. The most
useful: an autosave already waiting could still write over a file that had just become broken or been edited
elsewhere; a failed Save lifted the "do not save over this file" block before any write had succeeded; and one new
test passed with its fix removed. That test was rewritten and checked to fail without the fix. The six code
findings were each reproduced with a failing test first; the seventh was a README line that named an exact OS
release.

## Privacy audit

A script kept outside the repository audited the copy before it went public, and runs again before every push: 16
pass/fail checks, plus keyword sweeps of every tracked text file for names, machine and user names, local paths,
map links, address patterns, coordinate pairs and e-mail addresses. The checks cover metadata in all 75 images and
the 46 inside the 3D models, the identity, time zone and trailers of every commit, a SHA-256 comparison of 108
private images against every blob in the history, every past version of every file, and leftovers anywhere under
`.git`.

Before the first commit, the scrub replaced every number and phrase that came from the real yard. The audit then
caught two things the current files no longer showed:

- An npm deprecation notice in `package-lock.json` carried a third party's e-mail address in the first commits.
  The dependency was removed and those commits rewritten.
- A precise coordinate, used as a test value, had been replaced in the files but survived in two earlier commits.
  The history was rewritten to one clean root commit and the old objects pruned; a check confirms the value is
  in no object, no reflog and no other file under `.git`.

## Tests

In the latest test run, `npm test` validated the layouts, then ran Playwright in WebKit and Chromium on the Mac's
GPU against a throwaway copy of the layouts: 164 tests, 152 passed and 12 skipped by design, in about 14 minutes.
They cover walking and collisions, dragging on the plan, the saving rules, reload, the quality step-down,
the built site, the hosted demo, phones and tablets in device emulation, and frame cost. The WebKit run found one
real bug before any review: an edit made in the last 0.7 s before leaving the page was lost.

`npm run test:clean-clone` clones the repository into a temporary folder, installs from the lock file and runs the
suite twice. It passed both times on the published root commit; it has not been re-run on later commits. The
GitHub workflow builds and publishes the demo; the tests run on a Mac, not in CI.

**By hand.** Before going public, the full version was started by double-clicking `start.command` in Finder and
run in real Safari and Chrome on the same Mac: walk, move a piece, save, reload.

## Not tested

- Real phones and tablets. Touch runs in device emulation: finger gestures in Chromium, taps only in WebKit.
- Any machine but one Apple M5 Mac, any system but macOS, any Node but 26.
- The file-picker dialogs behind Chrome's "Open file…".
- Mouse look with pointer lock, and trackpad gestures.
- The quality step-down under real load (its tests feed it frame times).
- The asset-download scripts, kept as the record of where each asset came from.
