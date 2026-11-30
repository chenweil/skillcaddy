---
status: accepted
---

# Support independent CodeBuddy skill enablement

## Context

CodeBuddy does not read the `.agents` directories Skillcaddy writes to. It resolves skills from the project directory `.codebuddy/skills/` and from the user-level `~/.codebuddy/skills/`. Project enablement (`.agents/skills`) and global enablement (`~/.agents/skills`) therefore never reach CodeBuddy: enabling a skill for a project in Skillcaddy does nothing for a user who drives CodeBuddy in that project.

Hermes already solved the same shape of problem with its own explicit scope (ADR-0010). CodeBuddy needs the same treatment, but it is a **project-level** scope rather than a user-level one: the directory it writes to is derived from the project, not from a fixed user path.

## Decision

Skillcaddy adds a fourth explicit enablement scope, `codebuddy`, which creates a direct symlink to an eligible acquired skill under `<project>/.codebuddy/skills/`.

The scope is bound to a project: an operation on the `codebuddy` scope requires a project path, and the scope is never inferred from a missing path. It is independent of project `.agents` enablement, global `~/.agents` enablement, Hermes enablement, and project Claude Code synchronization: enabling or disabling one scope never changes another scope's links.

`official`, `github`, and `personal` sources are CodeBuddy-eligible; bundled repository skills and `archived` sources remain outside this scope, mirroring the Hermes eligibility boundary.

CodeBuddy mutations remain symlink-only and fail closed on ordinary entries, conflicting links, or links whose targets cannot be proven to belong to the current Skillcaddy source root. A same-target link is unchanged. Source upgrade and Git registry-repair planning inspect CodeBuddy links alongside project, global, and Hermes links, so an affected CodeBuddy link requires the existing breaking-change authorization.

The shared state adds a `codebuddy` projection while retaining `enabled`, `global`, `hermes`, and `claude` for compatibility. The API exposes the scope through the same explicit scope contract; project setup guidance remains project-scoped and does not follow the CodeBuddy scope.

Because CodeBuddy enablement is project-level, it is not part of the library image or library synchronization: both carry user-level enablement triples (`global` and `hermes`) only.

## Consequences

- The Web surface gains a CodeBuddy toggle and scope card, mirroring the Hermes toggle: the section is collapsed by default and its state persists in `localStorage`.
- The CLI and TUI do not expose the CodeBuddy scope yet; it is reachable through the shared API and the library.
