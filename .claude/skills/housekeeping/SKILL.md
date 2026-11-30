---
name: housekeeping
description: Review and tidy code before finishing development work in the Sawmill repo — simplicity, performance, unused code and dependencies, design (coupling, cohesion, DRY, KISS, YAGNI, single responsibility), security. Run the short pass before finishing any change (before saying it's done, committing or opening a PR); run the full pass when asked for housekeeping or a cleanup: it also checks for updates, known vulnerabilities, stale suppressions and stale skills.
---

# Housekeeping

The code quality rules for this repo live here. Other docs point to this
skill instead of keeping their own.

## When

- **Short pass:** before finishing any development work: before saying it's
  done, committing, or opening a PR. Look at the change (`git diff main`)
  and the code right around it, not the whole repo.
- **Full pass:** when asked for housekeeping or a cleanup. Same questions,
  over a folder, a module or the whole repo, and then "Upkeep" below.

Fix what you find as part of the work when it's small and clearly better.
Something bigger or out of scope becomes an issue (see "Tracking work in
GitHub issues" in sawmill-guidelines). Don't make changes just to have
something to show: "nothing to tidy" is a fine answer.

## The questions

1. **Shortest solution.** Looking at the problem as a whole, is this the
   shortest solution that fully solves it? Could a different approach, an
   existing function, or the standard library make most of the new code
   unnecessary?
2. **Simpler, same behaviour.** Can code be removed, merged or straightened
   without losing functionality? Fewer branches, fewer states, fewer
   layers; a few clear lines over a clever general solution.
3. **Unused things.** Is there code, a parameter, a type, a CSS rule, a
   test helper, a file or a dependency that nothing uses any more,
   including what this change made obsolete? Remove it. A dependency is
   used only if something imports it: grep for it, don't trust the name.
4. **Performance, cheaply.** Is there an easy win that adds no complexity:
   work repeated in a loop or on every render, a file or git call that
   could happen once, a quadratic search over something that grows, an
   effect that reruns because its inputs aren't stable? Skip anything that
   needs caches, extra state or new machinery to pay off.
5. **Design.**
   - **KISS / YAGNI:** no speculative abstractions, options or extension
     points "for later".
   - **DRY:** the same knowledge (a rule, a format, a constant) lives in one
     place. Three similar lines beat a premature helper; repeat logic that
     must change together does not.
   - **Single responsibility and cohesion:** each function, module and file
     does one thing, and what belongs together sits together. If a file
     grows too big, mixes concerns, or new code has no natural home, split
     a module, move a file or add a folder.
   - **Coupling and abstraction:** modules talk through small, clear
     interfaces; nothing reaches into another's internals. An abstraction
     earns its place by hiding something real, not by wrapping one call.
   Keep restructuring proportional: move things because it makes the code
   clearer now, not for hypothetical needs.
6. **Easier to work on.** Would a better name, a short comment saying *why*,
   a test for the case just fixed, or a gotcha added to a skill save the
   next person time? Do the docs (READMEs, `docs/*-design.md`) still match
   the code?
7. **Security.** Does the code touch one of these? Then read it as someone
   who wants to misuse it would. Otherwise there is nothing to do here.
   - **A path or content from a page, a file or a repository:** can it
     read or write outside the workspace, or end up being run?
   - **A command the app starts** (git, `claude`, `codex`): can anything
     from a page or a repository get into its arguments, its environment
     or its config?
   - **The GitHub token or another credential:** can it reach a page, the
     log, a commit or another program?
   - **What an agent or an MCP tool may reach:** still no more than it was
     started with?
   - **The window's rights:** are the Tauri capabilities
     (`src-tauri/capabilities/`) and the CSP (`tauri.conf.json`) still no
     wider than what the window uses?
   - **Updates and releases:** the update files, their signing, and the
     secrets and actions in `.github/workflows/`.

   `SECURITY.md` says what counts as a security problem here. One you
   can't fix in this change does not get a public issue: describe it in
   your summary, so the maintainer decides where it goes.

## Upkeep

Only in the full pass, and always for the whole repo, even when the pass
is about one folder: these checks need the network and aren't about one
piece of code.

1. **Updates.** What has a newer version?
   - Frontend: `npm outdated </dev/null` in `apps/desktop` and
     `packages/editor`.
   - Rust: `cargo update --dry-run --verbose` at the root and in
     `apps/desktop/src-tauri`. It lists what a plain `cargo update` would
     take and what is behind a newer major version.
   - What no tool reports: the Git that ships with the app
     (`apps/desktop/git.json`, which says how to update it), the actions
     in `.github/workflows/`, and the Rust and Node versions CI uses.
     `@types/node` follows that Node version, not the newest.
     `release.yml` pins its actions to a commit: `gh api
     repos/<owner>/<action>/commits/<tag> --jq .sha` gives a tag's.
   - An update also moves what the package itself depends on, so run the
     checks even for a patch. When cargo keeps a crate back without saying
     why, ask for it by name: `cargo update -p <crate> --precise <version>`
     prints what stands in the way.

   Updates are done by hand, here: take the patch and minor ones together
   in one PR, with every check under "Checks" run. A major version, or an
   update that breaks something, gets its own issue.
2. **Known vulnerabilities.** `npm audit </dev/null` in both frontend
   folders, and the open Dependabot alerts (they cover the Rust side):

   ```sh
   gh api 'repos/egges/sawmill/dependabot/alerts?state=open' --jq '.[] |
     "\(.security_advisory.severity)  \(.dependency.package.name)  \(.dependency.manifest_path)  \(.security_advisory.summary)"'
   ```

   Fix each one by updating. One that can't be fixed yet (the fixed
   version is one a dependency of ours can't use, or the code isn't in
   what ships) gets an issue that says so. These advisories are public
   already, so an issue is fine.
3. **Suppressions.** Is every `#[allow(...)]`, lint-disable comment,
   `@ts-expect-error` and skipped or ignored test still needed? Take it
   out and run the checks: if they pass, it stays out.
4. **Skills.** Is every gotcha in `.claude/skills/` still true? Does the
   file, function or setting it names still exist? Fix or remove the ones
   that aren't, and merge the ones that say the same thing.
5. **The repo.** Close issues whose work is done and tick their roadmap
   items. Delete branches that are merged.

## Checks

Run the ones for the parts you touched. CI runs them too.

- Rust, root workspace: `cargo fmt --all --check`, `cargo clippy
  --all-targets --locked -- -D warnings`, `cargo test --locked`.
- Rust, app (`apps/desktop/src-tauri`, not in the root workspace): the same
  three in that folder.
- Frontend (`apps/desktop`, `packages/editor`): `npm run typecheck` and
  `npm test </dev/null`.

## Report

In the summary of the work, say in a line or two what housekeeping changed,
or that it found nothing. Mention anything left for later with its issue.
After a full pass, also say what upkeep found: what was updated, what is
waiting for a major version, and which alerts are open.
