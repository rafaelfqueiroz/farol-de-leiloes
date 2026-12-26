@AGENTS.md

## Claude Code only

Everything shared is in `AGENTS.md`, imported above. Only what is specific to this harness goes here.

- **Procedures:** `/pr-review <PR#>` runs the PR review, and `/orchestrate <M3, SPEC-011 or #326>` plans and delivers board work.
- **Sub-agent types:** `security-reviewer`, `code-reviewer` and `plan-reviewer`. The two commands start them, always new, never a fork.
- **Permissions** ([`.claude/settings.json`](.claude/settings.json)): reading and editing env files is denied (`*.env`, `.env*.local`, `.env.development`, `.env.production`, `.env.test`). `gh issue comment`, `gh pr comment`, `gh pr review` and `gh pr merge` ask the owner first. The plain forms of what the [agent guard](docs/procedures/README.md#the-agent-guard) refuses are denied too, and its hook judges every shell command (the `Bash` and `Monitor` tools) and MCP tool call. DV-19 binds beyond what these patterns catch.

### Models for the levels of DV-40

The starting proposal for planned work. The owner approves or changes it with each plan; it is not a fixed assignment.

| Level | Model to propose |
|---|---|
| Light | Haiku |
| Standard | Sonnet |
| Deep | Opus |
