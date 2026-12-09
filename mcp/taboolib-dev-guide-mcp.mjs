#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const guideRoot = join(pluginRoot, 'skills', 'taboolib-dev-guide')
const serverInfo = { name: 'taboolib-dev-guide', version: '0.5.0' }

const COLLECTIONS = {
  cards: { dir: 'cards', ext: '.md', label: '知识卡' },
  recipes: { dir: 'recipes', ext: '.md', label: '操作配方' },
  examples: { dir: 'examples', ext: '.kt', label: 'Kotlin 示例' },
  'api-map': { dir: 'api-map', ext: '.md', label: 'API 索引' },
  tests: { dir: 'tests', ext: '.md', label: '检查清单' }
}

const TOOLS = [
  {
    name: 'taboolib_guide_list',
    description: '列出 taboolib-dev-guide 的 cards、recipes、examples、api-map、tests 文件。只读。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'taboolib_guide_read',
    description: '读取 taboolib-dev-guide 的指定文档，例如 cards/00_index.md。只允许读取指南目录内文件。',
    inputSchema: {
      type: 'object',
      properties: {
        collection: { type: 'string', enum: Object.keys(COLLECTIONS) },
        name: { type: 'string', description: '文件名或子路径；cards/recipes/api-map/tests 可省略 .md，examples 可省略 .kt' }
      },
      required: ['collection', 'name']
    }
  },
  {
    name: 'taboolib_guide_search',
    description: '在 taboolib-dev-guide 内按关键字搜索，返回文件、行号和命中行摘要。只读。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键字，大小写不敏感' },
        collection: { type: 'string', enum: Object.keys(COLLECTIONS), description: '可选：只搜索一个集合' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: '最多返回条数，默认 5' }
      },
      required: ['query']
    }
  },
  {
    name: 'taboolib_guide_check_snippet',
    description: '对 Kotlin 代码片段做高置信度 TabooLib 反模式检查，返回 findings。只读，不修改代码。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: '待检查的 Kotlin 代码片段' }
      },
      required: ['code']
    }
  },
  {
    name: 'taboolib_guide_inspect_project',
    description: '只读检查项目 build.gradle.kts、settings.gradle.kts、gradle.properties，识别 TabooLib/Kotlin 版本和模块。',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: '项目根目录，默认当前工作目录' }
      }
    }
  }
]

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

function respond(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function respondError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

function text(value) {
  return { content: [{ type: 'text', text: value }], isError: false }
}

function textError(value) {
  return { content: [{ type: 'text', text: value }], isError: true }
}

function jsonText(value) {
  return JSON.stringify(value, null, 2)
}

function inside(base, candidate) {
  const root = resolve(base)
  const target = resolve(candidate)
  return target === root || target.startsWith(root + sep)
}

function walkFiles(dir, extensions) {
  if (!existsSync(dir)) return []
  const result = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) result.push(...walkFiles(full, extensions))
    else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) result.push(full)
  }
  return result
}

function guideFile(collection, name) {
  const def = COLLECTIONS[collection]
  if (!def) throw new Error(`未知集合：${collection}`)
  const raw = String(name || '').trim()
  if (!raw || raw.includes('\0') || isAbsolute(raw) || /^[A-Za-z]:/.test(raw)) {
    throw new Error('文件名不合法')
  }
  const fileName = extname(raw) ? raw : `${raw}${def.ext}`
  const base = join(guideRoot, def.dir)
  const candidate = resolve(base, fileName)
  if (!inside(base, candidate)) throw new Error('拒绝读取指南目录之外的文件')
  if (!existsSync(candidate) || !statSync(candidate).isFile()) throw new Error(`文件不存在：${collection}/${fileName}`)

  const realBase = realpathSync(base)
  const realCandidate = realpathSync(candidate)
  if (!inside(realBase, realCandidate)) throw new Error('拒绝读取指南目录之外的文件')
  return realCandidate
}

function listGuide() {
  const collections = {}
  const counts = {}
  for (const [key, def] of Object.entries(COLLECTIONS)) {
    const base = join(guideRoot, def.dir)
    const files = walkFiles(base, new Set([def.ext]))
      .map((file) => relative(base, file).split(sep).join('/'))
      .sort()
    collections[key] = files
    counts[key] = files.length
  }
  return jsonText({
    guide: 'taboolib-dev-guide',
    root: relative(pluginRoot, guideRoot).split(sep).join('/'),
    collections,
    counts
  })
}

function readGuide(args) {
  return readFileSync(guideFile(args.collection, args.name), 'utf8')
}

function searchGuide(args) {
  const query = String(args.query || '').trim()
  if (!query) throw new Error('query 不能为空')
  const requested = args.collection ? String(args.collection) : ''
  if (requested && !COLLECTIONS[requested]) throw new Error(`未知集合：${requested}`)
  const requestedLimit = Number(args.limit)
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(20, Math.trunc(requestedLimit))) : 5
  const needle = query.toLowerCase()
  const results = []
  const targets = requested ? [[requested, COLLECTIONS[requested]]] : Object.entries(COLLECTIONS)

  for (const [collection, def] of targets) {
    const base = join(guideRoot, def.dir)
    for (const file of walkFiles(base, new Set([def.ext]))) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        if (!lines[index].toLowerCase().includes(needle)) continue
        results.push({
          collection,
          file: relative(guideRoot, file).split(sep).join('/'),
          line: index + 1,
          excerpt: lines[index].trim().slice(0, 240)
        })
        if (results.length >= limit) break
      }
      if (results.length >= limit) break
    }
    if (results.length >= limit) break
  }

  return jsonText({
    query,
    collection: requested || 'all',
    limit,
    count: results.length,
    results,
    message: results.length ? undefined : `未找到包含「${query}」的指南内容`
  })
}

function stripLineComment(line) {
  const trimmed = line.trim()
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return ''
  return line.replace(/\/\/.*$/, '')
}

function checkSnippet(args) {
  const code = String(args.code || '')
  if (!code.trim()) throw new Error('code 不能为空')
  const lines = code.split(/\r?\n/)
  const entries = lines.map((raw, index) => ({ raw, code: stripLineComment(raw), line: index + 1 }))
  const findings = []
  const seen = new Set()

  const add = (ruleId, severity, message, entry, evidence) => {
    const key = `${ruleId}:${entry.line}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({
      ruleId,
      severity,
      message,
      line: entry.line,
      evidence: String(evidence || entry.raw).trim().slice(0, 240)
    })
  }

  for (const entry of entries) {
    if (/(?::\s*JavaPlugin\s*\(|\bextends\s+JavaPlugin\b)/.test(entry.code)) {
      add('TBL-PLUGIN-JAVAPLUGIN', 'ERROR', 'TabooLib 插件主类不应继承 JavaPlugin；应继承 taboolib.common.platform.Plugin。', entry)
    }
    if (/override\s+fun\s+on(?:Enable|Disable)\s*\(/.test(entry.code)) {
      add('TBL-LIFECYCLE-ONENABLE', 'WARN', 'onEnable/onDisable 重写是允许的；不要与 @Awake(LifeCycle.ENABLE/DISABLE) 对同一阶段重复初始化。', entry)
    }
    if (/\bMaterial\.[A-Z][A-Z0-9_]*\b/.test(entry.code) && !/XMaterial/.test(entry.raw)) {
      add('TBL-MENU-RAW-MATERIAL', 'WARN', '菜单/物品代码应使用 XMaterial，避免直接使用 org.bukkit.Material。', entry)
    }
    if (/\b(?:info|warn|warning|severe)\s*\(\s*["']\[[^\]"']+\]/.test(entry.code)) {
      add('TBL-LOG-PREFIX', 'WARN', '日志消息不要手动拼接插件前缀，TabooLib 会自动添加。', entry)
    }

    if (/\bexecute\s*[<(]/.test(entry.code)) {
      const block = lines.slice(Math.max(0, entry.line - 1), entry.line + 39).join('\n')
      if (/\b(?:database|easyQuery|redis|HttpClient|URL\s*\(|File\s*\(|Files\.|readText|writeText|Thread\.sleep|Future\.get)\b/.test(block)) {
        add('TBL-COMMAND-MAIN-IO', 'WARN', '命令 execute 内疑似直接执行 DB/Redis/HTTP/IO 或阻塞等待；应委托到 service/async 层。', entry, block.split('\n').find((line) => /\b(?:database|easyQuery|redis|HttpClient|URL\s*\(|File\s*\(|Files\.|readText|writeText|Thread\.sleep|Future\.get)\b/.test(line)) || entry.raw)
      }
    }

    if (/\bsubmitAsync\s*\{|\bsubmit\s*\(\s*async\s*=\s*true/.test(entry.code)) {
      const block = lines.slice(Math.max(0, entry.line - 1), entry.line + 39).join('\n')
      if (/\b(?:player|inventory|world|entity|server)\.(?:sendMessage|teleport|setHealth|setGameMode|give|openInventory|closeInventory|kick|set|add|remove|clear|updateInventory)\b/.test(block)) {
        add('TBL-ASYNC-BUKKIT-WRITE', 'WARN', 'submitAsync 内疑似直接写 Bukkit 对象；Bukkit API 读取/写入应在实体归属车道调度（Paper: 主线程；Folia: submitEntityOwned）。', entry, block.split('\n').find((line) => /\b(?:player|inventory|world|entity|server)\.(?:sendMessage|teleport|setHealth|setGameMode|give|openInventory|closeInventory|kick|set|add|remove|clear|updateInventory)\b/.test(line)) || entry.raw)
      }
    }

    if (/\bisPrimaryThread\b/.test(entry.code)) {
      const block = lines.slice(Math.max(0, entry.line - 1), entry.line + 10).join('\n')
      if (/\b(?:player|entity|world|location|block)\.(?:teleport|sendMessage|set|add|remove|spawn|getBlockAt)\b/.test(block)) {
        add('TBL-FOLIA-PRIMARY-OWNERSHIP', 'WARN', 'Folia: isPrimaryThread 表示任一 tick 线程，不代表拥有实体/位置；实体/方块操作用 submitEntityOwned / submitLocationOwned。', entry)
      }
    }
  }

  return jsonText({
    summary: findings.length ? `发现 ${findings.length} 个疑似问题` : '未发现已知高置信度反模式',
    findings
  })
}

function readOptional(dir, name) {
  const file = join(dir, name)
  return existsSync(file) && statSync(file).isFile() ? readFileSync(file, 'utf8') : ''
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (match) return match[1]
  }
  return null
}

function inspectProject(args) {
  const projectDir = resolve(String(args.projectDir || process.cwd()))
  if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
    throw new Error(`项目目录不存在：${projectDir}`)
  }

  const names = ['build.gradle.kts', 'settings.gradle.kts', 'gradle.properties']
  const files = {}
  let joined = ''
  for (const name of names) {
    const content = readOptional(projectDir, name)
    files[name] = Boolean(content)
    joined += `\n${content}`
  }

  const modules = new Set()
  for (const match of joined.matchAll(/taboo\s*\(\s*["']([^"']+)["']\s*\)/g)) modules.add(match[1])
  for (const match of joined.matchAll(/install\s*\(\s*["']([^"']+)["']\s*\)/g)) modules.add(match[1])

  const taboolibVersion = firstMatch(joined, [
    /taboolib\s*=\s*["']([^"']+)["']/i,
    /taboolib\s+version\s+["']([^"']+)["']/i,
    /io\.izzel\.taboolib["']?\)?\s+version\s+["']([^"']+)["']/i
  ])
  const kotlinVersion = firstMatch(joined, [
    /kotlin\("jvm"\)\s+version\s+["']([^"']+)["']/i,
    /kotlin_version\s*=\s*["']([^"']+)["']/i,
    /kotlin\s*=\s*["']([^"']+)["']/i
  ])

  return jsonText({
    projectDir,
    files,
    taboolib: {
      detected: /taboolib/i.test(joined),
      version: taboolibVersion,
      kotlinVersion,
      modules: [...modules].sort()
    }
  })
}

function handle(message) {
  const { id, method, params } = message
  if (method === 'initialize') {
    return respond(id, {
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo
    })
  }
  if (method === 'notifications/initialized') return
  if (method === 'ping') return respond(id, {})
  if (method === 'tools/list') return respond(id, { tools: TOOLS })
  if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments || {}
    try {
      if (name === 'taboolib_guide_list') return respond(id, text(listGuide()))
      if (name === 'taboolib_guide_read') return respond(id, text(readGuide(args)))
      if (name === 'taboolib_guide_search') return respond(id, text(searchGuide(args)))
      if (name === 'taboolib_guide_check_snippet') return respond(id, text(checkSnippet(args)))
      if (name === 'taboolib_guide_inspect_project') return respond(id, text(inspectProject(args)))
      return respondError(id, -32601, `未知工具：${name}`)
    } catch (error) {
      return respond(id, textError(`工具执行失败：${error.message}`))
    }
  }
  if (id !== undefined) respondError(id, -32601, `未知方法：${method}`)
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    let message
    try {
      message = JSON.parse(line)
    } catch (error) {
      process.stderr.write(`[taboolib-dev-guide-mcp] invalid JSON: ${error.message}\n`)
      continue
    }
    handle(message)
  }
})

process.stderr.write(`[taboolib-dev-guide-mcp] ready (${guideRoot})\n`)
