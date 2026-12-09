# TabooLib 开发指南

这是 `taboolib-dev-guide` 插件的源码仓库。插件本体位于仓库根，Skill 正文位于 `skills/taboolib-dev-guide/`，并附带只读 MCP Server 与 Claude Code / Codex / Devin Hooks。

面向 LLM 的 TabooLib Minecraft 插件开发手册。当用户基于 TabooLib 开发 Bukkit / Paper / Folia 插件时，AI 加载本 skill 后会按 `SKILL.md` 的路由规则匹配关键字（命令、配置、IoC、监听器、调度器、Folia 线程归属、生命周期、数据库、箱子菜单、排错等），加载对应的 cards / recipes / examples / api-map，生成最小可编译代码。

## 目录结构

```text
.
├── plugin.json                         # 插件清单
├── .codex-plugin/plugin.json           # Codex 兼容清单
├── .claude-plugin/plugin.json          # Claude Code 兼容清单
├── .devin-plugin/plugin.json           # Devin 兼容清单（内联 MCP）
├── assets/                             # 插件图标
├── mcp/                                # 只读 MCP Server
├── mcp.json                            # portable MCP 配置
├── .mcp.json                           # Claude Code / 旧版兼容 MCP 配置
├── .codex-mcp.json                     # Codex MCP 配置
├── hooks.json                          # Devin Hook 配置
├── hooks/
│   ├── hooks.json                      # Claude Code Hook 配置
│   ├── codex.json                      # Codex Hook 配置
│   ├── run-hook.mjs                    # 跨宿主启动器
│   └── guard-taboolib.mjs              # 规则护栏
├── tests/                              # 插件烟测
├── package.json
└── skills/
    └── taboolib-dev-guide/
        ├── SKILL.md
        ├── agents/openai.yaml
        ├── cards/
        ├── recipes/
        ├── examples/
        ├── api-map/
        └── tests/
```

## 插件能力

### MCP Server

`mcp/taboolib-dev-guide-mcp.mjs` 是零依赖 Node.js stdio server，提供只读工具：

- `taboolib_guide_list`：列出知识卡、配方、示例、API map 与检查清单。
- `taboolib_guide_read`：读取单个指南文件，带路径穿越防护。
- `taboolib_guide_search`：按关键字搜索指南，返回文件、行号与摘要。
- `taboolib_guide_check_snippet`：检查 Kotlin 片段中的 TabooLib 反模式。
- `taboolib_guide_inspect_project`：只读识别项目的 TabooLib/Kotlin 版本与模块。

Folia 线程归属、全局/实体/位置车道与多区域验收见 skills/taboolib-dev-guide/cards/15_folia_threading.md。

### Hooks

- `SessionStart`：检测到 TabooLib 项目时注入 Evidence Policy 提醒。
- `PreToolUse`：硬拦截 `JavaPlugin` 继承，软提醒生命周期覆盖、主线程 IO、异步 Bukkit 写、Folia 归属误用、直接 `Material` 和日志前缀拼接。
- `PostToolUse`：修改 TabooLib Kotlin 代码后提醒运行 QA 与编译检查。
- 三端 matcher 统一覆盖 `apply_patch` / `Edit` / `Write` / `MultiEdit` / `edit` / `write` / `str_replace_editor` / `replace`；Devin 硬拦额外返回 `decision: block` 与退出码 2。
- 所有 Hook 经 `hooks/run-hook.mjs` 启动；输入异常、找不到 Node 或目标脚本时静默放行（fail-open）。

插件安装后，Codex 会在 `/hooks` 中要求审核并信任 Hooks；Claude Code / Devin 更新 Hook 脚本后需要新开会话使其重新加载。运行 MCP/Hooks 需要本机有 Node.js 18+。

## 安装

仓库根同时包含根 `plugin.json`、`.codex-plugin/plugin.json`、`.claude-plugin/plugin.json` 与 `.devin-plugin/plugin.json`，可分别通过 Codex / Claude Code / Devin 插件入口安装。Devin 使用 `.devin-plugin/plugin.json` 加载技能和内联 MCP，并通过根目录 `hooks.json` 启用护栏。也可以将 `skills/taboolib-dev-guide/` 直接放入本地 skills 目录：

```powershell
Copy-Item -Recurse `
  .\skills\taboolib-dev-guide `
  "$env:USERPROFILE\.agents\skills\taboolib-dev-guide"
```

## 测试

```powershell
node --test .\tests\manifests.test.mjs .\tests\hooks.test.mjs .\tests\mcp.test.mjs .\tests\guide.test.mjs
node .\tests\plugin-smoke.mjs
```

第一条命令校验四端清单与路径一致性、Hook smoke、MCP initialize / tools list、Folia 卡索引与上游证据行号；第二条保留原有扩展烟测。

## 配置：本地源码与 Wiki 路径（可选）

本 skill 可以选择性地引用本地的 TabooLib 源码与 Wiki 做交叉验证。是否启用由用户在自己项目根目录的 `AGENTS.md`（或 `CLAUDE.md`）中声明：

- **声明了路径** → AI 会在生成代码前去对应目录查源码 / Wiki，校验 API 真实存在。
- **没有声明** → AI 直接使用 skill 内置的 cards / recipes / api-map 作为知识来源，不会向用户追问。

### 配置示例

在项目根目录的 `AGENTS.md` 中加入一节：

```markdown
## TabooLib 本地资源路径
- TabooLib 源码: D:\path\to\taboolib
- TabooLib Wiki: D:\path\to\taboowiki
```

要点：

- 标题必须是 **`TabooLib 本地资源路径`**，AI 通过这个标题定位配置块。
- 键名固定为 **`TabooLib 源码`** 和 **`TabooLib Wiki`**，AI 通过键名提取路径。
- 两项都是可选的，单独配一项也可以；未配置的那一项 AI 会自动跳过。

### 占位符说明

skill 文档里出现的 `<TABOOLIB_SOURCE_DIR>` / `<TABOOLIB_WIKI_DIR>` 是**字面占位符**，不会被任何机制自动替换。它们仅用于在文档中标注"此处指代用户配置的本地路径"，AI 读到时按上面的检测规则解析。
