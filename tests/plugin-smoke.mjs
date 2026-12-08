#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const fail = (message) => {
  console.error(`FAIL ${message}`)
  process.exitCode = 1
}
const pass = (message) => console.log(`PASS ${message}`)
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'))

const rootManifest = readJson('plugin.json')
const codexManifest = readJson('.codex-plugin/plugin.json')
const claudeManifest = readJson('.claude-plugin/plugin.json')
const skillManifest = readFileSync(join(root, 'skills/taboolib-dev-guide/SKILL.md'), 'utf8')
const skillName = skillManifest.match(/^name:\s*(.+)$/m)?.[1]?.trim()

if (rootManifest.name === codexManifest.name && rootManifest.name === claudeManifest.name) {
  pass(`plugin name is consistent: ${rootManifest.name}`)
} else {
  fail('plugin name differs across manifests')
}

if (rootManifest.version === codexManifest.version && rootManifest.version === claudeManifest.version) {
  pass(`plugin version is consistent: ${rootManifest.version}`)
} else {
  fail('plugin version differs across manifests')
}

if (skillName === rootManifest.name) {
  pass(`skill name matches plugin name: ${skillName}`)
} else {
  fail(`skill name mismatch: ${skillName}`)
}

if (`${rootManifest.name}:${skillName}`.length <= 64) {
  pass('plugin:skill identity is within 64 characters')
} else {
  fail('plugin:skill identity exceeds 64 characters')
}

for (const relative of [
  'assets/icon.svg',
  'assets/logo.svg',
  '.devin-plugin/plugin.json',
  'hooks.json',
  'hooks/hooks.json',
  'hooks/codex.json',
  'hooks/run-hook.mjs',
  'mcp.json',
  '.mcp.json',
  '.codex-mcp.json',
  'mcp/taboolib-dev-guide-mcp.mjs',
  'hooks/guard-taboolib.mjs'
]) {
  if (existsSync(join(root, relative)) && statSync(join(root, relative)).isFile()) {
    pass(`file exists: ${relative}`)
  } else {
    fail(`missing file: ${relative}`)
  }
}

const portableMcp = readJson('mcp.json')
const compatMcp = readJson('.mcp.json')
const portableServer = portableMcp.mcpServers?.['taboolib-dev-guide']
const compatServer = compatMcp.mcpServers?.['taboolib-dev-guide']
if (portableServer?.type === 'stdio' && compatServer?.command === portableServer?.command && JSON.stringify(compatServer?.args) === JSON.stringify(portableServer?.args)) {
  pass('portable and compatibility MCP configs agree')
} else {
  fail('MCP configs are missing or inconsistent')
}

if (codexManifest.mcpServers === './.codex-mcp.json' && codexManifest.hooks === './hooks/codex.json') {
  pass('Codex manifest points to MCP and hooks configs')
} else {
  fail('Codex manifest missing mcpServers/hooks paths')
}

const hookConfigs = [readJson('hooks/hooks.json').hooks, readJson('hooks/codex.json').hooks, readJson('hooks.json')]
for (const [index, hooks] of hookConfigs.entries()) {
  for (const event of ['SessionStart', 'PreToolUse', 'PostToolUse']) {
    if (Array.isArray(hooks?.[event]) && hooks[event].length > 0) {
      pass(`hook config ${index + 1} registered: ${event}`)
    } else {
      fail(`hook config ${index + 1} missing: ${event}`)
    }
  }
}

for (const test of ['tests/mcp-smoke.mjs', 'tests/hook-smoke.mjs']) {
  const result = spawnSync(process.execPath, [join(root, test)], { cwd: root, encoding: 'utf8' })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.status === 0) {
    pass(`smoke test passed: ${test}`)
  } else {
    fail(`smoke test failed: ${test}`)
  }
}

if (process.exitCode) {
  console.error('plugin smoke tests failed')
  process.exit(1)
}

console.log('plugin smoke tests passed')
