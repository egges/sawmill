# Security

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it
privately instead: on the repository's
[Security tab](https://github.com/egges/sawmill/security), choose
**Report a vulnerability**. Only the maintainer sees the report.

Say what the problem is, how to reproduce it and what an attacker could do
with it. You'll get an answer within a week. Once it's fixed, the release
notes mention it, and you're credited unless you'd rather not be.

## What's in scope

Sawmill is a desktop app that reads and writes the files in your
workspaces, syncs them with git, updates itself, and starts the AI tools
you have installed (Claude Code, Codex) with access to your pages.
Problems we especially want to hear about:

- A page, file or repository that makes the app run code, or read or
  write files outside the workspace, when you open or sync it.
- A way to get the app to install an update that isn't a Sawmill release.
- Your GitHub token or other credentials leaking: into a page, the log,
  a commit or another program.
- An agent getting more access than the workspace it was started for.

## Supported versions

Only the latest release gets fixes. The app updates itself, so that's the
version almost everyone runs.
