import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const launcher = join(root, 'hooks', 'run-hook.mjs')

function cleanEnv(extra = {}) {
  const env = { ...process.env }
  delete env.DEVIN_PLUGIN_ROOT
  delete env.AGENT_HOOK_HOST
  return { ...env, ...extra }
}

function runHook(input, { host = 'codex', env = {} } = {}) {
  return spawnSync(process.execPath, [launcher, '--host', host, 'guard-taboolib.mjs'], {
    cwd: root,
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    timeout: 10000,
    env: cleanEnv(env)
  })
}

function hookJson(result) {
  return result.stdout.trim() ? JSON.parse(result.stdout) : null
}

function projectFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'taboolib-dev-guide-hook-'))
  writeFileSync(
    join(dir, 'build.gradle.kts'),
    'plugins { id("io.izzel.taboolib") }\ntaboolib { version { taboolib = "6.2.0" } }\n',
    'utf8'
  )
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('SessionStart detects TabooLib across host event shapes and fails open', (t) => {
  const cwd = projectFixture(t)
  const codex = runHook({ hook_event_name: 'SessionStart', cwd })
  assert.equal(codex.status, 0, codex.stderr)
  assert.match(hookJson(codex).hookSpecificOutput.additionalContext, /Evidence Policy/)

  const devin = runHook({ event: 'SessionStart', projectDir: cwd }, { host: 'devin' })
  assert.equal(devin.status, 0, devin.stderr)
  assert.match(hookJson(devin).hookSpecificOutput.additionalContext, /Evidence Policy/)

  const broken = runHook('{bad json')
  assert.equal(broken.status, 0)
  assert.equal(broken.stdout.trim(), '')
})

test('PreToolUse blocks JavaPlugin for every supported edit tool', (t) => {
  const cwd = projectFixture(t)
  const patch =
    '*** Begin Patch\n*** Update File: src/main/kotlin/Foo.kt\n@@\n+' +
    'class Foo : JavaPlugin()\n*** End Patch\n'
  const cases = [
    { tool: 'apply_patch', input: { command: patch } },
    { tool: 'Edit', input: { file_path: 'src/main/kotlin/Foo.kt', new_string: 'class Foo : JavaPlugin()' } },
    { tool: 'Write', input: { file_path: 'src/main/kotlin/Foo.kt', content: 'class Foo : JavaPlugin()' } },
    {
      tool: 'MultiEdit',
      input: { file_path: 'src/main/kotlin/Foo.kt', edits: [{ new_string: 'class Foo : JavaPlugin()' }] }
    },
    { tool: 'edit', input: { path: 'src/main/kotlin/Foo.kt', new_str: 'class Foo : JavaPlugin()' } },
    { tool: 'write', input: { path: 'src/main/kotlin/Foo.kt', content: 'class Foo : JavaPlugin()' } },
    {
      tool: 'str_replace_editor',
      input: { path: 'src/main/kotlin/Foo.kt', new_str: 'class Foo : JavaPlugin()' },
      host: 'devin'
    },
    { tool: 'replace', input: { path: 'src/main/kotlin/Foo.kt', new_text: 'class Foo : JavaPlugin()' } }
  ]

  for (const item of cases) {
    const result = runHook(
      {
        hook_event_name: 'PreToolUse',
        cwd,
        tool_name: item.tool,
        tool_input: item.input
      },
      { host: item.host || 'codex' }
    )
    assert.equal(result.status, item.host === 'devin' ? 2 : 0, `${item.tool}: ${result.stderr}`)
    const json = hookJson(result)
    assert.equal(json.hookSpecificOutput.permissionDecision, 'deny', item.tool)
    if (item.host === 'devin') {
      assert.equal(json.decision, 'block')
      assert.match(json.reason, /JavaPlugin/)
    }
  }
})

test('PreToolUse keeps soft reminders and PostToolUse keeps delivery reminder', (t) => {
  const cwd = projectFixture(t)
  const warning = runHook({
    hook_event_name: 'PreToolUse',
    cwd,
    tool_name: 'Edit',
    tool_input: {
      file_path: 'src/main/kotlin/Foo.kt',
      new_string: 'val material = org.bukkit.Material.STONE'
    }
  })
  assert.equal(warning.status, 0, warning.stderr)
  const warningJson = hookJson(warning)
  assert.equal(warningJson.hookSpecificOutput.permissionDecision, undefined)
  assert.match(warningJson.hookSpecificOutput.additionalContext, /XMaterial/)

  const post = runHook({
    hook_event_name: 'PostToolUse',
    cwd,
    tool_name: 'edit',
    tool_input: {
      path: 'src/main/kotlin/Foo.kt',
      new_str: 'import taboolib.common.platform.Plugin\nobject Foo : Plugin()'
    }
  })
  assert.equal(post.status, 0, post.stderr)
  assert.match(hookJson(post).hookSpecificOutput.additionalContext, /taboolib_qa_scan/)
})

test('PreToolUse warns on Folia ownership mistakes', (t) => {
  const cwd = projectFixture(t)
  const primary = runHook({
    hook_event_name: 'PreToolUse',
    cwd,
    tool_name: 'Edit',
    tool_input: {
      file_path: 'src/main/kotlin/Foo.kt',
      new_string: 'if (isPrimaryThread) { player.teleport(target) }'
    }
  })
  assert.equal(primary.status, 0, primary.stderr)
  assert.match(hookJson(primary).hookSpecificOutput.additionalContext, /isPrimaryThread/)

  const global = runHook({
    hook_event_name: 'PreToolUse',
    cwd,
    tool_name: 'Edit',
    tool_input: {
      file_path: 'src/main/kotlin/Foo.kt',
      new_string: 'submit { player.teleport(target) }'
    }
  })
  assert.equal(global.status, 0, global.stderr)
  assert.match(hookJson(global).hookSpecificOutput.additionalContext, /全局区域车道/)
})

test('Claude hook is skipped under Devin and missing targets fail open', (t) => {
  const cwd = projectFixture(t)
  const skipped = runHook(
    {
      hook_event_name: 'PreToolUse',
      cwd,
      tool_name: 'Edit',
      tool_input: { file_path: 'src/main/kotlin/Foo.kt', new_string: 'class Foo : JavaPlugin()' }
    },
    { host: 'claude', env: { DEVIN_PLUGIN_ROOT: root } }
  )
  assert.equal(skipped.status, 0)
  assert.equal(skipped.stdout.trim(), '')

  const missing = spawnSync(process.execPath, [launcher, '--host', 'codex', 'missing-hook.mjs'], {
    cwd: root,
    input: '{}',
    encoding: 'utf8',
    timeout: 10000,
    env: cleanEnv()
  })
  assert.equal(missing.status, 0)
  assert.equal(missing.stdout.trim(), '')
})
