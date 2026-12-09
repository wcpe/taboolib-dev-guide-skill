import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const guide = join(root, 'skills', 'taboolib-dev-guide')
const read = (relative) => readFileSync(join(guide, relative), 'utf8')
const sourceRoot = process.env.TABOOLIB_SOURCE_DIR || resolve(root, '..', '..', 'JavaProjectR', 'taboolib')
const hasSource = existsSync(sourceRoot)

const foliaEvidence = [
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/function/Plugin.kt', 'isGlobalThread'],
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/function/OwnedExecution.kt', 'submitEntityOwnedCore'],
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/service/PlatformIO.kt', 'isGlobalThread'],
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/service/PlatformScheduler.kt', 'interface PlatformScheduler'],
  ['common-platform-api/src/main/kotlin/taboolib/common/util/SyncExecutor.kt', 'isGlobalThread'],
  ['platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/BukkitIO.kt', 'isGlobalThread'],
  ['platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/FoliaThreading.kt', 'isGlobalTickThread'],
  ['platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/util/FoliaExecutor.kt', 'isOwnedByCurrentRegion'],
  ['platform/platform-bukkit/src/main/kotlin/taboolib/platform/FoliaScope.kt', 'callAtEntity'],
  ['platform/platform-bukkit/src/folia/java/taboolib/platform/folia/FoliaAdapterImpl.java', 'isGlobalTickThread'],
  ['userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaOwnedExecution.kt', '退役实体归属任务'],
  ['userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaMultiRegion.kt', '双区域并发屏障']
]

const foliaCitations = [
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/function/Plugin.kt', 16, 27],
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/function/OwnedExecution.kt', 260, 345],
  ['common-platform-api/src/main/kotlin/taboolib/common/platform/service/PlatformScheduler.kt', 18, 99],
  ['common-platform-api/src/main/kotlin/taboolib/common/util/SyncExecutor.kt', 40, 72],
  ['platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/FoliaThreading.kt', 16, 23],
  ['platform/platform-bukkit/src/folia/java/taboolib/platform/folia/FoliaAdapterImpl.java', 25, 58],
  ['platform/platform-bukkit/src/main/kotlin/taboolib/platform/FoliaScope.kt', 54, 414],
  ['userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaOwnedExecution.kt', 50, 163],
  ['userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaMultiRegion.kt', 82, 185],
  ['userspace/e2e-harness/src/main/kotlin/taboolib/e2e/E2ERunner.kt', 114, 143],
  ['userspace/e2e-harness/build.gradle.kts', 75, 99]
]

test('Folia card is indexed and routed from SKILL.md', () => {
  const card = read('cards/15_folia_threading.md')
  assert.match(card, /^# Card 15: Folia 线程归属与多区域验收/m)
  assert.match(card, /isGlobalThread/)
  assert.match(card, /isPrimaryThread/)
  assert.match(card, /submitEntityOwned/)
  assert.match(card, /submitLocationOwned/)
  assert.match(card, /PlatformScheduler/)
  assert.match(card, /FoliaScope/)
  assert.match(card, /多区域真实竞争/)

  const skill = read('SKILL.md')
  assert.match(skill, /15_folia_threading\.md/)
  assert.match(skill, /Folia, 区域线程, region, entity owned/)

  const index = read('cards/00_index.md')
  assert.match(index, /15_folia_threading\.md/)
})

test('Code examples include the imports used by Folia-owned calls', () => {
  const cards = [
    ['cards/07_scheduler.md', ['submitEntityOwned', 'supplyEntityOwned']],
    ['cards/06_listener.md', ['submitEntityOwned']],
    ['cards/10_troubleshooting.md', ['submitEntityOwned', 'submitLocationOwned']]
  ]
  for (const [relative, imports] of cards) {
    const content = read(relative)
    for (const symbol of imports) {
      assert.match(content, new RegExp(`import taboolib\\.common\\.platform\\.function\\.${symbol}`), `${relative} missing import ${symbol}`)
    }
  }

  const schedulerExample = readFileSync(join(guide, 'examples/scheduler_basic.kt'), 'utf8')
  assert.match(schedulerExample, /supplyEntityOwned[\s\S]*?TimeUnit\.SECONDS/)
  assert.doesNotMatch(schedulerExample, /Back to main thread/)
})

test('MCP snippet checker flags Folia ownership mistakes', async () => {
  const { spawn } = await import('node:child_process')
  const serverFile = join(root, 'mcp', 'taboolib-dev-guide-mcp.mjs')
  const child = spawn(process.execPath, [serverFile], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = []
  child.stdout.setEncoding('utf8')
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line) lines.push(JSON.parse(line))
    }
  })

  const settled = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', reject)
    const timer = setTimeout(() => resolve(), 3000)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'taboolib_guide_check_snippet',
      arguments: { code: 'if (isPrimaryThread) { player.teleport(location) }' }
    } })}\n`)
    const poll = setInterval(() => {
      if (lines.some((message) => message.id === 1)) {
        clearInterval(poll)
        clearTimeout(timer)
        resolve()
      }
    }, 25)
  })

  try {
    await settled
    const response = lines.find((message) => message.id === 1)
    assert.ok(response, 'missing tools/call response')
    const payload = JSON.parse(response.result.content[0].text)
    assert.ok(payload.findings.some((finding) => finding.ruleId === 'TBL-FOLIA-PRIMARY-OWNERSHIP'))
  } finally {
    child.kill()
  }
})

test('Scheduler and testing cards point to the Folia card and owned lanes', () => {
  const scheduler = read('cards/07_scheduler.md')
  assert.match(scheduler, /15_folia_threading\.md/)
  assert.match(scheduler, /Folia 全局区域线程/)
  assert.doesNotMatch(scheduler, /Folia support with automatic region-safe scheduling/)

  const testing = read('cards/14_testing.md')
  assert.match(testing, /Folia 多区域真实竞争验收/)
  assert.match(testing, /Real Folia|真实 Folia/)
  assert.match(testing, /owners?|归属互斥/)
})

test('Documented Folia evidence paths exist and contain the cited symbol', { skip: !hasSource }, () => {
  for (const [relative, symbol] of foliaEvidence) {
    const file = join(sourceRoot, relative)
    assert.equal(existsSync(file), true, `missing upstream evidence file: ${relative}`)
    const content = readFileSync(file, 'utf8')
    assert.ok(content.includes(symbol), `${relative} should contain ${symbol}`)
  }
})

test('Documented Folia citations stay within upstream line counts', { skip: !hasSource }, () => {
  for (const [relative, start, end] of foliaCitations) {
    const file = join(sourceRoot, relative)
    assert.equal(existsSync(file), true, `missing upstream citation file: ${relative}`)
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).length
    assert.ok(end <= lines, `${relative}: citation ${start}-${end} exceeds ${lines} lines`)
  }
})

test('Folia card citations use repo-relative paths and line ranges', () => {
  const card = read('cards/15_folia_threading.md')
  const citations = [...card.matchAll(/`([^`\s]+\.(?:kt|java)):(\d+)(?:-(\d+))?`/g)]
  assert.ok(citations.length >= 20, `expected many citations, got ${citations.length}`)
  for (const match of citations) {
    const [, relative, start, end] = match
    assert.ok(!isAbsolute(relative), `citation must be repo-relative: ${relative}`)
    assert.ok(!relative.includes('\\'), `citation must use forward slashes: ${relative}`)
    assert.equal(posix.normalize(relative), relative, `citation must be normalized: ${relative}`)
    const startLine = Number(start)
    const endLine = end ? Number(end) : startLine
    assert.ok(Number.isInteger(startLine) && startLine >= 1, `bad line: ${match[0]}`)
    assert.ok(Number.isInteger(endLine) && endLine >= startLine, `bad range: ${match[0]}`)
  }
})
