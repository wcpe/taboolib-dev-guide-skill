#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const GUIDE_ROOT = 'skills/taboolib-dev-guide'
const WRITE_TOOLS = /^(apply_patch|Edit|Write|MultiEdit|edit|write|str_replace_editor|replace)$/i

function output(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n')
}

function hostName() {
  const index = process.argv.indexOf('--host')
  return (index >= 0 ? process.argv[index + 1] : '') || process.env.AGENT_HOOK_HOST || ''
}

function eventName(input) {
  return String(input.hook_event_name || input.hookEventName || input.event_name || input.event || '')
}

function toolName(input) {
  return String(input.tool_name || input.toolName || input.toolCall?.name || input.tool?.name || '')
}

function toolInputOf(input) {
  return input.tool_input || input.toolInput || input.toolCall?.args || input.tool?.input || {}
}

function projectCwd(input) {
  const candidates = [
    input.cwd,
    input.project_dir,
    input.projectDir,
    input.workspacePaths?.[0],
    process.env.DEVIN_PROJECT_DIR,
    process.env.CLAUDE_PROJECT_DIR,
    process.env.CODEX_PROJECT_DIR
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() && existsSync(candidate)) return resolve(candidate)
  }
  return process.cwd()
}

function readInput() {
  return new Promise((resolve, reject) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => {
      raw += chunk
    })
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'))
      } catch (error) {
        reject(error)
      }
    })
    process.stdin.on('error', reject)
  })
}

function readProjectFiles(cwd) {
  if (!cwd || !existsSync(cwd)) return []
  let current = resolve(cwd)
  for (let depth = 0; depth < 6; depth += 1) {
    const paths = ['build.gradle.kts', 'settings.gradle.kts', 'gradle.properties']
      .map((name) => join(current, name))
      .filter((path) => existsSync(path))
    if (paths.length > 0) {
      return paths.map((path) => {
        try {
          return readFileSync(path, 'utf8')
        } catch {
          return ''
        }
      })
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return []
}

function isTabooLibProject(cwd) {
  return readProjectFiles(cwd).some((text) => /taboolib/i.test(text))
}

function extractAddedText(toolInput) {
  const input = toolInput || {}
  const command = Array.isArray(input.command)
    ? input.command.join('\n')
    : typeof input.command === 'string'
      ? input.command
      : ''
  const patch = [input.patch, input.diff, input.input, command].find(
    (value) => typeof value === 'string' && value.includes('*** Begin Patch')
  )
  const patchText = patch || (command.split(/\r?\n/).some((line) => /^\+\s*/.test(line)) ? command : '')

  if (patchText) {
    return patchText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .map((line) => line.slice(1))
      .join('\n')
  }

  const parts = []
  for (const key of ['content', 'new_string', 'newString', 'new_str', 'newText', 'new_text', 'new_source', 'file_text']) {
    if (typeof input[key] === 'string') parts.push(input[key])
  }
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      if (!edit || typeof edit !== 'object') continue
      for (const key of ['new_string', 'newString', 'new_str', 'newText', 'new_text', 'new_source', 'content', 'file_text']) {
        if (typeof edit[key] === 'string') {
          parts.push(edit[key])
          break
        }
      }
    }
  }
  return parts.join('\n')
}

function extractFilePath(toolInput) {
  const input = toolInput || {}
  for (const key of ['file_path', 'filePath', 'path', 'filename', 'file', 'target_file']) {
    if (typeof input[key] === 'string' && input[key]) return input[key]
  }
  if (Array.isArray(input.edits)) {
    const edit = input.edits.find((item) => item && typeof item === 'object')
    if (edit) {
      for (const key of ['file_path', 'filePath', 'path', 'filename', 'file', 'target_file']) {
        if (typeof edit[key] === 'string' && edit[key]) return edit[key]
      }
    }
  }

  const command = typeof input.command === 'string' ? input.command : ''
  const match = command.match(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/m)
  return match ? match[1].trim() : ''
}

function stripComments(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim()
      return trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*')
    })
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

function detectHardIssues(text) {
  const code = stripComments(text)
  const issues = []

  if (/(?:class|object)\s+\w+[^\n]*:\s*JavaPlugin\s*\(/.test(code) || /extends\s+JavaPlugin\b/.test(code)) {
    issues.push(
      '检测到插件主类继承 JavaPlugin。TabooLib 插件应使用 Kotlin `object` + `@Awake(LifeCycle.ENABLE/DISABLE)`，' +
        `不要直接继承 JavaPlugin。请参考 ${GUIDE_ROOT}/cards/02_lifecycle.md。`
    )
  }

  return issues
}

function detectWarnings(text) {
  const code = stripComments(text)
  const warnings = []

  if (/override\s+fun\s+on(?:Enable|Disable)\s*\(/.test(code)) {
    warnings.push('检测到 onEnable/onDisable 覆盖：允许，但不要与 `@Awake(LifeCycle.ENABLE/DISABLE)` 对同一阶段重复初始化。')
  }

  if (/execute\s*<[^>]+>\s*\{[\s\S]{0,800}?(?:database\.|easyQuery\.|redis|http|readText\s*\(|File\s*\()/.test(code)) {
    warnings.push('命令 execute 内疑似直接做 DB/Redis/HTTP/文件 IO：命令只做解析与校验，业务与 IO 交给 async service。')
  }

  if (/submitAsync\s*\{[\s\S]{0,800}?\b(?:player|inventory|world|entity)\.(?:send|set|add|remove|open|close|teleport|spawn)/i.test(code)) {
    warnings.push('submitAsync 内疑似直接写 Bukkit 对象：Bukkit API 写操作必须回实体归属车道（Paper: 主线程；Folia: submitEntityOwned）。')
  }

  if (/isPrimaryThread[\s\S]{0,160}?\b(?:player|entity|world|location|block)\.(?:teleport|sendMessage|set|add|remove|spawn|getBlockAt)/i.test(code)) {
    warnings.push('Folia: `isPrimaryThread` 只表示当前是某个 tick 线程，不代表拥有实体/位置；实体/方块操作请用 `submitEntityOwned` / `submitLocationOwned`。')
  }

  if (/\bsubmit\s*\{[\s\S]{0,240}?\b(?:player|inventory|world|entity)\.(?:sendMessage|teleport|setHealth|setGameMode|give|openInventory|closeInventory|kick|set|add|remove|clear|updateInventory|spawn)/i.test(code)) {
    warnings.push('Folia: 普通 `submit` 进入全局区域车道，不拥有实体/世界状态；实体/方块写操作用 `submitEntityOwned` / `submitLocationOwned`。')
  }

  if (/org\.bukkit\.Material(?:\.|\b)/.test(code)) {
    warnings.push('检测到直接使用 org.bukkit.Material：优先使用 XMaterial 保持跨版本兼容。')
  }

  if (/\b(?:info|warning|severe)\s*\(\s*"\[[^\]]+\]/.test(code)) {
    warnings.push('日志消息疑似手动拼接 `[Plugin]` 前缀：TabooLib 会自动添加前缀，不要重复拼接。')
  }

  return warnings
}

function sessionStart(input) {
  if (!isTabooLibProject(projectCwd(input))) return
  output({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        '检测到 TabooLib 项目。使用 `taboolib-dev-guide`：生成/修改代码前先读 `SKILL.md` 的 Evidence Policy，' +
        '核对用户项目与本地 TabooLib 源码中的 API；用户项目优先，无法验证时明确标注 unverified。'
    }
  })
}

function deny(reason, host) {
  const payload = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason
    }
  }
  if (host === 'devin') {
    payload.decision = 'block'
    payload.reason = reason
    process.exitCode = 2
  }
  output(payload)
}

function preToolUse(input, host) {
  const tool = toolName(input)
  if (tool && !WRITE_TOOLS.test(tool)) return

  const text = extractAddedText(toolInputOf(input))
  if (!text.trim()) return

  const hard = detectHardIssues(text)
  if (hard.length > 0) {
    deny(hard.join('\n'), host)
    return
  }

  const warnings = detectWarnings(text)
  if (warnings.length > 0) {
    output({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: warnings.join('\n')
      }
    })
  }
}

function postToolUse(input) {
  const tool = toolName(input)
  if (tool && !WRITE_TOOLS.test(tool)) return

  const toolInput = toolInputOf(input)
  const filePath = extractFilePath(toolInput)
  const text = extractAddedText(toolInput)
  const isKotlin = /\.kt(?:\b|$)/.test(filePath)
  const looksLikeTabooLib = /taboolib/i.test(text) || /[\\/]src[\\/]main[\\/]kotlin[\\/]/.test(filePath)
  if (!isKotlin || !looksLikeTabooLib) return

  output({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext:
        '已修改 TabooLib Kotlin 代码。交付前运行 `taboolib_qa_scan`（若已安装 MCP），' +
        `并按 ${GUIDE_ROOT}/tests/compile_checklist.md 验证编译、线程与生命周期。`
    }
  })
}

async function main() {
  const input = await readInput()
  if (!input || typeof input !== 'object') return

  const host = hostName()
  if (host === 'claude' && process.env.DEVIN_PLUGIN_ROOT) return

  const event = eventName(input)

  if (event === 'SessionStart') sessionStart(input)
  else if (event === 'PreToolUse') preToolUse(input, host)
  else if (event === 'PostToolUse') postToolUse(input)
}

main().catch((error) => {
  process.stderr.write(`[taboolib-guard] ${error && error.message ? error.message : String(error)}\n`)
  process.exit(0)
})
