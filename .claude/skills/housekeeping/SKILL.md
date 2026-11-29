---
name: housekeeping
description: Review and tidy code before finishing development work in the Sawmill repo — simplicity, performance, unused code and dependencies, design (coupling, cohesion, DRY, KISS, YAGNI, single responsibility). Run the short pass before finishing any change (before saying it's done, committing or opening a PR); run the full pass when asked for housekeeping or a cleanup.
---

# Housekeeping

The code quality rules for this repo live here. Other docs point to this
skill instead of keeping their own.

## When

- **Short pass:** before finishing any development work: before saying it's
  done, committing, or opening a PR. Look at the change (`git diff main`)
  and the code right around it, not the whole repo.
- **Full pass:** when asked for housekeeping or a cleanup. Same questions,
  over a folder, a module or the whole repo.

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
