import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const readJson = (relative) => JSON.parse(readFileSync(join(root, relative), 'utf8'))
const normalize = (value) => value.replace(/^\.\//, '')
const codexServer = readJson('.codex-mcp.json').mcpServers['taboolib-dev-guide']
const devinServer = readJson('.devin-plugin/plugin.json').mcpServers['taboolib-dev-guide']
const serverFile = join(root, normalize(codexServer.args[0]))

function startServer() {
  const child = spawn(process.execPath, [serverFile], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const pending = new Map()
  let nextId = 1

  createInterface({ input: child.stdout }).on('line', (line) => {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.reject(new Error(message.error.message || 'server error'))
    else waiter.resolve(message.result)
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

  function close() {
    try {
      child.stdin.end()
    } catch {}
    child.kill()
  }

  return { request, close }
}

test('MCP initialize and tools/list work from the configured server path', async (t) => {
  assert.equal(normalize(codexServer.args[0]), normalize(devinServer.args[0]))
  assert.equal(codexServer.cwd, '.')
  assert.equal(devinServer.cwd, '.')
  assert.equal(existsSync(serverFile), true)
  const client = startServer()
  t.after(() => client.close())

  const init = await client.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'taboolib-dev-guide-test', version: '0.0.0' }
  })
  assert.equal(init.serverInfo.name, 'taboolib-dev-guide')
  assert.equal(init.serverInfo.version, '0.3.0')

  const tools = await client.request('tools/list')
  const names = new Set(tools.tools.map((tool) => tool.name))
  for (const name of [
    'taboolib_guide_list',
    'taboolib_guide_read',
    'taboolib_guide_search',
    'taboolib_guide_check_snippet',
    'taboolib_guide_inspect_project'
  ]) {
    assert.ok(names.has(name), `missing tool ${name}`)
  }
})
