# Skillcaddy

[English](README.md) · [中文](README_CN.md)

本地 AI Skills 中央库 + 按作用域软链接启用。一个原件库目录装下所有 skill 源，按需 symlink 到项目、用户共享的 Agents 目录或 Hermes。

![](public/skillcaddy_CN.png)

## 为什么是 Skillcaddy？

如果你在多个项目里同时用 Claude Code / Codex / OpenCode / Pi，迟早会遇到这些场景：

- 同一个 skill 散落在三个 repo 里，各自略微漂移
- 新开项目就要把 skill 复制一遍，分不清哪个版本才是最新
- 上游 skill 更新了，本地副本却落后几周
- 需要 Claude Code 专属入口，同时还要保留 agents 列表干净
- archived 的 skill 不小心又被启用了——因为没人设门禁

Skillcaddy 用一个原件库目录作单一事实来源，用明确的项目/全局/Hermes symlink 作用域作投递机制，把这些问题一次性解决。

- **单一事实来源** — 一个原件库目录汇总 `official / github / personal / archived`；仓库自带的 `skills/` 随程序发布
- **原件库与安装形态无关** — 原件库默认在 `~/.skillcaddy/library`，重装或升级 Skillcaddy 不会动到你已装好的 skill
- **零项目污染** — 启用靠 symlink 落到 `.agents/skills/`，绝不复制
- **项目或全局作用域** — 项目链接留在项目内；全局链接只写入 `~/.agents/skills/`
- **独立 Hermes 作用域** — `official`/`github`/`personal` 来源都可以显式链接到 `~/.hermes/skills/`；不跟随 `HERMES_HOME`，也不会改变项目/全局作用域
- **独立 CodeBuddy 作用域** — 同样 eligible 的 skill 可以链接到 `<项目>/.codebuddy/skills/`，供 CodeBuddy 读取；项目级，独立于 Agents、全局与 Hermes 启用
- **天生多 Agent 友好** — 一个 symlink 同时被 Claude Code / Codex / OpenCode / Pi 走各自标准路径识别
- **独立管理启用 / 禁用** — agents 列与 Claude Code 列各自跟踪
- **安全默认** — 禁用只删 symlink；`archived/` 必须显式点名才启用
- **便于贡献** — 新 skill 放在 `skills/<name>/`，配 `SKILL.md` + `agents/openai.yaml`，随本仓库发布

不管你是独自维护多个 repo 的个人开发者、想统一 skill 资产的小团队，还是想发布可复用 skill 的作者——契约都一样：skill 属于你的库，不属于任何单一项目。

## 安装

```bash
npx skillcaddy                 # 免安装直接跑
npm install -g skillcaddy       # 装成全局命令
```

Homebrew 通过 `Formula/skillcaddy.rb` 安装 npm 上已发布的 tarball，该文件放在
`chenweil/tap` 这个 tap 里：

```bash
brew tap chenweil/tap
brew install chenweil/tap/skillcaddy
```

也可以用 shell 安装脚本：

```bash
curl -fsSL https://raw.githubusercontent.com/chenweil/skillcaddy/main/scripts/install.sh | bash
```

或者从源码运行：

```bash
git clone https://github.com/chenweil/skillcaddy.git
cd skillcaddy
npm install
npm start
```

需要 Node.js >= 20。Web 管理器默认固定使用 `http://127.0.0.1:4173`。在页面里填写目标项目路径，启用/禁用 skill。如果该端口临时被占用，可以用 `PORT=<其他端口> npm start` 临时覆盖。

### 原件库放在哪里

Skillcaddy 把**代码根**（程序本身：`package.json`、`server.js`、仓库自带的 `skills/`）和**原件库根**（你的 skill：`official / github / personal / archived`、source 注册表、skill metadata）分开了。

- **clone 形态**：原件库仍在 clone 目录里，和以前完全一致。
- **发行形态**（`npx` / `npm i -g` / `brew`）：原件库在 `~/.skillcaddy/library`，重装或升级程序不会碰它。
- `SKILLCADDY_ROOT` 或 `--root <目录>` 可以指向任意其它原件库目录；`scripts/pull-github.sh` 用的就是这个变量。
- Git 源默认只保留一个快照（`--depth 1 --single-branch --no-tags`），历史、其它分支和 tag 都不下载；需要它们时设 `SKILLCADDY_GIT_DEPTH=full`。原件库的用途是读当前 skill，不读历史，实测 53 个 checkout 里 `.git` 占库容量的 69%。

`skillcaddy -a` 会同时报告两个根，TUI 摘要里也会打印原件库根。

### 随仓库提供的 spec-pipeline 技能

本仓库在 `skills/spec-pipeline/` 下提供三个技能，实现 [`docs/research/0037`](docs/research/0037-spec-doc-pipeline-gaps-improvement-plan.md) 描述的方向确认关卡。技能内容已入版本控制，clone 后即存在；但**项目级启用链接不会随 clone 到达**，这是设计如此：ADR 0011 Decision 4 明确把项目级启用排除在库镜像之外（`lib/libraryImage.js` 只携带 `global` 和 `hermes` 三元组）。每个 checkout 重建一次即可：

```bash
npm run enable:spec-pipeline
# 只预览，不做任何改动
npm run enable:spec-pipeline -- --dry-run
```

然后检查本仓库内所有 spec 是否通过关卡：

```bash
npm run check:specs
```

两个命令都可重复执行。`check:specs` 同时是 `npm test` 的一环；没有 `specs/` 目录的仓库判为通过，加 `--strict` 可反转这一判定。

Web 原件库中的项目、全局、Hermes 和 CodeBuddy 启用彼此独立。全局启用 skill 后，项目操作仍然可用：如果当前项目需要自己的 setup、Claude Code 同步或明确的项目级优先关系，仍可把同一个 skill 添加到当前项目。库级操作会分别显示项目/全局/Hermes/CodeBuddy 启用进度；关键词搜索自动展开命中的库，来源和标签筛选则保持折叠，方便紧凑浏览。已启用面板把项目 Agents 与 Claude Code 并列为项目通道，把全局、Hermes 与 CodeBuddy 放在下面的整行通道；新增的共享搜索可以按名称或来源快速定位已启用 skill，不必在长列表中滚动查找。

### 全局 CLI / TUI 命令

发行形态安装后 `skillcaddy` 命令已经就位。用 clone 开发时，把这个 clone 链到全局（本地 `npm link`）：

```bash
npm run install:cli
npm run check:cli
```

安装后，`skillcaddy` 同时提供 CLI 和 TUI。旧的 `install:tui` / `check:tui` 仍保留为兼容别名；也可以在仓库内直接运行 `npm run tui -- install cli`，或进入 TUI 后选择 `11. 安装/检查全局 CLI + TUI 命令`。

安装一次本地 CLI/TUI 命令后，也可以从任意项目直接使用统一入口管理 Web 和 skill：

```bash
skillcaddy start [projectPath]     # 启动 Web 管理器
skillcaddy stop                    # 停止 Skillcaddy 自己启动的 Web
skillcaddy restart [projectPath]   # 重启 Web 管理器
skillcaddy -v                      # 查看版本
skillcaddy -h                      # 查看帮助
skillcaddy -u [projectPath]        # 安全更新已登记的 Git skill 源
skillcaddy -a [projectPath]        # 分析项目状态、诊断和推荐
skillcaddy enable <skill-id> --project <dir> [--alias <name>]
skillcaddy enable <skill-id> --global [--alias <name>]
skillcaddy enable <skill-id> --hermes [--alias <name>]
skillcaddy disable <alias> --project <dir>
skillcaddy disable <alias> --global
skillcaddy disable <alias> --hermes
```

`-a` 是只读汇报，不会创建原件库目录、安装、启用或写入 metadata；`-u` 复用已有的 fast-forward-only Git 源更新流程，必须显式提供当前项目路径，同时总会检查全局链接。`start` 只复用版本与 CLI 一致、且能正常返回首页的 Skillcaddy Web，否则会提示端口冲突。`stop/restart` 只处理能确认由 Skillcaddy 管理的进程，不会按端口误杀外部服务。`--root` 选择原件库根，对所有命令生效（包括 Web 生命周期）；Web 进程始终运行提供可执行文件的代码根。未带参数的 `skillcaddy` 仍然进入 TUI。

在无法验证进程归属的平台上，Web stop/restart 会安全失败，不会猜测并终止进程。

如果暂时不想安装全局命令，仓库内也可以直接运行同一入口：

```bash
npm run tui -- start --no-open
npm run tui -- stop
npm run tui -- -a /path/to/project
```

### 终端 UI（TUI）

启动交互式终端管理器：

```bash
npm run tui -- /path/to/project
# 或显式指定原件库根目录
npm run tui -- --root ~/.skillcaddy/library /path/to/project
```

如果希望在任意项目中使用这份 clone 的原件库，只需安装一次本地 CLI/TUI 命令：

```bash
npm run install:cli
npm run check:cli

cd /path/to/another-project
skillcaddy
```

`install:cli` 使用本地 `npm link`，链接的是当前 clone 而不是下载一个包。全局 `skillcaddy` 命令始终链接到当前 clone；这个 clone 仍是中央原件库，后续通过 `git pull` 更新即可。不带参数运行 `skillcaddy` 会管理当前目录，也可以用 `skillcaddy /path/to/project` 指定其它项目。如果全局同名 package 已链接到另一份 clone，安装会停止，不会覆盖。

TUI 提供完整的键盘驱动界面，无需浏览器：

- **查看已启用 skill** — Agents 和 Claude Code 双列并排展示
- **浏览/搜索 skill 库** — 关键词搜索、来源过滤、库级钻取
- **启用 skill** — 创建 `.agents/skills/` 软链接并自动同步 Claude Code
- **全局启用 skill** — 不依赖项目，在 `~/.agents/skills/` 创建共享链接
- **独立 Hermes 启用** — 选项 14 只把 `official`/`github`/`personal` skill 显式链接到 `~/.hermes/skills/`
- **清理已启用 skill** — 仅删除项目软链接，原件安全
- **管理全局 skill** — 选项 13 查看、启用并安全清理当前原件库在 `~/.agents/skills/` 拥有的全局链接
- **同步 Claude Code** — 一键同步 `.claude/skills/` 与 `.agents/skills/`
- **编辑 metadata** — 内联编辑备注、tags、一键加入开关
- **查看诊断建议** — 检测重复名、断链、来源漂移等问题
- **跟踪库初始化** — 区分“已启用软链接”和“项目配置已就绪”，并引导交互式 setup
- **处理重复名** — 使用建议名称或自定义名称启用指定来源的 skill，不重命名原件
- **刷新项目** — 重载状态、切换项目路径
- **更新 GitHub 源** — 批量 fast-forward pull `github/` 仓库
- **批量生成中文 note** — 交互式流程（选项 10），为仅有英文 `description`、缺少中文 `note` 的 skill 补全中文介绍
- **安装/检查全局命令** — 选项 11，安装当前 clone 提供的 CLI + TUI 命令
- **按地址获取远程 Source** — 选项 12，将完整 HTTPS/SSH/SCP Git 仓库、公开 HTTP(S) ZIP 或稳定的 HTTP(S) `/SKILL.md` 直链加入中央原件库

浏览库时改为紧凑分页表格展示（`n`/`p` 翻页，`a` 一键加入该库）。skill 介绍优先使用 metadata 中的 `note`，而非原始英文 `description`。

菜单导航使用数字键（1-14）选择操作，`/关键词` 搜索，`b` 返回，`q` 退出。适合终端快速操作或无头环境使用。

如果希望 AI Agent 在任意项目里都能使用仓库自带的 `skillcaddy-manager`，首次安装后执行一次：

```bash
npm run install:manager
npm run check:manager
```

这会创建受 Skillcaddy 管理的全局软链接：`~/.agents/skills/skillcaddy-manager` 指向本仓库的 `skills/skillcaddy-manager`。如果目标位置已经存在文件、目录，或指向其它位置的软链接，命令会停止，不会覆盖。

也可以通过 URL 直接传递项目路径：

```text
http://127.0.0.1:4173/?projectPath=<encoded-project-path>
```

页面会立即加载该项目，把最近使用的项目路径保存在浏览器本地历史中，并支持通过库标题旁的 `+` 一次启用该库内可用的全部 skills。已启用面板会按 Agents、Claude Code、全局 Agents、Hermes、CodeBuddy 五个通道展示（Hermes 与 CodeBuddy 默认收起，可在顶栏打开），并用一个共享搜索框过滤所有已启用条目。如果误点启用了整个库，可以用库标题旁的 `×` 同时清理该库在 Agents 和 Claude Code 中的启用入口。

## 热门排行榜

顶栏的 `热门` tab 打开一个按近期安装增量排序的排行页面，`已安装` 仍是默认视图。两者共用一个 URL，靠 `?view=hot` 区分，窗口、分类、搜索词和详情都写进查询参数，所以浏览器前进/后退能回到上一次的热门状态。

- 时间窗口：`24 小时`（默认）、`7 天`、`30 天`、`8 周`、`全部`、`自定义 N 天`（1–90）。自定义窗口靠本地小时快照增量计算；历史不足时会退回最近的可计算窗口，并在页面上写明「历史不足，暂用 7 天」之类的降级说明。
- 分类、搜索、封面：上游只提供来源、skill 名和安装数，描述/分类/封面/Stars 来自 `catalog/overrides.json` 的精选覆盖。没有封面的条目用确定性渐变 + 字标兜底，不会出现破图。
- 详情页：安装块会明确写出「添加会加入整个来源」，并给出 `复制来源地址`。非 GitHub 来源显示 `暂不支持一键添加`。
- 数据来源：默认实时读取 skills.sh 的排行榜页面，服务端 60s/5min/10min 分级缓存；上游不可用时依次退回本地缓存、`catalog/hot-fallback.json` 内置快照，并标注「数据可能已过期」或「离线快照」。设 `SKILLCADDY_HOT_SOURCE=off` 可完全离线。
- 快照位置：`~/.skillcaddy/cache/hot/`（用户缓存，不进原件库、不进 library image、不参与 sync）。保留 7 天小时快照与 90 天日快照。
- 安装语义：`添加到原件库` 只做 source 获取，不创建任何项目、全局、Hermes 或 Claude 链接；之后再按既有流程`启用`。
- 安全边界：所有 `POST` 都做同源校验，Web 端只能安装当前热门数据或 overrides 里出现过的 GitHub `owner/repo`，服务端自行拼 URL；浏览器从不直连上游，`SKILL.md` 以纯文本渲染且只允许 `https` 链接。

## Skill 元数据

`SKILL.md` 仍然是给 Agent 使用的契约。面向人的备注和分类由 Skillcaddy 存到 `.skillcaddy/metadata/.../skillcaddy.json`，避免污染外部原件库：

```json
{
  "note": "适合在代码修改前后做执行协议检查，避免漏测和误改。",
  "tags": ["Developer Tools", "Quality", "Workflow"],
  "autoEnable": true
}
```

运行时扫描与 Web UI 只从本地 sidecar 存储读取 metadata。Tags 会显示为过滤 tab 和 pill 标签，备注会显示在每个 skill 卡片上。把 `autoEnable` 设为 `false` 后，废弃或有风险的 skill 会被库级一键加入跳过，但仍可单独手动启用。这样既不污染上游原件库，也能让大型本地 skill 库更容易浏览。

从 v0.15.0 开始，正常运行时扫描会忽略旧的 `<skill-dir>/skillcaddy.json`。迁移命令仍会显式发现这些文件，保留至 v0.15.x，并在 v0.16.0 删除。可先预检，再显式执行迁移：

```bash
npm run migrate:metadata
npm run migrate:metadata -- --yes
```

执行迁移会写入等价的 sidecar metadata，并保留 legacy 文件用于回滚；写入 sidecar 后运行时才会使用迁移后的 metadata。

## 库初始化生命周期

部分 collection 在启用 skills 后，还需要针对每个项目执行一次 setup。Skillcaddy 把契约保存在第三方 clone 之外的 `collection-metadata/<source>/<collection>.json`，并通过 `/api/state` 把状态报告为 `missing`、`partial`、`ready` 或 `invalid`。全局启用不会运行或要求项目 setup。

库级一键启用通过 `scope`（`project`、`global`、`hermes` 或 `codebuddy`）调用 `POST /api/enable-plan` 和 `POST /api/enable-collection`。项目作用域会纳入声明的 setup 指引；全局作用域只创建 `~/.agents/skills` 链接；Hermes 作用域接受 `official`、`github`、`personal` 来源并创建 `~/.hermes/skills/` 直接链接；CodeBuddy 作用域绑定项目，把同样 eligible 的来源写入 `<项目>/.codebuddy/skills/`。统一生命周期会把每个候选 skill 分类为已启用、已存在、已跳过或失败。项目配置不完整时只显示为“待配置”，不会被宣称为“已就绪”；交互式 setup 不会静默运行，collection metadata 也不能携带可执行 shell 命令。

## 平台兼容性

| 平台 | 状态 | 备注 |
|------|------|------|
| macOS | ✅ 完全支持 | 原生目录符号链接 |
| Linux | ✅ 完全支持 | 原生目录符号链接 |
| Windows | ⚠️ 需额外配置 | 详见下方说明 |

### Windows 前置条件

Skillcaddy 通过 Node.js 的 `fs.symlink(..., 'dir')` 创建目录符号链接。在 Windows 上这一调用需要满足下列条件之一，否则会抛出 `EPERM`：

1. **开启"开发人员模式"**（推荐）
   - 设置 → 隐私和安全 → 开发者选项 → **开发人员模式**
   - 适用于 Windows 10 创意者更新（1703）及以上
2. **以管理员身份运行**
   - 用管理员终端执行 `npm start`

### Windows 已知限制

- `readlink` 返回的目标路径可能带有 `\\?\` 前缀或反斜杠，可能影响"别名重复指向"检测（`enableSkill` 中的 `existingTarget !== resolvedSkillPath` 判断）。
- NTFS 默认大小写不敏感，但代码按大小写敏感比较别名（一般不影响日常使用，但同义大小写的别名会被视为两个 skill）。
- 没有针对 Windows 的路径规整、junction fallback 或复制降级。

### 计划中的兼容改进（未实现）

为了让 Windows 用户开箱即用，后续会引入以下策略，但**当前版本均未实现**：

- **平台分支**：检测到 `process.platform === 'win32'` 时优先使用 junction（`fs.symlink(target, path, 'junction')`），junction 不需要开发者模式。
- **失败降级**：捕获 `EPERM` 后递归复制 skill 内容到 `.agents/skills/`，并在 `disableSkill` 中改为删除真实目录。
- **路径规整**：`resolveLinkTarget` 去掉 `\\?\` 前缀、统一分隔符、Windows 下做大小写不敏感比较。
- **README Windows 段**：补充 PowerShell 命令、磁盘格式要求（NTFS）、junction 与 symlink 的取舍说明。

## 架构示意

![Skillcaddy 目标架构](docs/assets/skillcaddy-arch.svg)

**核心设计**：
- `.agents/skills` 是跨 Agent 标准路径，所有 Agent 都能识别
- `.claude/skills` 为 Claude Code 专用，但通过二次软链接指向 `.agents/skills`
- Skillcaddy 的全局作用域只管理 `~/.agents/skills/`；全局 Claude 目录只被 Agent 扫描，本管理器不会写入
- 一次启用，多 Agent 共享；禁用时只删软链接，原件安全

## 目录约定

```text
skillcaddy/                  # 代码根
├── lib/           # 管理器代码
├── public/        # Web UI
├── scripts/       # 入口与维护脚本（如 pull-github.sh）
├── skills/        # 仓库自带的 skill（随程序发布；本仓库内有 skillcaddy-manager）
├── collection-metadata/  # 合集初始化契约
├── server.js
└── test/

~/.skillcaddy/library/      # 原件库根（发行形态）
├── official/      # 官方/上游 skill
├── github/        # 从 GitHub 克隆来的 skill
├── personal/      # 个人原创 skill
├── archived/      # 停用的 skill
└── .skillcaddy/   # source 注册表 + skill metadata sidecar
```

四个外部 skill 源目录（`official/github/personal/archived`）已加入 `.gitignore`。请使用下面的受管 source 命令，不再手工选择目标目录。`skills/` 是仓库自带的源，与本项目一同发布，不在 `.gitignore` 内。

## 受管 source 获取

首个版本通过仓库内的 npm 命令提供：

```bash
# 只读清单与检查
npm run source -- list

# 搬迁中央库，包括离线来源和用户级启用
npm run source -- image export /path/to/library.tar.gz
npm run source -- image import /path/to/library.tar.gz --dry-run
npm run source -- image import /path/to/library.tar.gz --yes
npm run source -- inspect github/example/toolbox

# 先预览，再获取 Git 仓库、公开 HTTP(S) ZIP、直接 SKILL.md、
# 本地 ZIP 或本地目录
npm run source -- add <input>
npm run source -- add <input> --yes

# 直接 SKILL.md 必须显式指定 name，并安装到 official/<name>/
npm run source -- add https://example.com/SKILL.md --name example --yes

# 替换一个已登记 source；Archive/Local 更新需要新 input，
# Git/Remote file 可复用 registry 中的 origin
npm run source -- update <source-id> [input] --project /path/to/project
npm run source -- update <source-id> [input] --allow-breaking --yes --project /path/to/project

# 通过同一安全路径更新全部已登记 Git source
npm run source -- update-git --project /path/to/project
```

`add` 与 `update` 是不同操作。重复添加完全相同的内容会成功且不改动；source identity 或目标目录冲突会停止，不能因此获得替换权限。Archive/Local 新 source 的命名冲突可用 `--name` 或 `--namespace` 解决。Remote file 必须提供 `--name`，不接受 `--namespace`；只有 source registry 已存在对应 identity 时才能使用 `update`。Remote file 更新可省略 input 以复用已登记 origin，也可提供新的稳定 URL 来迁移 origin。

CLI exit category 保持稳定：`0` 表示成功或 identical no-op，`1` 表示一般获取/更新失败，`2` 表示参数错误，`3` 表示 identity 未解析或冲突，`4` 表示 breaking replacement 缺少显式授权。

获取只改变中央库，不创建项目软链接、不执行外部代码、不运行 setup，也不调用 runtime preflight。启用已获取的 skill 仍使用现有 Web、TUI 或项目链接 API。只有用户明确要求“获取并启用”时，才先获取、重新扫描 state、按完整 ID 解析指定 skill，并且只启用该项。

未知 setup readiness 不产生通用提醒或门禁。已声明的 setup contract 可以在启用后给出非阻塞提醒。IMA API key 等专有凭据与 setup 继续由发布方 skill 的 runtime preflight 负责。

### 接管现有中央库

迁移保留 source 的物理路径和现有项目链接。先预览：

```bash
npm run source -- migrate
npm run source -- migrate --yes
```

### 跨设备同步

`image` 一次搬走整份库；`sync` 通过一个 Git 远端（默认 GitHub 私有仓库，或任意 HTTPS/SSH Git 地址）让两份库随时间保持对齐：

```bash
npm run source -- sync status [--repo <owner/name|git-url>]
npm run source -- sync push [--repo <owner/name|git-url>] [--yes]
npm run source -- sync pull [--repo <owner/name|git-url>] [--yes]
```

`sync` 按 **source** 粒度合并，不做字节 diff，也不整库打包。Git source 比较 HEAD commit 的祖先关系；非 Git source 比较完整性 checksum。只有单边存在的 source 才能无冲突移动：`push` 发布 local-only 与 local-ahead，`pull` 安装 remote-only 与 remote-ahead。当两端都持有不同版本时，同步**不阻塞**，也绝不静默覆盖任一端——远端副本先落到 `archived/`，报告会点名 source、冲突类型、归档路径与人工处理建议。脏的 Git 工作区会被报告并保持原样。

默认远端解析为 `github.com/<当前用户>/skillcaddy-library`，使用 `gh` 认证；`--repo owner/name` 或完整的 HTTPS/SSH 地址可以覆盖。每次成功的 push/pull 都会先把当前远端快照写进 `snapshots/<timestamp>/`，默认保留最近 10 份。项目级启用和 `image` 一样不进同步（ADR-0011 Decision 4）。参见[同步合同](docs/LIBRARY_SYNC_SPEC.md)。

Library image 导出要求所有 bucket 内容均已登记、非 Git 来源的完整性基线未漂移。当原件库根本身是 git 仓库时，额外要求工作区干净且已推送；原件库根是普通目录时，这项仓库状态检查会被跳过。镜像携带完整嵌套 Git 仓库及用户级启用，不包含项目级启用与 `skillcaddy-manager`。导入不会覆盖内容不同的来源或已有 alias；部分提交失败时会报告 committed、uncommitted、unattempted，重跑同一镜像即可继续。参见[实现合同](docs/LIBRARY_IMAGE_SPEC.md)及[验证说明](docs/LIBRARY_IMAGE_IMPLEMENTATION.md)。

执行命令只在 `.skillcaddy/sources/` 写入 sidecar 记录；有歧义的 source 会保持 unresolved，不会猜测。需要额外恢复保障时，可在执行前复制该 registry 目录；恢复副本即可还原 registry 状态，不移动中央库内容。失败的 add/update 会自动清理或回滚；操作中断后，先运行 `npm run source -- list` 和 `npm run source -- inspect <source-id>` 核查，再重试。

首个版本通过 CLI 支持完整 Git 仓库、公开 HTTP(S) ZIP、稳定 HTTP(S) `/SKILL.md` 直链、本地 ZIP 和本地目录。TUI 选项 12 也支持通过 HTTPS/SSH/SCP Git 获取完整仓库、公开 HTTP(S) ZIP 和稳定的 HTTP(S) `/SKILL.md` 直链，但只写入中央原件库，不创建项目链接、不运行 setup，也不调用 runtime preflight。Web 仍不支持 source 获取、替换或删除；TUI 不支持 source 替换或删除，自动选择最新版和非 ZIP archive 也仍未提供。clone-backed 全局 `skillcaddy` 命令现在还提供 Web 生命周期、只读分析和已登记 Git 源更新入口，但仍复用现有 source 管理边界。Remote file 只获取一个 `SKILL.md`，不会跟随相对引用或获取 companion files；此类 skill 应改用 ZIP、Local 或完整 Git source。

随本仓库发布（仅在贡献 Skillcaddy 本身时使用）：

```text
skills/<skill-name>/
├── SKILL.md
└── agents/
    └── openai.yaml   # Codex / OpenCode 元数据（可选）
```

`skills/` 下的 skill 在扫描时会被标记为 `source: 'local'`、`id: 'local/<name>'`，行为与其他源完全一致——可被启用到任意项目的 `.agents/skills/`。

管理器启动时会自动扫描所有源目录（`official / github / personal / archived / skills`），无需重启服务即可在 UI 中看到新增 skill。

## 更新 Git source

通过统一的 fast-forward-only 安全路径更新所有已登记 Git 源。脏工作树会自动跳过；会影响当前项目或全局已知链接的 breaking 更新会被阻止：

```bash
npm run source -- update-git --project /path/to/project
```

`--project` 是必填项，用于检查目标项目的 `.agents/skills/` 软链接；全局
`~/.agents/skills/` 链接总会一并扫描，`~/.hermes/skills/` 与目标项目的 `.codebuddy/skills/` 也会纳入检查。breaking 更新会分别报告项目、全局、Hermes 和 CodeBuddy
链接；`--allow-breaking` 只授权替换原件，不会自动删除或重新绑定受影响链接，受影响链接可能因此断开。

如果你手动执行了 `git pull`，导致已登记 Git clone 前进但 registry 没有同步，
可以用显式 repair 流程采纳当前状态：

```bash
npm run source -- repair github/<owner>/<repo> --project /path/to/project
npm run source -- repair github/<owner>/<repo> --project /path/to/project --yes
```

repair 不会 pull、覆盖、stash 或 reset 当前 clone；只有干净、位于登记 ref、
远端一致、相对 registry 为 fast-forward 且通过 source 校验的 clone 才会被采纳。
如果会影响当前项目链接，仍需显式加 `--allow-breaking`；dirty clone 只提醒，
不会自动处理。

## 本项目自带的 skills

### skillcaddy-manager

让 Agent（尤其是 Codex）知道如何正确使用 Skillcaddy 本身：

- 列出当前可用的 skill（含来源 / 集合 / 别名 / 路径）
- 启用 / 禁用某个 skill，或对一个 source / collection 批量操作
- 同步 Claude Code 入口
- 更新 GitHub 源的本地克隆
- 健康检查（断链、别名冲突、archvied 误启用）
- 检测冲突并要求用户确认

**安全规则**：只在明确选择的项目、全局 `.agents/skills`、Hermes `~/.hermes/skills` 或项目 CodeBuddy `.codebuddy/skills` 作用域操作；不删中央原件；不接管普通目录或外部链接；Hermes 与 CodeBuddy 只接受 `official`/`github`/`personal`；不动 `archived/` 除非显式点名；任何状态变更前先给 dry-run 摘要。

**触发方式**：`agents/openai.yaml` 设置了 `allow_implicit_invocation: true`，Agent 看到相关请求时会自动加载。

## 启用 / 禁用

**启用**：在选定作用域创建软链接，指向中央库中的 skill 原件。项目作用域还会 best-effort 同步 Claude Code；全局作用域只写入 `~/.agents/skills/`；Hermes 作用域只处理 eligible 来源；CodeBuddy 作用域只把 eligible 来源写入 `<项目>/.codebuddy/skills/`。

```text
<project>/.agents/skills/<alias> -> <skillcaddy>/<source>/<skill>
```

```text
~/.agents/skills/<alias> -> <skillcaddy>/<source>/<skill>
```

**同步 Claude**：为 Claude Code 创建 `.claude/skills/` 入口，每个 skill 软链接指向 `.agents/skills/`。

```text
<project>/.claude/skills/<alias> -> ../../.agents/skills/<alias>
```

**禁用**：删除选定作用域的软链接,不删原件。清理全局链接前会确认目标属于当前 Skillcaddy 原件库；外部链接和普通目录保持只读。

**为什么是两层软链接？**
- `.agents/skills` 是 Agent Skills 标准,Codex / OpenCode / Pi 都能识别
- `.claude/skills` 让 Claude Code 也能使用,且支持单独管理（部分启用/禁用）
- 全局启用明确只面向 Agents，不会写入 `~/.claude/skills`
- 一次启用,多 Agent 共享；禁用不影响原件,安全可靠

## 推荐系统

Skillcaddy 内置推荐系统,帮助用户发现和选择合适的 skills。

### 快速查看推荐

```bash
node skills/skillcaddy-manager/scripts/view-recommendations.cjs onboarding
node skills/skillcaddy-manager/scripts/view-recommendations.cjs scenario new-project
```

### 推荐原则

- **先分析再推荐**: 先看当前库、当前项目和已有 skill
- **平台优先**: 空库时先推荐发现平台,不要固定推某个库
- **场景分流**: mattpocock + lencx 只用于明确开发场景,不是空白默认态
- **重叠审查**: 启用前根据库名、能力清单和功能描述识别可能重复的库
- **全局检测**: 检测全局 skills 目录,建议统一管理

### 空库默认推荐

当用户库里还没有任何 skill 时,默认推荐是:

1. 先看平台入口: `skillsmp`、`skills.sh`
2. 再判断当前需求属于开发、写作、研究还是设计
3. 场景明确后再选 starter 库

### 开发场景 starter

**开发流程黄金组合:**

1. **mattpocock/skills** (工作流套件)
   - Setup: 由 `setup-matt-pocock-skills` 引导项目配置并跟踪就绪状态
   - 包含: TDD、领域建模、调试、实现、质询

2. **lencx/skills** (项目把控)
   - coding-protocol: 防止 AI 误改
   - keel: 架构治理

### 相关脚本

```bash
node skills/skillcaddy-manager/scripts/check-conflicts.cjs <collection-id> --against <installed-id,installed-id>
node skills/skillcaddy-manager/scripts/check-global-skills.cjs
node skills/skillcaddy-manager/scripts/version-manager.cjs check
```

详细文档请查看 [Skillcaddy manager 推荐分支](skills/skillcaddy-manager/references/RECOMMENDATION_GUIDE.md)。


## 测试

```bash
npm test
```

## 链接
灵感来源于公众号作者：[思想原型](https://mp.weixin.qq.com/s/HOj99MT5F4ecSAFkvJfVvQ)

[Linux Do](https://linux.do/)
[浅谈 AI 编程](https://mp.weixin.qq.com/s/f-NIkyxIuA8vjAUDp1bh5w)
[深度思考：架构腐朽 & Loop Engineering](https://mp.weixin.qq.com/s/wINKSDQCroWBvf29h567zA)
[Y-API](https://y-api.bestvirtualgoods.com/i/48CFAS85)
