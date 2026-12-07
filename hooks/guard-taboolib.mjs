#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const GUIDE_ROOT = 'skills/taboolib-dev-guide'

function output(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n')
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
  const command = typeof input.command === 'string' ? input.command : ''

  if (command.includes('*** Begin Patch') || command.split(/\r?\n/).some((line) => /^\+\s*/.test(line))) {
    return command
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .map((line) => line.slice(1))
      .join('\n')
  }

  const parts = []
  if (typeof input.content === 'string') parts.push(input.content)
  if (typeof input.new_string === 'string') parts.push(input.new_string)
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      if (edit && typeof edit.new_string === 'string') parts.push(edit.new_string)
    }
  }
  return parts.join('\n')
}

function extractFilePath(toolInput) {
  const input = toolInput || {}
  if (typeof input.file_path === 'string' && input.file_path) return input.file_path
  if (typeof input.path === 'string' && input.path) return input.path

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
    warnings.push('submitAsync 内疑似直接写 Bukkit 对象：Bukkit API 写操作必须回主线程。')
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
  if (!isTabooLibProject(input.cwd)) return
  output({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext:
        '检测到 TabooLib 项目。使用 `taboolib-dev-guide`：生成/修改代码前先读 `SKILL.md` 的 Evidence Policy，' +
        '核对用户项目与本地 TabooLib 源码中的 API；用户项目优先，无法验证时明确标注 unverified。'
    }
  })
}

function preToolUse(input) {
  const text = extractAddedText(input.tool_input)
  if (!text.trim()) return

  const hard = detectHardIssues(text)
  if (hard.length > 0) {
    output({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: hard.join('\n')
      }
    })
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
  const filePath = extractFilePath(input.tool_input)
  const text = extractAddedText(input.tool_input)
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
  const event = input.hook_event_name

  if (event === 'SessionStart') sessionStart(input)
  else if (event === 'PreToolUse') preToolUse(input)
  else if (event === 'PostToolUse') postToolUse(input)
}

main().catch((error) => {
  process.stderr.write(`[taboolib-guard] ${error && error.message ? error.message : String(error)}\n`)
  process.exit(0)
})
