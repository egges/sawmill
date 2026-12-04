---
name: release
description: How to release a new version of the Sawmill app — check main, write the release notes in CHANGELOG.md, pick the version, tag, and verify the GitHub release. Use when asked to release, publish or ship a new version.
---

# Releasing Sawmill

Pushing a tag `vX.Y.Z` makes the release: `.github/workflows/release.yml`
builds, signs and publishes it, and installed apps update themselves. How
that works (signing, update keys, secrets): `apps/desktop/README.md`,
"Releases". These are the steps around it.

## 1. Check main

- `git switch main && git pull`, `git status` clean.
- The latest CI run on `main` passed: `gh run list --workflow ci.yml
  --branch main -L 1`. If it's still running, wait for it
  (`gh run watch <id> --exit-status`).

## 2. Pick the version

- `git describe --tags --abbrev=0` is the last release; `git log
  <tag>..HEAD --merges --format='%s%n%b'` lists the PRs since.
- Before 1.0: **minor** (0.3.0 → 0.4.0) when any new feature or change in
  behaviour went in, **patch** (0.3.0 → 0.3.1) for fixes and upkeep only.
- Nothing users would notice (docs, chores only)? Don't release. Only a
  website change? Don't release either: run the "Website" workflow on the
  latest tag (website/README.md, "Deploying").

## 3. Write the release notes

Add a section at the top of `CHANGELOG.md` (under the comment):

```markdown
## 0.4.0 — 6 December 2026

- **Feature name.** What people can do now, in a sentence.
- A smaller change, in one line.
- Fixes for …
- Plus smaller improvements to style, wording and security, and fixes.
```

- Written for the people using the app, not developers: what they can do,
  not how it was built. Leave out chores, docs, refactoring and CI.
- Most notable first; a **bold** lead for features. Group small fixes into
  one line.
- End with one line naming the kinds of smaller changes the list leaves
  out, without a count: `- Plus smaller improvements to style, wording and
  security, and fixes.` Take the kinds from every PR's description since the
  last release (style, motion, wording, keyboard shortcuts, performance,
  security, fixes); not chores, docs, CI or changes only developers see.
- One line per item (the app reads `- ` lines; it doesn't join wrapped
  ones). `**bold**` and `` `code` `` are the only formatting it shows.
- Heading exactly `## X.Y.Z — <day> <Month> <year>` (an em dash): the
  workflow finds the section by the version and fails without one.
- The app shows this file under "What's New…" and points out the running
  version's section once after an update, so the section must be in the
  tagged commit.
- Merge it in a PR (`documentation` label, title "Release notes for
  X.Y.Z"). Show the user the notes before opening it.

## 4. Tag

```sh
git switch main && git pull
git tag vX.Y.Z && git push origin vX.Y.Z
```

## 5. Check the release

- The tag also deploys the website: `gh run list --workflow website.yml -L 1`
  should be green, and a minute later sawmill.so shows what `main` showed
  on www-dev.sawmill.so.
- `gh run list --workflow release.yml -L 1`, then `gh run watch <id>
  --exit-status` (about 10–15 minutes).
- `gh release view vX.Y.Z --json isDraft,assets,body`: not a draft; the
  notes on top; the files `Sawmill_aarch64.dmg`,
  `Sawmill_aarch64.app.tar.gz`, its `.sig`, and `latest.json` (without
  that one, installed apps don't update).
- The names come from the workflow's `releaseAssetNamePattern`; tauri-action
  v1 would otherwise put the version in them. Its `latest.json` links to
  `api.github.com/.../releases/assets/<id>`, not the download page: the
  updater asks for `application/octet-stream`, which GitHub redirects to
  the file. `curl -sSIL -H 'Accept: application/octet-stream' <url>` ends
  in a 200 with the file's size.

## When it fails

Fix the cause in a PR, then move the tag to the new `main`:

```sh
gh release delete vX.Y.Z --yes   # if a release was made
git push origin :refs/tags/vX.Y.Z && git tag -d vX.Y.Z
```

and tag again. Never reuse a version number for a release that installed
apps may already have downloaded: take the next patch version instead.
