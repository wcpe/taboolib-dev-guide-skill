# Card 07: Scheduler & Async Tasks

## When to Use

Load this card when:
- User asks about "scheduler", "async", "submit", "延迟", "定时任务"
- Need to run tasks asynchronously or with delay/period
- Implementing background jobs or periodic updates
- Troubleshooting thread safety or timing issues
- 目标服务端是 Folia，或代码操作实体/方块/区块/全局状态

> **Folia first**: Folia 下不要用本卡的“主线程”心智模型直接判断实体/位置归属。先读 `15_folia_threading.md`，再回到本卡选择 async/period/cancel。

## Core Idea

TabooLib provides `submit()` function for task scheduling with sync/async execution, delay, and period support. **Async tasks run on separate thread** - safe for IO but cannot use Bukkit API directly. **Sync tasks (`async = false`) route to the global scheduler**: on Paper that is the main thread; on Folia it is the **global region thread**, which owns global state but **not** any entity/block/region state. **Scheduler is available from ACTIVE lifecycle onwards**.

## ⚠️ Critical Thread Safety Model

### Paper 主线程 / Folia 区域车道

Paper 是单主线程模型：异步执行业务/IO → 结果提交主线程运行 Bukkit API。

Folia 没有唯一主线程。`submit(async = false)`、`sync`、`runSync` 都进入**全局区域线程**，它只拥有在线玩家名单、计分板等全局状态；实体/方块/区块操作必须使用归属执行（`submitEntityOwned` / `submitLocationOwned` / `supply*Owned` / `callAtEntity` / `callAtLocation`）。

判定规则：
- `isPrimaryThread`：Folia 下任一区域或全局 tick 线程都为 true，**不能**用来判断实体/位置所有权。
- `isGlobalThread`：Folia 下仅全局区域线程为 true，用于全局状态判定。
- 实体/位置所有权：`PlatformScheduler.isOwnedByCurrentThread(...)` 或直接使用归属 API。

### `submitChain` 的 `sync` 不是实体车道

`submitChain { sync { ... } }` 的 `sync` 在 Folia 下仍进入**全局区域线程**。链里要操作实体/位置，使用 `supplyEntityOwned` / `supplyLocationOwned`（或 `submit*Owned`）并显式等待有限超时；不要把 `sync` 当“任意 Bukkit API 都安全”的入口（`module/basic/basic-submit-chain/src/main/kotlin/taboolib/expansion/Chain.kt:22-27`、`:44-48`、`:86-88`）。

### 🚫 全局车道禁止操作

**Paper 的命令、同步事件、GUI 回调在主线程；Folia 的 `submit` / `sync` / `runSync` 在全局区域线程。以下操作在任一全局车道都会阻塞服务器或违反 Folia 线程模型**:

- ❌ 数据库查询/写入（SQL、ORM、EasyQuery、JDBC）
- ❌ Redis 读写
- ❌ HTTP / 网络请求
- ❌ 文件 IO（大文件读写）
- ❌ 阻塞等待：`Thread.sleep()`、`Future.get()`、`Future.join()`、`CountDownLatch.await()`
- ❌ 重计算：大量数据遍历、批量序列化、复杂聚合

### 🚫 异步线程禁止操作

**异步线程中不得直接修改 Bukkit 运行时对象**:

- ❌ `Player` 写操作（`sendMessage`、`teleport`、`kick`、`setHealth`）
- ❌ `Inventory` 写操作（`addItem`、`removeItem`、`setItem`、`clear`）
- ❌ `Equipment` 写操作（`setHelmet`、`setChestplate`、`setLeggings`、`setBoots`）
- ❌ `World` 操作（`spawn`、`setBlock`、`generateTree`、`createExplosion`）
- ❌ `Entity` 操作（`remove`、`setVelocity`、`setCustomName`）
- ❌ `Scoreboard` / `BossBar` / `Team` 操作
- ❌ `player.openInventory()` / `player.closeInventory()`
- ❌ 在 Folia 全局线程中做上述实体/世界操作（改用归属执行）

### 入口点线程规则

| 入口点 | Paper 线程 | Folia 线程 | 规则 |
|--------|-----------|------------|------|
| **命令** (`@CommandBody`) | 主线程 | 调用它的 tick 车道 | 只做参数校验和权限校验，立即 `submitAsync` 委托 service |
| **同步事件** (`PlayerJoinEvent`) | 主线程 | 调用它的区域/全局 tick 车道 | 轻量处理后 `submitAsync` 委托 service；实体/世界操作按归属 API |
| **异步事件** (`AsyncPlayerPreLoginEvent`) | 异步线程 | 异步线程 | 需要全局状态用 `callGlobal`/`submit`；需要实体/位置用归属 API |
| **GUI 回调** (`InventoryClickEvent`) | 主线程 | 玩家实体归属车道 | 参数校验后 `submitAsync` 委托 service |
| **Placeholder 变量** (`onPlaceholderRequest`) | 主线程（高概率） | 调用方车道（高概率） | 禁止 DB/Redis/网络/文件 IO/阻塞等待，必须读取预计算快照或轻量缓存 |
| **插件 ENABLE** (`@Awake(LifeCycle.ENABLE)`) | 主线程 | 全局 tick 车道 | 允许数据库初始化、连接校验、必要建表/迁移检查（启动准备例外） |
| **`submit { }`** | Paper 主线程 / Folia 全局区域线程 | 仅用于全局状态或纯内存逻辑；Folia 下不得操作实体/区域状态 |
| **`submitAsync { }`** | 异步线程 | 用于 IO 和业务逻辑 |
| **`submitEntityOwned { }`** | 实体归属线程 | Folia 下操作实体、实体背包、BossBar、AI 等 |
| **`submitLocationOwned { }`** | 位置归属区域线程 | Folia 下操作方块、区块、位置锚点世界状态 |

### 推荐架构模式

```kotlin
// 命令入口（Paper 主线程 / Folia 车道）→ 异步业务 → 实体归属 Bukkit API
execute<Player> { sender, context, _ ->
    val target = context[ARG_TARGET]
    submitAsync {
        // ✅ 异步执行业务逻辑和 IO
        val result = rewardService.grantReward(sender.name, target)

        submitEntityOwned(sender) {
            // ✅ 玩家归属线程执行 Bukkit API；Paper 上等价主线程
            sender.sendMessage(if (result.success) "奖励发放成功" else "奖励发放失败")
        }
    }
}
```

### Inventory 特别约束

**所有 Inventory 写操作必须在主线程（Paper）或玩家实体归属线程（Folia）**。异步操作产生物品后必须切回正确车道，并在车道内检查 `player.isOnline` 后再操作背包。

```kotlin
submitAsync {
    // ✅ 异步生成物品
    val items = generateRewardItems()

    submitEntityOwned(player) {
        // ✅ 玩家归属线程检查在线状态
        if (!player.isOnline) return@submitEntityOwned

        // ✅ 玩家归属线程操作背包
        player.inventory.addItem(*items.toTypedArray())
    }
}
```

### Placeholder / HUD / Scoreboard 热路径规则

**`PlaceholderExpansion#onRequest(...)`、`onPlaceholderRequest(...)`、TabooLib placeholder provider 必须按高频、主线程高概率、延迟敏感热路径处理**。

**禁止操作**:
- ❌ 数据库、Redis、HTTP、文件 IO
- ❌ 阻塞等待（`Future.get/join`、`await`、`sleep`）
- ❌ 同步 cache miss 回源
- ❌ 全量排行重算或大规模聚合

**推荐模式**:
```kotlin
// ✅ 异步预计算 / 启动预热 / 后台刷新
@Awake(LifeCycle.ACTIVE)
fun startRefresh() {
    submit(period = 200, async = true) {  // 每 10 秒刷新
        val newSnapshot = database.calculateRanking()
        rankingSnapshot = newSnapshot  // 更新内存快照
    }
}

// ✅ Placeholder 入口仅负责格式化输出
override fun onRequest(player: OfflinePlayer, params: String): String? {
    return rankingSnapshot[player.uniqueId]?.toString() ?: "N/A"
}
```

**Cache miss 时应快速降级为 fallback / stale snapshot / `null`，必要时触发异步刷新；绝不能阻塞当前 placeholder 调用**。

### Service 层线程规则

- Service 不关心线程调度，线程切换由调用方负责
- Service 方法默认假设在异步线程被调用
- Service 内部禁止直接调用 Bukkit API（通过 adapter/bridge 隔离）

### ⚠️ 避免"异步套异步"

如果外层入口已经在异步线程中，后续 helper 不应再无条件包一层新的 `submitAsync { }`。

**错误模式**:
```kotlin
// 命令已经 submitAsync
submitAsync {
    // ❌ helper 又无条件 submitAsync - 无意义排队
    helperService.doSomething()
}

// helperService 内部
fun doSomething() {
    submitAsync {  // ❌ 重复异步边界
        database.query()
    }
}
```

**正确模式**:
```kotlin
// 命令 submitAsync 一次
submitAsync {
    // ✅ helper 直接执行，不再套异步
    helperService.doSomething()
}

// helperService 内部
fun doSomething() {
    // ✅ 假设调用方已在异步线程
    database.query()
}
```

**例外**: 只有需要独立任务边界、脱离当前生命周期、或显式隔离异常时，才允许再次调度。

## Recommended Pattern

### Basic Task Scheduling

**Package**: `taboolib.common.platform.function.submit`

```kotlin
import taboolib.common.platform.function.submit
import taboolib.common.platform.function.submitEntityOwned

// Global-lane task: Paper main thread / Folia global region thread
submit {
    // Only global state or pure memory logic is safe on this lane in Folia.
}

// Folia-safe entity/position work (Paper: main thread)
submitEntityOwned(player) {
    player.sendMessage("Hello!")
}

// Async task (separate thread)
submit(async = true) {
    val data = database.query()  // ← Safe: IO on async thread
}

// Delayed task (20 ticks = 1 second)
submit(delay = 20) {
    console.sendMessage("1 second later")
}

// Periodic task (every 20 ticks)
submit(period = 20) {
    // Runs every second
    updateScoreboard()
}

// Delayed + periodic
submit(delay = 20, period = 20) {
    // Starts after 1 second, then repeats every second
}
```

### Async with Owned Callback

```kotlin
submit(async = true) {
    // Step 1: IO on async thread
    val data = database.loadPlayerData(uuid)
    
    // Step 2: Back to the entity-owned lane for Bukkit API
    submitEntityOwned(player) {
        player.sendMessage("Loaded: $data")
        player.inventory.addItem(data.items)
    }
}
```

### Task Cancellation

```kotlin
// Get task handle
val task = submit(period = 20) {
    println("Periodic task")
}

// Cancel task later
task.cancel()
```

### @Schedule Annotation (Declarative)

**Package**: `taboolib.common.platform.Schedule`

```kotlin
import taboolib.common.platform.Schedule
import taboolib.common.platform.function.submitEntityOwned

object ScheduledTasks {
    
    @Schedule(period = 20, async = true)
    fun autoSave() {
        // Runs every second on async thread
        database.saveAll()
    }
    
    @Schedule(delay = 100, period = 100)
    fun updateScoreboard() {
        // Runs every 5 seconds on the global lane
        onlinePlayers.forEach { player ->
            submitEntityOwned(player) {
                updatePlayerScoreboard(player)
            }
        }
    }
}
```

### submitChain (Sequential Async Tasks)

**Package**: `taboolib.common.platform.function.submitChain`

```kotlin
import taboolib.common.platform.function.submitChain

submitChain {
    // Step 1: Async by default
    val data = database.query()
    
    // Step 2: Switch to the global lane (global state only on Folia)
    sync {
        console.sendMessage("Data loaded: $data")
    }
    
    // Step 3: Back to async
    async {
        database.save(data)
    }
    
    // Step 4: Final global-lane action
    sync {
        console.sendMessage("Saved!")
    }
}
```

For Folia entity/position updates inside a chain, use `supplyEntityOwned` / `supplyLocationOwned` instead of `sync`, and never block one tick lane waiting on another.

### Thread Safety Rules

**Global lane (`submit` / `sync` / `runSync`)**:
- ✅ Paper main thread: Bukkit API
- ✅ Folia global region: global state only (online players, scoreboards, registries)
- ❌ Folia global region: entity/block/chunk/region state
- ✅ Fast operations (< 50ms)
- ❌ Database queries
- ❌ Network requests
- ❌ File IO
- ❌ Heavy computations

**Async Thread**:
- ✅ Database queries
- ✅ Network requests
- ✅ File IO
- ✅ Heavy computations
- ❌ Bukkit API (player, world, inventory, etc.)
- ⚠️ Thread-safe data structures only

## Common Mistakes

### ❌ Mistake 1: Bukkit API in async task
```kotlin
submit(async = true) {
    player.sendMessage("Hello!")  // ← CRASH! Bukkit API on async thread
    player.inventory.addItem(item)  // ← CRASH!
}
```
**Why wrong**: Bukkit API is not thread-safe. Async access causes crashes.

**Fix**: Switch to the entity-owned lane for Bukkit API
```kotlin
submit(async = true) {
    val data = database.query()
    submitEntityOwned(player) {  // ← Entity-owned on Folia; main thread on Paper
        player.sendMessage("Hello!")
        player.inventory.addItem(item)
    }
}
```

### ❌ Mistake 2: Blocking IO on tick lane
```kotlin
submit {  // async = false (default)
    val data = database.query("SELECT * FROM players")  // ← Blocks global lane!
    console.sendMessage("Done")
}
```
**Why wrong**: Database queries block the Paper main thread or the Folia global region thread, causing server lag.

**Fix**: Use async for IO
```kotlin
submit(async = true) {
    val data = database.query("SELECT * FROM players")
    submit {
        console.sendMessage("Done")
    }
}
```

### ❌ Mistake 3: Scheduling tasks in ENABLE lifecycle
```kotlin
@Awake(LifeCycle.ENABLE)
fun startTasks() {
    submit(period = 20) {  // ← Scheduler not fully initialized!
        // May have timing issues
    }
}
```
**Why wrong**: Scheduler may not be fully initialized during ENABLE.

**Fix**: Use ACTIVE lifecycle
```kotlin
@Awake(LifeCycle.ACTIVE)
fun startTasks() {
    submit(period = 20) {  // ← Safe: scheduler ready
        // Runs reliably
    }
}
```

### ❌ Mistake 4: Not cancelling periodic tasks
```kotlin
@Awake(LifeCycle.ENABLE)
fun startTask() {
    submit(period = 20) {
        // Periodic task
    }
    // No cleanup! ← Task continues after plugin disable
}
```
**Why wrong**: Periodic tasks continue running after plugin disable, causing errors.

**Fix**: Cancel in DISABLE lifecycle
```kotlin
private var task: PlatformTask? = null

@Awake(LifeCycle.ACTIVE)
fun startTask() {
    task = submit(period = 20) {
        // Periodic task
    }
}

@Awake(LifeCycle.DISABLE)
fun stopTask() {
    task?.cancel()
}
```

### ❌ Mistake 5: Race conditions with shared state
```kotlin
var counter = 0  // ← Shared mutable state

submit(async = true) {
    counter++  // ← Race condition!
}

submit(async = true) {
    counter++  // ← Race condition!
}
```
**Why wrong**: Multiple async tasks modifying shared state causes race conditions.

**Fix**: Use thread-safe structures or synchronization
```kotlin
val counter = AtomicInteger(0)  // ← Thread-safe

submit(async = true) {
    counter.incrementAndGet()  // ← Safe
}

// OR use synchronized block
var counter = 0
submit(async = true) {
    synchronized(this) {
        counter++  // ← Safe
    }
}
```

### ❌ Mistake 6: Nested async without reason
```kotlin
submit(async = true) {
    submit(async = true) {  // ← Unnecessary nesting
        database.query()
    }
}
```
**Why wrong**: Unnecessary nesting adds complexity without benefit.

**Fix**: Use single async block
```kotlin
submit(async = true) {
    database.query()  // ← Already on async thread
}
```

## Minimal Example

**Complete scheduler usage**:

```kotlin
package com.example.plugin

import taboolib.common.LifeCycle
import taboolib.common.platform.Awake
import taboolib.common.platform.Schedule
import taboolib.common.platform.function.submit
import taboolib.common.platform.function.submitEntityOwned
import taboolib.common.platform.function.supplyEntityOwned
import taboolib.common.platform.PlatformTask

object SchedulerExample {
    
    private var autoSaveTask: PlatformTask? = null
    
    // Start tasks when scheduler ready
    @Awake(LifeCycle.ACTIVE)
    fun startTasks() {
        // Periodic auto-save (every 5 minutes)
        autoSaveTask = submit(delay = 6000, period = 6000, async = true) {
            database.saveAll()
            submit(async = false) {
                console.sendMessage("Auto-saved!")
            }
        }
    }
    
    // Stop tasks on disable
    @Awake(LifeCycle.DISABLE)
    fun stopTasks() {
        autoSaveTask?.cancel()
    }
    
    // Declarative periodic task
    @Schedule(period = 20, async = false)
    fun updateScoreboard() {
        // Runs every second on the global lane
        onlinePlayers.forEach { player ->
            submitEntityOwned(player) {
                updatePlayerScoreboard(player)
            }
        }
    }
    
    // Example: Load player data on join
    fun loadPlayerData(player: Player) {
        submit(async = true) {
            // Step 1: Load from database (async)
            val data = database.loadPlayerData(player.uniqueId)
            
            // Step 2: Apply to player (entity-owned on Folia; main thread on Paper)
            submitEntityOwned(player) {
                player.sendMessage("Welcome back!")
                player.inventory.addItem(data.items)
            }
        }
    }
    
    // Example: Sequential async operations
    fun processPlayerAction(player: Player) {
        submitChain {
            // Step 1: Async database query
            val balance = database.getBalance(player.uniqueId)
            
            // Step 2: Entity-owned validation (do not use sync for entity state on Folia)
            val allowed = supplyEntityOwned(player) {
                if (balance < 100) {
                    player.sendMessage("Insufficient balance!")
                    false
                } else {
                    true
                }
            }.get(5, java.util.concurrent.TimeUnit.SECONDS)
            if (!allowed) {
                return@submitChain
            }
            
            // Step 3: Async database update
            async {
                database.deductBalance(player.uniqueId, 100)
            }
            
            // Step 4: Entity-owned confirmation
            submitEntityOwned(player) {
                player.sendMessage("Purchase successful!")
            }
        }
    }
}
```

## Checklist

Before using scheduler:

- [ ] Verify scheduler access happens in ACTIVE lifecycle or later
- [ ] Check if task should be async (IO/computation), global (global state), or owned (entity/position)
- [ ] Confirm no Bukkit API in async tasks
- [ ] On Folia, confirm entity/world work uses `submitEntityOwned` / `submitLocationOwned`, not plain `submit`
- [ ] Verify no blocking IO in sync tasks
- [ ] Check if periodic tasks need cancellation in DISABLE
- [ ] Confirm thread-safe data structures for shared state
- [ ] Verify delay/period values are correct (20 ticks = 1 second)

After implementing scheduler:

- [ ] Test tasks execute at correct timing
- [ ] Verify async tasks don't crash with Bukkit API
- [ ] Confirm sync tasks don't cause server lag
- [ ] Test periodic tasks cancel on plugin disable
- [ ] Verify no race conditions with shared state
- [ ] Test submitChain sequences execute in order
- [ ] Folia: run `15_folia_threading.md` multi-region acceptance if the task touches entities/blocks or global state

## Version-Specific Notes

**TabooLib 6.2.0+**:
- `submit()` function for all scheduling
- `submitChain()` for sequential async operations
- `@Schedule` annotation for declarative tasks
- Folia 支持：`submit` 默认进入全局区域车道；实体/位置操作必须使用 `submitEntityOwned` / `submitLocationOwned`。详见 `15_folia_threading.md`

**Folia ownership baseline (`6.3.0-wcpe.13`)**:
- `isPrimaryThread` 在 Folia 下表示任一 tick 线程，不是实体/位置所有权
- `isGlobalThread` 仅表示全局区域线程
- `submitEntityOwned` / `submitLocationOwned` / `supply*Owned` 是实体与位置的正确入口

**TabooLib 6.1.x**:
- Similar API, check wiki for differences

## Troubleshooting

**Error: "Scheduler not available"**
- Cause: Scheduling tasks in ENABLE or earlier
- Fix: Move to ACTIVE lifecycle

**Error: Folia "wrong thread" / "Accessing region state"**
- Cause: 在 `submit(async = false)` / `sync` / `runSync` 的全局区域线程里操作实体/方块/区块
- Fix: 改用 `submitEntityOwned` / `submitLocationOwned` / `supply*Owned`；全局状态用 `isGlobalThread` / `callGlobal`，详见 `15_folia_threading.md`

**Error: Folia `sync` 超时 / 循环等待**
- Cause: 区域线程阻塞等待全局车道，或跨区域同步互等
- Fix: 用 `submit*` + 回调，或在可挂起调用方使用 `with*Scope`；不要在一个 tick 车道里同步等待另一个车道

**Error: "ConcurrentModificationException"**
- Cause: Bukkit API access from async thread
- Fix: Switch to the entity-owned lane with `submitEntityOwned` / `supplyEntityOwned` (Paper: main thread)

**Error: "Server lag"**
- Cause: Blocking IO on Paper main thread / Folia global region thread
- Fix: Move IO to async thread

**Error: "Task continues after disable"**
- Cause: Not cancelling periodic tasks
- Fix: Cancel tasks in DISABLE lifecycle

**Error: "Race condition"**
- Cause: Shared mutable state in async tasks
- Fix: Use thread-safe structures or synchronization

## References

- Source code: `taboolib/common-platform-api/src/main/kotlin/taboolib/common/platform/function/Executor.kt`
- Related cards: `02_lifecycle.md` (ACTIVE timing), `06_listener.md` (async event handling), `15_folia_threading.md` (Folia ownership)
- Related recipes: `create_scheduler_task.md`
