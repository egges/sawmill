# Contributing to Sawmill

Thanks for wanting to help. Sawmill is built by one maintainer, who decides
what goes into the product and in what order (see the
[roadmap](docs/roadmap.md)). That keeps it simple and coherent, and it
means some contributions are welcome and others will be closed.

## What we accept

**Bug fixes.** Something that's broken: wrong behaviour, a crash, a
regression, lost or garbled text, or a real performance problem.

- A small fix for an obvious bug needs no issue.
- A larger fix should link the issue that shows the bug.
- Now and then the maintainer asks for something that isn't a bug fix. Link
  that request in the PR.

## What we don't accept

Pull requests for any of these are closed, however good they are:

- New features, or changes to how something behaves.
- Redesigns of the interface or the look.
- New AI providers, sync methods, sign-in methods or platforms.
- Big refactors or changes to the architecture.

Have an idea for one of these? Open an
[issue](https://github.com/sawmillhq/sawmill/issues) that describes the problem
it solves. That's the most useful thing you can do for a feature: it may
well shape what gets built.

## Making a good PR

- **One problem per PR.** Fix one bug and include everything that fix needs.
  Cleanups, refactors and a second fix go in PRs of their own.
- **Show that it works.** Say how you found the bug, how you checked the
  fix and what you saw. "The tests pass" is not enough on its own. For a
  change you can see, add a screenshot before and after (a short video for
  anything that moves); attach them to the PR, don't commit them.
- **Add a test** that fails without the fix, where that's reasonable. The
  editor's property tests often print a small page that shows the bug: that
  page makes a good example test.
- **Keep it mergeable.** A PR that conflicts with `main` and sees no
  activity for a week may be closed.
- **At most three open PRs per person.**
- **AI-written code is fine.** Say which model and tool wrote it at the end
  of the PR, and check the change yourself before asking for a review: you
  are the one vouching for it.

The [PR template](.github/pull_request_template.md) asks for all of this.

## Reporting bugs

Open a [bug report](https://github.com/sawmillhq/sawmill/issues/new?template=bug.yml)
with the steps, what happened and what you expected. The app's log
(Settings › About › Log file) often shows what went wrong. The repository
is public, so leave out anything private from your pages, emails or log.

Found a security problem? Don't open an issue: report it privately, as
[SECURITY.md](SECURITY.md) explains.

Already reported? Add what you know to that issue rather than opening a new
one, and likewise prefer helping with an open PR over opening a second one
for the same bug.

## License

By opening a PR you agree that your contribution is licensed under the
project's [MIT License](LICENSE). The Sawmill name and branding are not:
see [TRADEMARK.md](TRADEMARK.md).

## Setting up

Building and running each part is in the [README](README.md#building-it)
and in [apps/desktop/README.md](apps/desktop/README.md). CI runs
`cargo fmt --check`, clippy and the tests at the root and in
`apps/desktop/src-tauri`, and the npm tests and type checks in
`apps/desktop` and `packages/editor`: run the ones for the parts you
changed.
