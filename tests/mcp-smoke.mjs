#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const serverFile = join(pluginRoot, 'mcp', 'taboolib-dev-guide-mcp.mjs')
const child = spawn(process.execPath, [serverFile], { stdio: ['pipe', 'pipe', 'pipe'] })
const pending = new Map()
let nextId = 1

createInterface({ input: child.stdout }).on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch (error) {
    console.error(`invalid server output: ${line}`)
    return
  }
  if (message.id === undefined) return
  const waiter = pending.get(message.id)
  if (!waiter) return
  pending.delete(message.id)
  if (message.error) waiter.reject(new Error(message.error.message || 'server error'))
  else waiter.resolve(message.result)
})

child.stderr.on('data', (chunk) => {
  const text = String(chunk).trim()
  if (text) console.error(`[server] ${text}`)
})

function request(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`timeout: ${method}`))
    }, 5000)
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      }
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}

async function callText(name, args = {}) {
  const result = await request('tools/call', { name, arguments: args })
  if (result?.isError) throw new Error(`${name} failed: ${result.content?.[0]?.text || 'unknown error'}`)
  return result.content[0].text
}

async function callJson(name, args = {}) {
  return JSON.parse(await callText(name, args))
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const init = await request('initialize', { protocolVersion: '2024-11-05' })
  assert(init.serverInfo?.name === 'taboolib-dev-guide', 'initialize server name')

  const tools = await request('tools/list')
  const names = new Set(tools.tools.map((tool) => tool.name))
  for (const name of ['taboolib_guide_list', 'taboolib_guide_read', 'taboolib_guide_search', 'taboolib_guide_check_snippet', 'taboolib_guide_inspect_project']) {
    assert(names.has(name), `missing tool: ${name}`)
  }

  const listing = await callJson('taboolib_guide_list')
  assert(listing.collections.cards.includes('00_index.md'), 'cards listing')
  assert(listing.counts.examples > 0, 'examples listing')

  const index = await callText('taboolib_guide_read', { collection: 'cards', name: '00_index.md' })
  assert(index.includes('Card Index'), 'read card index')

  const search = await callJson('taboolib_guide_search', { query: 'lifecycle', limit: 3 })
  assert(search.results.length > 0, 'search lifecycle')

  const traversal = await request('tools/call', { name: 'taboolib_guide_read', arguments: { collection: 'cards', name: '../../plugin.json' } })
  assert(traversal.isError === true, 'path traversal must be rejected')

  const snippet = await callJson('taboolib_guide_check_snippet', {
    code: 'object BadPlugin : JavaPlugin() {\n  override fun onEnable() {}\n}'
  })
  assert(snippet.findings.some((finding) => finding.ruleId === 'TBL-PLUGIN-JAVAPLUGIN' && finding.severity === 'ERROR'), 'JavaPlugin finding')
  assert(snippet.findings.some((finding) => finding.ruleId === 'TBL-LIFECYCLE-ONENABLE'), 'onEnable finding')

  const temporary = mkdtempSync(join(tmpdir(), 'taboolib-dev-guide-'))
  try {
    writeFileSync(join(temporary, 'build.gradle.kts'), 'plugins { id("io.izzel.taboolib") version "2.0.11" }\ntaboolib { version { taboolib = "6.2.0" } }\ndependencies { taboo("platform-bukkit"); taboo("database-ioc") }\n')
    const project = await callJson('taboolib_guide_inspect_project', { projectDir: temporary })
    assert(project.taboolib.detected === true, 'project detection')
    assert(project.taboolib.version === '6.2.0', `project version: ${project.taboolib.version}`)
    assert(project.taboolib.modules.includes('platform-bukkit'), 'project modules')
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }

  console.log('MCP smoke test passed')
}

main()
  .catch((error) => {
    console.error(error.stack || error.message)
    process.exitCode = 1
  })
  .finally(() => {
    child.stdin.end()
    child.kill()
  })
