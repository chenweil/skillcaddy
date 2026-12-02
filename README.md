# Skillcaddy

[English](README.md) · [中文](README_CN.md)

Local AI skills central library + scoped symlink enablement. One library directory holds every skill source; symlink what you need into a project, the shared user-level Agents directory, or Hermes on demand.

![](public/skillcaddy_EN.png)

## Why Skillcaddy?

If you use Claude Code, Codex, OpenCode, or Pi across multiple projects, you eventually hit one of these:

- The same skill lives in three repos, slightly drifted each time
- A new project means copying skills over and wondering which version is current
- An upstream skill gets updated but your local copy is weeks behind
- A Claude-Code-only entry needs to coexist with the agents-side list
- An archived skill slips back in because no one gated it

Skillcaddy fixes this with one library directory as the source of truth and explicit project/global/Hermes symlink scopes as the delivery mechanism.

- **One source of truth** — one library directory aggregates `official / github / personal / archived`; the bundled `skills/` come with the program
- **Install-independent library** — the library lives at `~/.skillcaddy/library`, so reinstalling or upgrading Skillcaddy never touches your skills
- **Zero project pollution** — enable by symlink into `.agents/skills/`; never copy
- **Project or global scope** — project links stay local; global links go only to `~/.agents/skills/`
- **Independent Hermes scope** — `official`/`github`/`personal` skills explicitly link to `~/.hermes/skills/`; it ignores `HERMES_HOME` and never changes project/global scopes
- **Independent CodeBuddy scope** — the same eligible skills can link into `<project>/.codebuddy/skills/` so CodeBuddy sees them; project-level and independent of Agents, global, and Hermes enablement
- **Multi-Agent by default** — one symlink reaches Claude Code, Codex, OpenCode, Pi via their standard paths
- **Independent enable / disable** — agents-side and Claude-Code-side are tracked separately
- **Safe by default** — disable only removes the symlink; `archived/` requires explicit naming
- **Contribute-friendly** — new skills land under `skills/<name>/` with `SKILL.md` + `agents/openai.yaml` and ship with the repo

Whether you're a solo dev with half a dozen repos, a small team standardizing on shared skills, or an author publishing reusable ones — the contract is the same: skills belong to your library, not to any one project.

## Installation

```bash
npx skillcaddy                 # one-shot run, nothing to install
npm install -g skillcaddy       # persistent global command
```

Homebrew installs the published npm tarball through `Formula/skillcaddy.rb`,
which lives in the `chenweil/tap` tap:

```bash
brew tap chenweil/tap
brew install chenweil/tap/skillcaddy
```

Or use the shell installer:

```bash
curl -fsSL https://raw.githubusercontent.com/chenweil/skillcaddy/main/scripts/install.sh | bash
```

Or run it from source:

```bash
git clone https://github.com/chenweil/skillcaddy.git
cd skillcaddy
npm install
npm start
```

Requires Node.js >= 20. The web manager uses the fixed default URL `http://127.0.0.1:4173`. Fill in the target project path on the page, and enable/disable skills. If that port is temporarily occupied, start with `PORT=<other-port> npm start`.

### Where the library lives

Skillcaddy separates the **code root** (the program: `package.json`, `server.js`, the bundled `skills/`) from the **library root** (your skills: `official / github / personal / archived`, the source registry, and skill metadata).

- A **clone** keeps the library inside the clone, exactly as before.
- A **packaged install** (`npx`, `npm i -g`, `brew`) keeps the library in `~/.skillcaddy/library`, so reinstalling or upgrading the program never touches your skills.
- `SKILLCADDY_ROOT` or `--root <dir>` points Skillcaddy at any other library directory; the same variable is already used by `scripts/pull-github.sh`.
- Git sources keep a single-commit snapshot by default (`--depth 1 --single-branch --no-tags`); history, other branches, and tags are not downloaded. Set `SKILLCADDY_GIT_DEPTH=full` when you need them. The library reads the current skill, not its history, and `.git` was 69% of a 53-checkout library.

Both roots are reported by `skillcaddy -a`, and the library root is printed by the TUI summary.

### Bundled spec-pipeline skills

This repository ships three skills under `skills/spec-pipeline/` that implement the direction-confirmation gate described in [`docs/research/0037`](docs/research/0037-spec-doc-pipeline-gaps-improvement-plan.md). They are tracked in git, so a clone has the content — but the project enablement links are not, by design: ADR 0011 Decision 4 keeps project enablements out of the library image (`lib/libraryImage.js` carries only `global` and `hermes` triples). Recreate the links once per checkout:

```bash
npm run enable:spec-pipeline
# preview without touching anything
npm run enable:spec-pipeline -- --dry-run
```

Then check that every spec in this repository satisfies the gate:

```bash
npm run check:specs
```

Both commands are idempotent. `check:specs` is also part of `npm test`; a repository with no `specs/` directory passes, and `--strict` inverts that.

The Web library keeps project, global, Hermes, and CodeBuddy enablement independent. Enabling a skill globally does not disable its project action: you can still add the same skill to the current project when that project needs its own setup, Claude Code synchronization, or explicit project-level precedence. Collection actions show separate project/global/Hermes/CodeBuddy progress; text search expands matching collections, while source and tag filters keep collections collapsed for compact browsing. The enabled panel presents project Agents and Claude Code as side-by-side channel slots, with full-width global, Hermes, and CodeBuddy slots below; a shared enabled-skill search finds a name or source without scrolling long lists.

### Global CLI / TUI command

A packaged install already provides the `skillcaddy` command. When you work from a clone, link that clone's command globally instead (local `npm link`):

```bash
npm run install:cli
npm run check:cli
```

The installed `skillcaddy` command provides both the CLI and TUI. The older `install:tui` / `check:tui` names remain as compatibility aliases. You can also run `npm run tui -- install cli` from the clone, or choose `11. 安装/检查全局 CLI + TUI 命令` inside the TUI.

After linking the local CLI/TUI command once, the same entry point can manage the Web server and inspect or update skills from any project:

```bash
skillcaddy start [projectPath]     # start the Web manager
skillcaddy stop                    # stop Skillcaddy-owned Web only
skillcaddy restart [projectPath]   # restart the Web manager
skillcaddy -v                      # show the version
skillcaddy -h                      # show help
skillcaddy -u [projectPath]        # safely update registered Git skill sources
skillcaddy -a [projectPath]        # report project state, advice, and recommendations
skillcaddy enable <skill-id> --project <dir> [--alias <name>]
skillcaddy enable <skill-id> --global [--alias <name>]
skillcaddy enable <skill-id> --hermes [--alias <name>]
skillcaddy disable <alias> --project <dir>
skillcaddy disable <alias> --global
skillcaddy disable <alias> --hermes
```

`-a` is read-only and never creates source folders, installs, enables, or writes metadata. `-u` reuses the existing fast-forward-only Git source update flow and requires an explicit current project path; global links are checked in the same update. `start` reuses a running Skillcaddy Web only if it matches the CLI version and serves the home page; otherwise, it reports the port conflict. `stop` and `restart` act only on a process whose Skillcaddy ownership can be verified, so an external service on the port is not killed. `--root` selects the library root and applies to every command, including the Web lifecycle; the Web process always runs the code root that provides the executable. Running `skillcaddy` without arguments still opens the TUI.

On platforms without a process-ownership probe, Web stop/restart fail closed rather than guessing which process to terminate.

If you do not want to link the global command yet, the repository-local entry supports the same commands:

```bash
npm run tui -- start --no-open
npm run tui -- stop
npm run tui -- -a /path/to/project
```

### Terminal UI (TUI)

For the interactive terminal manager, run:

```bash
npm run tui -- /path/to/project
# or with explicit root
npm run tui -- --root ~/.skillcaddy/library /path/to/project
```

To use the cloned library from any project, link its CLI/TUI command once:

```bash
npm run install:cli
npm run check:cli

cd /path/to/another-project
skillcaddy
```

`install:cli` uses local `npm link`: it links this clone instead of downloading a package. The global `skillcaddy` command remains linked to this clone, which stays the central library and can be updated with `git pull`. Running `skillcaddy` without an argument manages the current directory; `skillcaddy /path/to/project` selects another project. The installer refuses to replace a global `skillcaddy` package linked to another clone.

The TUI provides a full keyboard-driven interface without needing a browser:

- **View enabled skills** — Agents and Claude Code columns side by side
- **Browse/search skill library** — Keyword search, source filter, library drill-down
- **Enable skill** — Creates symlink in `.agents/skills/` and auto-syncs Claude Code
- **Enable globally** — Adds an explicit shared link under `~/.agents/skills/` without requiring a project
- **Clear enabled skill** — Removes project symlink only; source stays safe
- **Manage global skills** — Option 13 inspects, enables, and safely removes links owned by this central library under `~/.agents/skills/`
- **Manage Hermes skills** — Option 14 explicitly inspects, enables, and safely removes eligible links under `~/.hermes/skills/`
- **Sync Claude Code** — One-click sync `.claude/skills/` with `.agents/skills/`
- **Edit metadata** — Inline note, tags, auto-enable toggle per skill
- **View diagnostics** — Advice on duplicates, broken links, source drift
- **Track collection setup** — Distinguish enabled links from project-ready configuration and guide interactive setup
- **Resolve duplicate names** — Enable a selected source skill under a suggested or custom project alias without renaming the source
- **Refresh project** — Reload state, switch project path
- **Update GitHub sources** — Batch fast-forward pull `github/` repos
- **Batch Chinese notes** — Interactive flow (option 10) to fill missing Chinese `note` fields for skills that only have an English description
- **Install/check the global command** — Option 11 installs the CLI + TUI command from this clone
- **Acquire remote sources** — Option 12 adds complete HTTPS/SSH/SCP Git repositories, public HTTP(S) ZIP files, or stable direct HTTP(S) `/SKILL.md` files to the central library

Library browsing now shows skills in a compact paginated table (`n`/`p` to page through, `a` to bulk-enable). The skill introduction prefers the metadata `note` over the raw English `description` when both exist.

Menu navigation uses number keys (1-14) for actions, `/keyword` for search, `b` to go back, `q` to quit. Ideal for quick terminal workflows or headless environments.

To make the bundled `skillcaddy-manager` skill available to AI agents from any project, install its global entry once:

```bash
npm run install:manager
npm run check:manager
```

This creates a managed symlink at `~/.agents/skills/skillcaddy-manager` pointing back to `skills/skillcaddy-manager`. It will not overwrite an existing file, directory, or symlink that points somewhere else.

You can also pass the project path through the URL:

```text
http://127.0.0.1:4173/?projectPath=<encoded-project-path>
```

The page loads that project immediately, keeps recently used project paths in browser-local history, and lets you bulk-enable all available skills from a library with the library-level `+` button. The enabled panel groups project Agents, Claude Code, global Agents, Hermes, and CodeBuddy into explicit channel slots (Hermes and CodeBuddy are collapsed by default and can be opened from the top bar) and provides one shared search across their enabled entries. If a library was enabled by mistake, use the library-level `×` button to clean that library from both Agents and Claude Code.

## Hot ranking

The `热门` tab in the top bar opens a ranking of skills by recent install growth; `已安装` stays the default view. Both views share one URL and differ by `?view=hot`, so the window, category, search query, and detail page live in query parameters and browser back/forward restores the previous hot state.

- Windows: `24 小时` (default), `7 天`, `30 天`, `8 周`, `全部`, and `自定义 N 天` (1–90). Custom windows come from local hourly snapshot deltas; when history is too short the page falls back to the nearest computable window and labels it instead of pretending.
- Categories, search, and covers: the upstream only exposes source, skill name, and install counts. Descriptions, categories, covers, and stars come from the curated `catalog/overrides.json`. Missing covers fall back to a deterministic gradient plus a monogram — never a broken image.
- Detail page: the install block states that adding a skill adds the whole containing source, and offers `复制来源地址`. Non-GitHub sources show `暂不支持一键添加`.
- Data source: live skills.sh leaderboard pages, cached server-side at 60 s / 5 min / 10 min per page. When the upstream is unavailable it degrades to the local cache and then to the bundled `catalog/hot-fallback.json`, labelled `数据可能已过期` or `离线快照`. `SKILLCADDY_HOT_SOURCE=off` disables live fetching entirely.
- Snapshots: `~/.skillcaddy/cache/hot/` — a user cache, never part of the library, a library image, or a sync. Hourly snapshots are kept for 7 days, daily ones for 90.
- Install semantics: `添加到原件库` is source acquisition only. It creates no project, global, Hermes, or Claude link; enabling stays a separate step.
- Security: every `POST` is same-origin checked, and the Web surface can only install a GitHub `owner/repo` that appears in the current hot data or in the overrides — the server builds the URL. The browser never contacts the upstream directly, and `SKILL.md` renders as plain text with `https`-only links.

## Skill metadata

`SKILL.md` remains the Agent-facing contract. Human-facing notes and categorization are stored by Skillcaddy under `.skillcaddy/metadata/.../skillcaddy.json` so external source repositories stay clean:

```json
{
  "note": "Useful before and after code changes to keep execution disciplined.",
  "tags": ["Developer Tools", "Quality", "Workflow"],
  "autoEnable": true
}
```

Runtime scans and the web UI read metadata only from the local sidecar store. Tags appear as filter tabs and badge pills; notes are shown on each skill card. Set `autoEnable` to `false` to exclude a deprecated or risky skill from library-level bulk enable while still allowing single-skill manual enable. This keeps upstream source repositories clean while still making a large local skill library easier to browse.

Since v0.15.0, normal runtime scans ignore legacy `<skill-dir>/skillcaddy.json` files. The migration command explicitly discovers them, remains available through v0.15.x, and is removed in v0.16.0. Preview and apply the migration with:

```bash
npm run migrate:metadata
npm run migrate:metadata -- --yes
```

The apply command writes equivalent sidecar metadata and retains the legacy file for rollback. Runtime behavior changes only after the sidecar is written.

## Collection setup lifecycle

Some collections require a one-time, per-project setup after their skills are enabled. Skillcaddy keeps these contracts outside third-party clones under `collection-metadata/<source>/<collection>.json`. `/api/state` reports each configured collection as `missing`, `partial`, `ready`, or `invalid`. Global enablement never runs or requests project setup.

Library-level enablement uses an explicit `scope` (`project`, `global`, `hermes`, or `codebuddy`) with `POST /api/enable-plan` and `POST /api/enable-collection` to apply the shared plan. Project scope includes declared setup guidance; global scope only creates `~/.agents/skills` links; Hermes scope accepts `official`, `github`, and `personal` skills and creates direct links under `~/.hermes/skills/`; CodeBuddy scope is project-bound and writes the same eligible sources into `<project>/.codebuddy/skills/`. One lifecycle classifies every candidate as enabled, unchanged, skipped, or failed. Enabling links remains allowed, but an incomplete project collection is shown as pending rather than ready. Interactive setup is never run silently, and collection metadata cannot provide executable shell commands.

## Platform compatibility

| Platform | Status | Notes |
|----------|--------|-------|
| macOS | ✅ Fully supported | Native directory symlinks |
| Linux | ✅ Fully supported | Native directory symlinks |
| Windows | ⚠️ Extra setup required | See below |

### Windows prerequisites

Skillcaddy creates directory symlinks via Node's `fs.symlink(..., 'dir')`. On Windows this call requires one of the following or it throws `EPERM`:

1. **Enable Developer Mode (recommended)**
   - Settings → Privacy & Security → For developers → **Developer Mode**
   - Applies to Windows 10 Creators Update (1703) and above
2. **Run as Administrator**
   - Run `npm start` in an elevated terminal

### Known Windows limitations

- `readlink` may return the target with a `\\?\` prefix or backslashes, which can affect the duplicate-alias-target detection (`existingTarget !== resolvedSkillPath` check in `enableSkill`).
- NTFS is case-insensitive by default, but the code compares aliases case-sensitively. Usually fine in practice, but aliases that differ only in case are treated as two different skills.
- No Windows-specific path normalization, junction fallback, or copy-downgrade.

### Planned compatibility improvements (not implemented)

To make Skillcaddy work out of the box on Windows, the following strategies will be introduced later — but **none are implemented in the current version**:

- **Platform branch**: when `process.platform === 'win32'` is detected, prefer junction (`fs.symlink(target, path, 'junction')`); junctions don't require Developer Mode.
- **Failure fallback**: catch `EPERM` and recursively copy skill contents into `.agents/skills/`, and modify `disableSkill` to remove the real directory.
- **Path normalization**: `resolveLinkTarget` strips the `\\?\` prefix, normalizes separators, and compares case-insensitively on Windows.
- **README Windows section**: add PowerShell commands, disk-format requirements (NTFS), and a junction-vs-symlink trade-off note.

## Architecture

![Skillcaddy target architecture](docs/assets/skillcaddy-arch.svg)

**Core design**:
- `.agents/skills` is the cross-Agent standard path; every Agent recognizes it.
- `.claude/skills` is Claude-Code-specific, but uses secondary symlinks pointing back into `.agents/skills`.
- Skillcaddy's global scope manages only `~/.agents/skills/`; the global Claude directory is scanned by agents, not written by this manager.
- Enable once, share across multiple Agents; disable only removes the symlink, source files stay safe.

## Directory layout

```text
skillcaddy/                  # code root
├── lib/           # Manager code
├── public/        # Web UI
├── scripts/       # Entry points and maintenance scripts (e.g. pull-github.sh)
├── skills/        # Repo-bundled skills (ships with the program; currently hosts skillcaddy-manager)
├── collection-metadata/  # Collection setup contracts
├── server.js
└── test/

~/.skillcaddy/library/      # library root (packaged installs)
├── official/      # Official / upstream skills
├── github/        # Skills cloned from GitHub
├── personal/      # Personal original skills
├── archived/      # Retired skills
└── .skillcaddy/   # Source registry + skill metadata sidecars
```

The four external skill source directories (`official / github / personal / archived`) are added to `.gitignore`. Use the managed source commands below instead of choosing a destination manually. `skills/` is the repo-bundled source, shipped with this project, and is **not** in `.gitignore`.

## Managed source acquisition

The first release is exposed through repository-local npm commands:

```bash
# Read-only inventory and inspection
npm run source -- list

# Move the central library, including offline sources and user enablements
npm run source -- image export /path/to/library.tar.gz
npm run source -- image import /path/to/library.tar.gz --dry-run
npm run source -- image import /path/to/library.tar.gz --yes
npm run source -- inspect github/example/toolbox

# Preview, then acquire a Git repo, public HTTP(S) ZIP, direct SKILL.md,
# local ZIP, or local directory
npm run source -- add <input>
npm run source -- add <input> --yes

# Direct SKILL.md requires an explicit name and installs under official/<name>/
npm run source -- add https://example.com/SKILL.md --name example --yes

# Replace one registered source; Archive/Local updates require a new input,
# while Git/Remote file updates may reuse their registered origin
npm run source -- update <source-id> [input] --project /path/to/project
npm run source -- update <source-id> [input] --allow-breaking --yes --project /path/to/project

# Update all registered Git sources through the same safety path
npm run source -- update-git --project /path/to/project
# Show the affected skill paths in the update summary
npm run source -- update-git --verbose --project /path/to/project
```

`add` and `update` are separate operations. An identical repeated add is a successful no-op, while an identity or destination collision stops without authorizing replacement. Use `--name` or `--namespace` to resolve Archive/Local naming collisions. Remote files require `--name` and reject `--namespace`; use `update` only for a source identity already present in the source registry. A Remote-file update may omit input to reuse the registered origin or supply a new stable URL to migrate that origin.

CLI exit categories are stable: `0` success or identical no-op, `1` general acquisition/update failure, `2` invalid usage, `3` unresolved identity or collision, and `4` missing authorization for a breaking replacement.

Acquisition changes only the central library. It never creates project links, executes acquired code, runs setup, or invokes runtime preflight. Enablement uses an already acquired skill through the existing Web, TUI, or project-link API. For an explicit combined request, acquire first, rescan state, resolve the one requested skill by full ID, and enable only that selection.

Unknown setup readiness produces no generic warning or gate. A declared setup contract may add a non-blocking reminder after enablement. The publisher skill's runtime preflight remains responsible for proprietary credentials and setup, such as an IMA API key.

### Adopt an existing library

Migration preserves physical source paths and project links. Preview it first:

```bash
npm run source -- migrate
npm run source -- migrate --yes
```

### Synchronize across machines

The `image` pair moves the whole library once; `sync` keeps two libraries aligned over time through a Git remote (a GitHub private repository by default, or any HTTPS/SSH Git URL):

```bash
npm run source -- sync status [--repo <owner/name|git-url>]
npm run source -- sync push [--repo <owner/name|git-url>] [--yes]
npm run source -- sync pull [--repo <owner/name|git-url>] [--yes]
```

Sync merges **per source**, not per byte diff or per whole-library archive. Git sources compare HEAD commits by ancestor relationship; non-Git sources compare their integrity checksum. Only one-sided sources move without a conflict: `push` publishes local-only and local-ahead sources, `pull` installs remote-only and remote-ahead sources. When both sides hold a differing version, sync does **not** block and never silently overwrites either side — the remote copy is saved under `archived/` and the report names the source, the conflict type, the archived path, and the manual action to take. Dirty Git working trees are reported and left untouched.

By default the remote resolves to `github.com/<current user>/skillcaddy-library` using `gh` authentication; `--repo owner/name` or a full HTTPS/SSH Git URL selects another remote, and `SKILLCADDY_SYNC_TOKEN` is accepted as an alternative token source. The remote is never created automatically — a missing or unauthorized repository returns a clear error. Every successful push or pull writes a `snapshots/<timestamp>/` copy first, keeping the latest 10 (older ones are pruned), and project enablements stay out of sync just as they stay out of the library image. See [the synchronization contract](docs/LIBRARY_SYNC_SPEC.md).

Library image export requires registered bucket contents and intact non-Git integrity baselines. When the library root is a git repository, the export additionally requires a clean, pushed working tree; when it is a plain directory, that repository-state check is skipped. Library images contain complete nested Git repositories and user enablements; project enablements and `skillcaddy-manager` are excluded. Import never replaces differing source bytes or existing aliases. A partial source submission reports committed, uncommitted, and unattempted sources; rerun the same library image to resume. See [the implementation contract](docs/LIBRARY_IMAGE_SPEC.md) and [verification notes](docs/LIBRARY_IMAGE_IMPLEMENTATION.md).

The apply command writes only sidecar records under `.skillcaddy/sources/`; ambiguous sources remain unresolved rather than guessed. For extra recovery protection, copy that registry directory before applying. Restoring that copy restores the previous registry state without moving central-library content. Failed add and update operations clean up or roll back automatically; after any interruption, run `npm run source -- list` and `npm run source -- inspect <source-id>` before retrying.

The first release supports complete Git repositories, public HTTP(S) ZIP files, stable direct HTTP(S) `/SKILL.md` files, local ZIP files, and local directories through the CLI. TUI option 12 also acquires complete HTTPS/SSH/SCP Git repositories, public HTTP(S) ZIP files, and stable direct HTTP(S) `/SKILL.md` files into the central library only; it does not create project links, run setup, or invoke runtime preflight. Web source acquisition, replacement, and removal remain out of scope, as do TUI source replacement and removal, automatic latest-version selection, and non-ZIP archives. The global `skillcaddy` command exposes Web lifecycle, read-only analysis, and registered-Git update entry points while retaining the existing source-management boundaries. Skillcaddy is distributed as an npm package and a Homebrew formula, but the program and the library remain separate: installing the program never moves, rewrites, or deletes the library. A Remote file acquires only one `SKILL.md`; skills with companion files must use a ZIP, Local, or complete Git source.

Bundled with this repo (only when contributing to Skillcaddy itself):

```text
skills/<skill-name>/
├── SKILL.md
└── agents/
    └── openai.yaml   # Codex / OpenCode metadata (optional)
```

Skills under `skills/` are tagged during scan as `source: 'local'`, `id: 'local/<name>'` — behavior is identical to other sources and they can be enabled into any project's `.agents/skills/`.

On startup the manager scans every source directory (`official / github / personal / archived / skills`); no service restart is needed to see new skills in the UI.

## Updating Git sources

Update every registered Git source through the unified fast-forward-only safety path. Dirty working trees are skipped, and breaking updates that affect a known project or global link are blocked:

```bash
npm run source -- update-git --project /path/to/project
```

`--project` is required so project links are checked; global `~/.agents/skills/`
links are always scanned as well, and the project's `.codebuddy/skills/` links are checked alongside them. A breaking update reports project, global, Hermes, and CodeBuddy
links separately. `--allow-breaking` authorizes the source replacement but
leaves affected links in place, where they may become broken.

Successful Git updates print a temporary summary containing the commit range and
the number of added, edited, and deleted skills. Use `--verbose` to list those
skill paths. The summary is command output only; it does not write descriptions,
commit messages, or diff content into the source registry or the central skill
library.

The installed global command supports the same detail mode:

```bash
skillcaddy -u --verbose /path/to/project
```

If a registered Git checkout was advanced manually with `git pull`, repair only
the sidecar registry with an explicit adoption plan:

```bash
npm run source -- repair github/<owner>/<repo> --project /path/to/project
npm run source -- repair github/<owner>/<repo> --project /path/to/project --yes
```

Repair does not pull, overwrite, stash, or reset the checkout. It only adopts a
clean checkout that is on the registered ref, matches its configured remote,
has advanced by fast-forward, and passes source validation. Breaking project
links still require `--allow-breaking`; dirty checkouts are left untouched and
reported as reminders.

## Skills bundled with this project

### skillcaddy-manager

Lets an Agent (especially Codex) know how to use Skillcaddy itself correctly:

- List currently available skills (source / collection / alias / path)
- Enable / disable a single skill, or batch-operate on a whole source / collection
- Sync Claude Code entry points
- Update GitHub-source local clones
- Health check (broken links, alias conflicts, archived mis-enabled)
- Detect conflicts and require user confirmation

**Safety rules**: operate only on explicit project, global `.agents/skills`, Hermes `~/.hermes/skills`, or project CodeBuddy `.codebuddy/skills` scopes; never delete central source files; never take over ordinary or foreign entries; Hermes and CodeBuddy accept only `official`/`github`/`personal` sources; never touch `archived/` unless explicitly named; always produce a dry-run summary before any state change.

**Invocation**: `agents/openai.yaml` sets `allow_implicit_invocation: true`, so the Agent auto-loads it when seeing a relevant request.

## Enable / Disable

**Enable**: creates a symlink in the selected scope pointing back into the central library. Project scope also best-effort syncs Claude Code; global scope writes only `~/.agents/`; Hermes scope writes only `~/.hermes/` for eligible sources; CodeBuddy scope writes only `<project>/.codebuddy/skills/` for eligible sources.

```text
<project>/.agents/skills/<alias> -> <skillcaddy>/<source>/<skill>
```

```text
~/.agents/skills/<alias> -> <skillcaddy>/<source>/<skill>
```

**Sync Claude**: creates a `.claude/skills/` entry point for Claude Code, where each skill symlinks into `.agents/skills/`.

```text
<project>/.claude/skills/<alias> -> ../../.agents/skills/<alias>
```

**Disable**: removes the selected-scope symlink. The source file is left untouched. Global cleanup removes only links whose target is proven to belong to the current Skillcaddy library; foreign links and ordinary directories remain read-only.

**Why two layers of symlinks?**
- `.agents/skills` is the Agent Skills standard; Codex / OpenCode / Pi all recognize it.
- `.claude/skills` lets Claude Code use them too, with independent enable/disable.
- Global enablement is Agents-only by design; it never writes `~/.claude/skills`.
- Enable once, share across Agents; disable doesn't touch the source files — safe and reversible.

## Recommendation System

Skillcaddy includes a built-in recommendation system to help users discover and choose appropriate skills.

### Quick View

```bash
node skills/skillcaddy-manager/scripts/view-recommendations.cjs onboarding
node skills/skillcaddy-manager/scripts/view-recommendations.cjs scenario new-project
```

### Recommendation Principles

- **Analyze first**: Inspect the current library and project context before recommending
- **Platform first**: Empty libraries should start with discovery platforms, not a fixed starter library
- **Scenario split**: mattpocock + lencx is for clear development workflows, not the blank default
- **Overlap review**: Compare collection names, capability lists, and descriptions before enabling similar libraries
- **Global detection**: Detect global skills directories and suggest unified management

### Empty-Library Default

When the library is empty, the default recommendation is:

1. Discovery platforms: `skillsmp`, `skills.sh`
2. Then classify the use case: development, writing, research, design
3. Only after that, choose a starter library

### Development Starter

**Development workflow golden combo:**

1. **mattpocock/skills** (workflow suite)
   - Setup: guided `setup-matt-pocock-skills` project configuration with readiness tracking
   - Includes: TDD, domain modeling, debugging, implementation, grilling

2. **lencx/skills** (project control)
   - coding-protocol: Prevent AI from making unintended changes
   - keel: Architecture governance

### Utility Scripts

```bash
node skills/skillcaddy-manager/scripts/check-conflicts.cjs <collection-id> --against <installed-id,installed-id>
node skills/skillcaddy-manager/scripts/check-global-skills.cjs
node skills/skillcaddy-manager/scripts/version-manager.cjs check
```

See [the Skillcaddy manager recommendation branch](skills/skillcaddy-manager/references/RECOMMENDATION_GUIDE.md) for detailed documentation.


## Tests

```bash
npm test
```

## Link

Inspired by the author of this WeChat Official Account: [Thought Prototype](https://mp.weixin.qq.com/s/HOj99MT5F4ecSAFkvJfVvQ)

[Linux Do](https://linux.do/)
[浅谈 AI 编程](https://mp.weixin.qq.com/s/f-NIkyxIuA8vjAUDp1bh5w)
[深度思考：架构腐朽 & Loop Engineering](https://mp.weixin.qq.com/s/wINKSDQCroWBvf29h567zA)
[Y-API](https://y-api.bestvirtualgoods.com/i/48CFAS85)
