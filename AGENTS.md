# Working in this repo

This repo's instructions for coding agents are skills in `.agents/skills/`,
one folder per skill, each with a `SKILL.md`: YAML frontmatter with a `name`
and a `description` (when to use it), then the instructions.

If your agent loads skills by itself, it already has them. Otherwise:

1. **Before any work**, read `.agents/skills/sawmill-guidelines/SKILL.md`
   in full. It holds the rules for every change: worktrees, issues, PRs,
   code quality and the codebase's gotchas.
2. Read the `description` of every other skill in `.agents/skills/*/SKILL.md`,
   and read the whole `SKILL.md` whenever it applies to your task.
3. Paths in the skills are relative to the root of the repo.

`.claude/skills` is a symlink to `.agents/skills` for Claude Code; edit the
skills in `.agents/skills/`.
