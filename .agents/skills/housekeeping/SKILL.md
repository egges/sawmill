---
name: housekeeping
description: Review and tidy code before finishing development work in the Sawmill repo — simplicity, performance, unused code and dependencies, design (coupling, cohesion, DRY, KISS, YAGNI, single responsibility), security, one consistent look in the UI (shared controls, colours, sizes, states, wording). Run the short pass before finishing any change (before saying it's done, committing or opening a PR); run the full pass when asked for housekeeping or a cleanup: it also checks for updates, known vulnerabilities, stale suppressions and stale skills.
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
- **The website** (`website/`): a change there also gets the questions in
  the `website` skill ("Before finishing a website change"), and a full
  pass over the whole repo runs the `site-audit` skill too.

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
8. **One look.** Does the change touch what a person sees (a stylesheet,
   a component, a label)? Then compare it with the nearest thing of the
   same kind: another menu, dialog, row or button. Otherwise there is
   nothing to do here.
   - **A control that exists already:** `.button`, `.button.primary`,
     `.input`, `.icon-button`, `.link`, `.muted`, `.small`, `.row` and
     `kbd` (styles/base.css), `.menu` and `.menu-item` (styles/window.css),
     `.dialog` (styles/dialogs.css), `.page-menu` in the editor. Does new
     CSS style again what one of these does? Use the class.
   - **Colours:** a variable from styles/base.css (in the editor a
     `--page-*` one), never a hex or `rgb()` value in a rule. A shadow is
     a colour too: take `--shadow-control`, `-soft`, `-menu`, `-lifted` or
     `-dialog` by how far the thing is off the page, and `--scrim` behind
     a dialog. `brand/README.md` says which colour is for what.
   - **The same kind of thing, the same values:** corner radius, font
     size and weight, padding and gaps, shadow, how long a transition
     takes, icon size. `brand/README.md` ("Typography", "Sizes in the
     app") lists the weights, heading sizes, corners and icon sizes. For
     what it doesn't list, the value most used for that kind of thing is
     the standard, and a value of its own (0.15s beside 0.12s) needs a
     reason.
   - **States:** hover, keyboard focus, disabled and selected, as its
     neighbours have them. The focus ring comes from one rule in
     styles/base.css (`:where(:focus-visible)`): a control only writes its
     own when it shows focus another way, and then `outline: none` needs
     something in its place. The editor has no such rule of its own, so
     its controls set `outline: 2px solid var(--page-accent)`.
   - **Motion:** a panel that shows and hides slides, in the time
     `--slide` gives (220ms), never pops. One beside the page keeps its
     column in `.layout`'s grid and the column's width goes to 0, with
     its content at a fixed width inside a clip (the sidebar, the AI
     chat). One over the window takes the class `slides-up` and
     `useSlide` (slide.ts), which keeps it in the page while it leaves
     (the developer panel; the side peek does the same from the right). A
     window over the page (a dialog, the floating chat) rises in
     `--rise` (160ms), a menu in `--pop`, and a control changing state
     takes 0.12s. Whatever floats over the page goes in the raised-surface
     rule in styles/base.css. Hover and press ease by one rule there too
     (buttons, links, rows that light up); a new kind of row that lights up
     goes in its list, and menu rows stay instant.
   - **Waiting:** a spinner or "…ing" label for something that's usually
     quick waits for `useLongWait` (Waiting.tsx), so it never flashes; a
     view still reading its page shows `<Waiting />`.
   - **Both themes:** does it read in light and in dark? A value that
     only suits one of them is a variable missing.
   - **Words:** labels in sentence case, "…" as one character, and the
     same word for the same thing everywhere. Where the app runs is
     "this device", never "this computer".
   - **Small states:** an error in the window's banner, away from what
     caused it, says what couldn't be done, then why: `failed("move the
     page", e)` (api.ts), not the bare `errorText(e)`. Next to its control
     (a settings row, a dialog) the place says what it was about.
     Waiting says what it's waiting for ("Joining “Notes”…"), never
     "Working…".

   A diff shows values, not how they look together. When the change is
   about looks, look at it, in both themes ("Testing the editor" in
   sawmill-guidelines says how to mount a part of the window).

   In the full pass, count what the stylesheets use and read the tail of
   each list, where the odd ones are:

   ```sh
   for p in font-size font-weight border-radius box-shadow transition outline z-index; do
     echo "== $p"
     grep -ohE "$p: [^;]+" apps/desktop/src/styles/*.css packages/editor/src/style.css |
       sort | uniq -c | sort -rn
   done
   # Colours outside a variable's definition
   grep -nE '#[0-9a-fA-F]{3,8}\b|rgba?\(' apps/desktop/src/styles/*.css packages/editor/src/style.css |
     grep -vE ':[0-9]+:\s*--'
   # Icon sizes
   grep -rohE 'size=\{[0-9]+\}' apps/desktop/src packages/editor/src --include='*.tsx' |
     sort | uniq -c | sort -rn
   ```

   Look at where a value is used before changing it: some are meant (a
   chat bubble's corners, a round avatar). Bring a stray one in line as
   part of the pass. Moving a whole kind of value to a shared variable,
   or anything that changes how a screen looks at a glance, is an issue,
   for the maintainer to look at first.

## Upkeep

Only in the full pass, and always for the whole repo, even when the pass
is about one folder: these checks need the network and aren't about one
piece of code.

1. **Updates.** What has a newer version?
   - Frontend: `npm outdated </dev/null` in `apps/desktop`,
     `packages/editor` and `website`.
   - Rust: `cargo update --dry-run --verbose` at the root and in
     `apps/desktop/src-tauri`. It lists what a plain `cargo update` would
     take and what is behind a newer major version.
   - What no tool reports: the Git that ships with the app
     (`apps/desktop/git.json`, which says how to update it), the actions
     in `.github/workflows/`, and the Rust and Node versions CI uses.
     `@types/node` follows that Node version, not the newest.
     The Playwright image of the browser tests (`editor.yml`) follows
     `playwright-core`: CI fails until both say the same version. The
     version is in `editor.yml` twice, the image tag and the step that
     checks it: change both.
     `release.yml` pins its actions to a commit: `gh api
     repos/<owner>/<action>/commits/<tag> --jq .sha` gives a tag's.
   - An update also moves what the package itself depends on, so run the
     checks even for a patch. When cargo keeps a crate back without saying
     why, ask for it by name: `cargo update -p <crate> --precise <version>`
     prints what stands in the way.

   Updates are done by hand, here: take the patch and minor ones together
   in one PR, with every check under "Checks" run. A major version, or an
   update that breaks something, gets its own issue.
2. **Known vulnerabilities.** `npm audit </dev/null` in the three frontend
   folders, and the open Dependabot alerts (they cover the Rust side):

   ```sh
   gh api 'repos/sawmillhq/sawmill/dependabot/alerts?state=open' --jq '.[] |
     "\(.security_advisory.severity)  \(.dependency.package.name)  \(.dependency.manifest_path)  \(.security_advisory.summary)"'
   ```

   Fix each one by updating. One that can't be fixed yet (the fixed
   version is one a dependency of ours can't use, or the code isn't in
   what ships) gets an issue that says so. These advisories are public
   already, so an issue is fine.
3. **Suppressions.** Is every `#[allow(...)]`, lint-disable comment,
   `@ts-expect-error` and skipped or ignored test still needed? Take it
   out and run the checks: if they pass, it stays out.
4. **Skills.** Is every gotcha in `.agents/skills/` still true? Does the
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
- Website (`website`): `npm run build`.

## Report

In the summary of the work, say in a line or two what housekeeping changed,
or that it found nothing. Mention anything left for later with its issue.
After a full pass, also say what upkeep found: what was updated, what is
waiting for a major version, and which alerts are open. And say which
differences in the UI's look were brought in line and which are left.
