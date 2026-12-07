#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const hook = join(root, 'hooks', 'guard-taboolib.mjs')
let failures = 0

function runHook(input, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hook], { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`hook exited ${code}: ${stderr}`))
      let json = null
      if (stdout.trim()) {
        try {
          json = JSON.parse(stdout)
        } catch (error) {
          return reject(new Error(`invalid hook JSON: ${stdout}\n${error.message}`))
        }
      }
      resolve({ json, stdout, stderr })
    })
    child.stdin.end(JSON.stringify(input))
  })
}

function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`)
  } else {
    failures += 1
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`)
  }
}

const temp = mkdtempSync(join(tmpdir(), 'taboolib-hook-'))
try {
  writeFileSync(
    join(temp, 'build.gradle.kts'),
    'plugins { id("io.izzel.taboolib") }\ntaboolib { version { taboolib = "6.2.0" } }\n',
    'utf8'
  )

  const session = await runHook({ hook_event_name: 'SessionStart', cwd: temp, source: 'startup' }, temp)
  const sessionContext = session.json?.hookSpecificOutput?.additionalContext || ''
  check('SessionStart detects TabooLib project', sessionContext.includes('Evidence Policy'), sessionContext)

  const nested = join(temp, 'src', 'main', 'kotlin')
  mkdirSync(nested, { recursive: true })
  const nestedSession = await runHook({ hook_event_name: 'SessionStart', cwd: nested, source: 'startup' }, nested)
  const nestedContext = nestedSession.json?.hookSpecificOutput?.additionalContext || ''
  check('SessionStart finds project root from subdirectory', nestedContext.includes('Evidence Policy'), nestedContext)

  const deny = await runHook({
    hook_event_name: 'PreToolUse',
    cwd: root,
    tool_name: 'apply_patch',
    tool_input: {
      command: '*** Begin Patch\n*** Update File: src/main/kotlin/Foo.kt\n@@\n+class Foo : JavaPlugin()\n*** End Patch\n'
    }
  })
  check(
    'PreToolUse blocks JavaPlugin',
    deny.json?.hookSpecificOutput?.permissionDecision === 'deny',
    deny.stdout
  )

  const clean = await runHook({
    hook_event_name: 'PreToolUse',
    cwd: root,
    tool_name: 'apply_patch',
    tool_input: {
      command: '*** Begin Patch\n*** Update File: src/main/kotlin/Foo.kt\n@@\n+object Foo : Plugin()\n*** End Patch\n'
    }
  })
  check('PreToolUse allows normal Kotlin', clean.stdout.trim() === '', clean.stdout)

  const post = await runHook({
    hook_event_name: 'PostToolUse',
    cwd: root,
    tool_name: 'apply_patch',
    tool_input: {
      command:
        '*** Begin Patch\n*** Update File: src/main/kotlin/Foo.kt\n@@\n+import taboolib.common.platform.Plugin\n*** End Patch\n'
    }
  })
  const postContext = post.json?.hookSpecificOutput?.additionalContext || ''
  check('PostToolUse suggests delivery checks', postContext.includes('taboolib_qa_scan'), postContext)
} finally {
  rmSync(temp, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`${failures} hook smoke test(s) failed`)
  process.exit(1)
}
console.log('hook smoke tests passed')
