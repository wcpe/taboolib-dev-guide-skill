#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(scriptDir, '..')
const projectDir =
  process.env.DEVIN_PROJECT_DIR ||
  process.env.CLAUDE_PROJECT_DIR ||
  process.env.CODEX_PROJECT_DIR ||
  ''

function findNode() {
  if (process.execPath && existsSync(process.execPath)) return process.execPath
  for (const candidate of [
    process.env.NVM_BIN && join(process.env.NVM_BIN, 'node'),
    process.env.HOME && join(process.env.HOME, '.volta', 'bin', 'node'),
    '/usr/local/bin/node',
    '/opt/homebrew/bin/node',
    '/usr/bin/node'
  ].filter(Boolean)) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function main() {
  const args = process.argv.slice(2)
  let host = ''
  if (args[0] === '--host') {
    host = args[1] || ''
    args.splice(0, 2)
  }

  if (host === 'claude' && process.env.DEVIN_PLUGIN_ROOT) return 0

  const targetName = args[0]
  if (!targetName) return 0

  const target = resolve(scriptDir, targetName)
  const rel = relative(scriptDir, target)
  if (isAbsolute(rel) || rel.startsWith('..') || !existsSync(target) || !statSync(target).isFile()) return 0

  const node = findNode()
  if (!node) return 0

  const child = spawn(node, [target], {
    cwd: projectDir && existsSync(projectDir) ? projectDir : process.cwd(),
    stdio: 'inherit',
    env: { ...process.env, AGENT_HOOK_HOST: host || process.env.AGENT_HOOK_HOST || '' },
    windowsHide: true
  })

  const timer = setTimeout(() => {
    try {
      child.kill()
    } catch {}
    process.exit(0)
  }, 15000)
  timer.unref()

  child.on('exit', (code, signal) => {
    clearTimeout(timer)
    process.exit(signal ? 0 : code === 2 ? 2 : 0)
  })
  child.on('error', () => process.exit(0))
  return null
}

try {
  const result = main()
  if (typeof result === 'number') process.exit(result)
} catch {
  process.exit(0)
}
