import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'))
const tools = ['apply_patch', 'Edit', 'Write', 'MultiEdit', 'edit', 'write', 'str_replace_editor', 'replace']

test('root, Codex, Claude and Devin manifests stay aligned', () => {
  const rootManifest = readJson('plugin.json')
  const codex = readJson('.codex-plugin/plugin.json')
  const claude = readJson('.claude-plugin/plugin.json')
  const devin = readJson('.devin-plugin/plugin.json')

  for (const manifest of [codex, claude, devin]) {
    assert.equal(manifest.name, rootManifest.name)
    assert.equal(manifest.version, rootManifest.version)
    assert.equal(manifest.description, rootManifest.description)
    assert.deepEqual(manifest.author, rootManifest.author)
    assert.equal(manifest.homepage, rootManifest.homepage)
    assert.equal(manifest.repository, rootManifest.repository)
    assert.equal(manifest.license, rootManifest.license)
    assert.deepEqual(manifest.keywords, rootManifest.keywords)
  }

  assert.equal(codex.skills, './skills/')
  assert.equal(codex.mcpServers, './.codex-mcp.json')
  assert.equal(codex.hooks, './hooks/codex.json')
  assert.equal(claude.hooks, './hooks/hooks.json')
  assert.equal(devin.hooks, './hooks.json')
  assert.deepEqual(devin.mcpServers['taboolib-dev-guide'], {
    command: 'node',
    args: ['mcp/taboolib-dev-guide-mcp.mjs'],
    cwd: '.'
  })
})

test('hook and MCP paths exist and use the cross-host launcher', () => {
  for (const relative of [
    '.codex-mcp.json',
    '.devin-plugin/plugin.json',
    'hooks.json',
    'hooks/codex.json',
    'hooks/hooks.json',
    'hooks/run-hook.mjs',
    'hooks/guard-taboolib.mjs',
    '.mcp.json',
    'mcp.json',
    'mcp/taboolib-dev-guide-mcp.mjs'
  ]) {
    assert.equal(existsSync(join(root, relative)), true, `missing ${relative}`)
  }

  const claudeHooks = readJson('hooks/hooks.json').hooks
  const codexHooks = readJson('hooks/codex.json').hooks
  const devinHooks = readJson('hooks.json')
  for (const group of [claudeHooks, codexHooks, devinHooks]) {
    for (const event of ['SessionStart', 'PreToolUse', 'PostToolUse']) {
      assert.ok(Array.isArray(group[event]), `missing hook event ${event}`)
      assert.match(group[event][0].hooks[0].command, /run-hook\.mjs/)
    }
    for (const event of ['PreToolUse', 'PostToolUse']) {
      const matcher = group[event][0].matcher.split('|')
      for (const tool of tools) assert.ok(matcher.includes(tool), `missing matcher ${tool}`)
    }
  }

  assert.match(claudeHooks.PreToolUse[0].hooks[0].command, /--host claude/)
  assert.match(codexHooks.PreToolUse[0].hooks[0].command, /--host codex/)
  assert.match(devinHooks.PreToolUse[0].hooks[0].command, /DEVIN_PLUGIN_ROOT.*--host devin/)
})

test('portable, legacy, Codex and Devin MCP configs agree', () => {
  const portable = readJson('mcp.json').mcpServers['taboolib-dev-guide']
  const legacy = readJson('.mcp.json').mcpServers['taboolib-dev-guide']
  const codex = readJson('.codex-mcp.json').mcpServers['taboolib-dev-guide']
  const devin = readJson('.devin-plugin/plugin.json').mcpServers['taboolib-dev-guide']
  const normalize = (value) => value.replace(/^\.\//, '')

  assert.deepEqual(codex, legacy)
  assert.equal(codex.cwd, '.')
  assert.equal(devin.cwd, '.')
  assert.equal(normalize(codex.args[0]), normalize(portable.args[0]))
  assert.equal(normalize(devin.args[0]), normalize(portable.args[0]))
  assert.equal(codex.command, portable.command)
  assert.equal(devin.command, portable.command)
})
