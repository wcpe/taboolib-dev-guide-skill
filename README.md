# TabooLib 开发指南

这是 `taboolib-dev-guide` 插件的源码仓库。插件本体位于仓库根，Skill 正文位于 `skills/taboolib-dev-guide/`，并附带只读 MCP Server 与 Codex Hooks。

面向 LLM 的 TabooLib Minecraft 插件开发手册。当用户基于 TabooLib 开发 Bukkit / Paper 插件时，AI 加载本 skill 后会按 `SKILL.md` 的路由规则匹配关键字（命令、配置、IoC、监听器、调度器、生命周期、数据库、箱子菜单、排错等），加载对应的 cards / recipes / examples / api-map，生成最小可编译代码。

## 目录结构

```text
.
├── plugin.json                         # 插件清单
├── .codex-plugin/plugin.json           # Codex 兼容清单
├── .claude-plugin/plugin.json          # Claude Code 兼容清单
├── assets/                             # 插件图标
├── mcp/                                # 只读 MCP Server
├── mcp.json                            # portable MCP 配置
├── .mcp.json                           # Codex 兼容 MCP 配置
├── hooks/                              # Codex Hooks 与规则护栏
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

### Hooks

- `SessionStart`：检测到 TabooLib 项目时注入 Evidence Policy 提醒。
- `PreToolUse`：硬拦截 `JavaPlugin` 继承，软提醒生命周期覆盖、主线程 IO、异步 Bukkit 写、直接 `Material` 和日志前缀拼接。
- `PostToolUse`：修改 TabooLib Kotlin 代码后提醒运行 QA 与编译检查。

插件安装后，Codex 会在 `/hooks` 中要求审核并信任 Hooks；更新 Hook 脚本后需要重新审核。运行 MCP/Hooks 需要本机有 Node.js 18+。

## 安装

仓库根同时包含 `.codex-plugin/plugin.json` 与 `.claude-plugin/plugin.json`，可分别通过 Codex / Claude Code 插件市场安装；也可以将 `skills/taboolib-dev-guide/` 直接放入本地 skills 目录：

```powershell
Copy-Item -Recurse `
  .\skills\taboolib-dev-guide `
  "$env:USERPROFILE\.agents\skills\taboolib-dev-guide"
```

## 测试

```powershell
node .\tests\plugin-smoke.mjs
```

该命令会校验插件清单、MCP Server、Hooks 与 Skill 基础结构。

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
