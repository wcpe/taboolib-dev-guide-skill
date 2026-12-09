# Card 15: Folia 线程归属与多区域验收

## When to Use

Load this card when:
- 代码运行在 Folia，或插件声明支持 Folia / 区域化线程
- 需要判断当前线程能否读写实体、方块、区块、世界或全局状态
- 使用 `submitEntityOwned` / `submitLocationOwned` / `supplyEntityOwned` / `supplyLocationOwned`
- 使用 `PlatformScheduler`、`FoliaScope`、`FoliaExecutor`、`isOwnedByCurrentRegion`
- 排查跨区域传送、实体退役、全局状态残留、`sync` 超时或 Folia 与 Paper 行为不一致

## Core Idea

Folia 没有“唯一主线程”。它有三类 tick 车道：

| 车道 | 典型状态 | TabooLib 入口 |
|------|----------|---------------|
| global region | 在线玩家名单、计分板、世界名单等全局状态 | `submit`（非 async）、`sync`、`runSync`、`callGlobal` |
| entity / region | 实体、方块、区块、位置相关世界状态 | `submitEntityOwned`、`submitLocationOwned`、`supply*Owned`、`callAtEntity`、`callAtLocation` |
| async | IO、DB、网络、纯内存计算 | `submitAsync`、`submit(async = true)`、`PlatformScheduler.async()` |

**`isPrimaryThread == true` 在 Folia 只表示“当前是某个 tick 线程”，不表示拥有目标实体/位置，也不表示是全局线程。** 全局状态用 `isGlobalThread` 判断，实体/位置所有权用归属 API 判断。

> 证据基线：TabooLib `6.3.0-wcpe.13`。路径均相对上游源码仓根，行号见各节。

## 线程判定

```kotlin
import taboolib.common.platform.function.isGlobalThread
import taboolib.common.platform.function.isPrimaryThread
import taboolib.common.platform.service.PlatformScheduler
import taboolib.common.platform.function.schedulerService
import taboolib.common.platform.function.submitEntityOwned
import taboolib.common.platform.function.supplyLocationOwned
import taboolib.platform.callGlobal

// Folia：任一区域 tick 或全局 tick 线程都为 true；Paper：主线程为 true
val tickThread = isPrimaryThread

// Folia：仅全局 tick 线程为 true；Paper：主线程为 true
val ownsGlobalState = isGlobalThread

// 实体/位置所有权：必须按目标判断
fun ownsLocation(scheduler: PlatformScheduler, location: taboolib.common.util.Location): Boolean =
    scheduler.isOwnedByCurrentThread(location)

// 拿不到 PlatformScheduler 时按“不拥有”处理，走安全投递
val scheduler = schedulerService
```

证据：
- `isPrimaryThread` 注释明确 Folia 下为“任一区域或全局 tick 线程”（`common-platform-api/src/main/kotlin/taboolib/common/platform/function/Plugin.kt:16-20`）。
- `isGlobalThread` 注释明确 Folia 下“只有全局区域线程返回 true”（`Plugin.kt:23-27`）。
- `PlatformIO.isGlobalThread` 默认回退 `isPrimaryThread`，供无区域模型平台使用（`common-platform-api/src/main/kotlin/taboolib/common/platform/service/PlatformIO.kt:17-21`）。
- BukkitIO 保留 `Bukkit.isPrimaryThread()` 原语义，`isGlobalThread` 委托 Folia 判定（`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/BukkitIO.kt:33-38`）。
- `FoliaThreading` 在 Folia 下经适配器调用 `Bukkit.isGlobalTickThread()`，适配器缺失时显式抛错，不静默降级（`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/FoliaThreading.kt:16-23`；`platform/platform-bukkit/src/folia/java/taboolib/platform/folia/FoliaAdapterImpl.java:55-58`）。

**反模式**：
- 用 `isPrimaryThread` 判断能否写实体/方块。Folia 的区域线程也会返回 true，但只拥有自己的区域。
- 用“线程名/线程身份”判断“当前是否全局上下文”。Folia 的 `isGlobalTickThread` 判断的是当前 tick 任务是否为全局任务，不是线程身份；插件业务代码直接用 `isGlobalThread`（`platform/platform-bukkit/src/main/kotlin/taboolib/platform/FoliaScope.kt:55-77`）。

### 生产代码中的典型情形

```kotlin
// 全局状态：在线玩家名单、计分板、插件注册表
fun onlineNames(): List<String> = callGlobal {
    org.bukkit.Bukkit.getOnlinePlayers().map { it.name }
}

// 实体状态：玩家背包、BossBar、AI、传送
fun clearInventory(player: org.bukkit.entity.Player) {
    submitEntityOwned(player) {
        player.inventory.clear()
    }
}

// 位置状态：方块、区块、位置锚点
fun isSolid(location: taboolib.common.util.Location): Boolean {
    return supplyLocationOwned(location) {
        val world = org.bukkit.Bukkit.getWorld(location.world ?: return@supplyLocationOwned false)
        world.getBlockAt(location.x.toInt(), location.y.toInt(), location.z.toInt()).type.isSolid
    }.get(5, java.util.concurrent.TimeUnit.SECONDS)
}
```

## 归属执行 API

### 实体归属

```kotlin
import taboolib.common.platform.function.submitEntityOwned
import taboolib.common.platform.function.supplyEntityOwned
import java.util.concurrent.TimeUnit

fun giveReward(player: org.bukkit.entity.Player, item: org.bukkit.inventory.ItemStack) {
    submitEntityOwned(player, onRetired = {
        // 任意线程；只做轻量清理，不访问实体/世界、不阻塞
    }) {
        if (player.isOnline) {
            player.inventory.addItem(item)
        }
    }
}

fun readHealth(player: org.bukkit.entity.Player): Double {
    return supplyEntityOwned(player) {
        player.health
    }.get(5, TimeUnit.SECONDS)
}
```

### 位置归属

```kotlin
import taboolib.common.platform.function.submitLocationOwned
import taboolib.common.platform.function.supplyLocationOwned
import taboolib.common.util.Location

fun setBlockAt(location: Location, material: org.bukkit.Material) {
    submitLocationOwned(location) {
        val world = org.bukkit.Bukkit.getWorld(location.world ?: return@submitLocationOwned)
        world.getBlockAt(location.x.toInt(), location.y.toInt(), location.z.toInt()).type = material
    }
}

fun blockTypeAt(location: Location): org.bukkit.Material? {
    return supplyLocationOwned(location) {
        val world = org.bukkit.Bukkit.getWorld(location.world ?: return@supplyLocationOwned null)
        world.getBlockAt(location.x.toInt(), location.y.toInt(), location.z.toInt()).type
    }.get(5, TimeUnit.SECONDS)
}
```

### 契约要点

- `submitEntityOwned` 有两个重载：`ProxyCommandSender` 与平台原生 `Entity`（`common-platform-api/src/main/kotlin/taboolib/common/platform/function/OwnedExecution.kt:260-288`）。
- `submitLocationOwned` 接受跨平台 `Location`（`OwnedExecution.kt:299-309`）。
- `supplyEntityOwned` / `supplyLocationOwned` 返回 `CompletableFuture`，不阻塞调用线程（`OwnedExecution.kt:315-345`）。
- `delay <= 0 && period <= 0` 且当前线程已拥有目标时**同步直执、不投递**；`delay/period > 0` 永不内联（`OwnedExecution.kt:144-151`、`:173-179`）。
- 实体在投递前已退役时：`submitEntityOwned` 走 `onRetired`；`supplyEntityOwned` 以 `IllegalStateException` 完成 future（`OwnedExecution.kt:207-210`）。
- `PlatformScheduler.entity` 在 Folia 下若调度器已退休，`run*` 返回 null 且不触发回调，后端会补发一次 `onRetired`（`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/FoliaSchedulerBackend.kt:97-114`）。
- 实体退役 `supplyEntityOwned` 的 future 异常是跨平台层 `IllegalStateException`；`FoliaScope.submitAtEntity` 才抛平台具体 `EntityRetiredException`（`OwnedExecution.kt:207-210`；`FoliaScope.kt:12-17`）。
- `onRetired` 可能在任意线程同步/异步调用，只做轻量清理（`common-platform-api/src/main/kotlin/taboolib/common/platform/service/PlatformScheduler.kt:35-43`）。
- 无 `PlatformScheduler`（非 Bukkit 平台）或实体类型无法包装时，退回普通 `submit`；跨平台代码不要假定一定有区域语义（`OwnedExecution.kt:28-29`、`:157-158`；`PlatformScheduler.kt:7-13`）。
- 取消句柄支持回调内自取消，且处理“回调早于 `schedule` 返回”的竞态（`OwnedExecution.kt:49-86`、`:102-114`）。

**反模式**：
- 已拥有目标仍再排队并同步等待：会形成“队列里的任务等待自己”的死锁；归属 API 已内联，不要手工再加一层 `sync` 包裹（`OwnedExecution.kt:21-24`、`:190-192`）。
- 在 `onRetired` 里 teleport、读写方块、阻塞或假定主线程。
- `supplyEntityOwned` 不处理退役异常，导致任务被静默丢失。

## `PlatformScheduler` / `PlatformScheduler.Scope`

```kotlin
import taboolib.common.platform.function.schedulerService
import taboolib.common.util.Location

fun scheduleAt(location: Location) {
    val scheduler = schedulerService ?: return

    if (scheduler.isRegionized()) {
        // 需要位置快照时：region(location) 在调用时快照目标位置
        val scope = scheduler.region(location)
        scope.schedule(delayTicks = 20, periodTicks = 0) {
            // 位置归属线程
        }
    }

    val asyncScope = scheduler.async()
    asyncScope.schedule(0, 0) {
        // 不访问世界/实体状态
    }
}
```

契约：
- `global()` 用于服务器范围任务，**不用于访问 Folia 区域/实体状态**（`PlatformScheduler.kt:18-19`）。
- `async()` 用于不访问游戏世界/实体状态的任务（`PlatformScheduler.kt:21-22`）。
- `region(location)` 在调用时快照位置；普通 Bukkit 返回主线程 scope（`PlatformScheduler.kt:32-33`）。
- `entity(target, onRetired)` 跟随实体跨区；提交被拒抛异常，实体退役只走 `onRetired`（`PlatformScheduler.kt:35-44`）。
- `isRegionized()` 默认 false，Folia 后端为 true（`PlatformScheduler.kt:24-30`；`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/FoliaSchedulerBackend.kt:58`）。
- `Scope.schedule` 不在提交线程内联；参数单位为 tick；Folia 异步调度按每 tick 50ms 固定换算；Folia 周期任务 delay=0 时按 1 tick 起跳（`PlatformScheduler.kt:86-99`；`FoliaSchedulerBackend.kt:42-52`、`:93`）。

**反模式**：
- 长期缓存 `scheduler.region(location)` 的 scope，目标移动后仍复用旧快照；实体移动应使用 `entity`。
- 在 `global()` 里 setBlock / spawnEntity / teleport。

## `FoliaScope`（`taboolib.platform`，仅完整 Bukkit 平台发布件）

```kotlin
import taboolib.platform.callAtEntity
import taboolib.platform.callAtLocation
import taboolib.platform.callGlobal
import taboolib.platform.submitAtEntity
import taboolib.platform.submitAtLocation
import taboolib.platform.submitGlobal
import taboolib.platform.withEntityScope

// 同步阻塞变体：已有归属时直执，否则投递并等待（默认超时 30s）
fun syncMove(entity: org.bukkit.entity.Entity, location: org.bukkit.Location) {
    callAtEntity(entity) {
        entity.teleport(location)
    }
}

// 非阻塞变体：返回 CompletableFuture
fun asyncGlobalCount(): java.util.concurrent.CompletableFuture<Int> =
    submitGlobal { org.bukkit.Bukkit.getOnlinePlayers().size }

// 协程挂起变体：优先用于可挂起调用方，不占用线程
suspend fun asyncEntityName(entity: org.bukkit.entity.Entity): String =
    withEntityScope(entity) { entity.name }
```

契约：
- `callAtEntity` / `callAtLocation` 已拥有归属时直执，否则投递并带超时等待（`platform/platform-bukkit/src/main/kotlin/taboolib/platform/FoliaScope.kt:171-188`）。
- `callGlobal` 同时识别全局 tick 上下文与经本件投递的全局链路；旧 Bukkit 主线程直接直执（`FoliaScope.kt:54-90`、`:140-145`）。
- `submitAtEntity` / `submitAtLocation` / `submitGlobal` 返回 `CompletableFuture`；插件禁用时以异常完成（`FoliaScope.kt:208-321`）。
- 协程变体 `withEntityScope` / `withLocationScope` / `withGlobalScope` 挂起等待，不占用调用方线程（`FoliaScope.kt:333-354`）。
- 同步等待超时由 `taboolib.folia.syncTimeoutMillis` 控制，默认 30000ms；超时抛带作用域定位的 `IllegalStateException`（`FoliaScope.kt:47-48`、`:395-414`）。
- 同步超时/中断会撤销尚未开始的任务，避免“调用方已失败、任务随后仍生效”（`FoliaScope.kt:387-413`）。
- 实体退役抛 `EntityRetiredException`（`FoliaScope.kt:12-17`）。

**反模式**：
- 在区域线程里 `callAtLocation` 访问另一个区域的位置并同步等待；跨区操作应拆分或使用 `submit*` + 后续回调。
- 把 `callGlobal` 当“任意线程安全”；它只保证全局状态，不保证实体/方块归属。

## `FoliaExecutor` / `FoliaAdapter`（框架内部能力）

插件代码通常**不应直接依赖** `FoliaExecutor`；它是 TabooLib 的平台内部适配层。了解其契约即可：

- `FoliaExecutor` 在静态初始化时加载 `FoliaAdapterImpl`，取得 async/region/global 三个 scheduler；全部成功后才发布 adapter（`platform/platform-bukkit/src/main/java/taboolib/platform/FoliaExecutor.java:37-51`）。
- 适配器实现全部直调公开 API：`Bukkit.getAsyncScheduler()`、`getRegionScheduler()`、`getGlobalRegionScheduler()`、`entity.getScheduler()`、`isOwnedByCurrentRegion`、`isGlobalTickThread`（`FoliaAdapterImpl.java:25-58`）。
- 热路径无反射；唯一反射点是初始化时按类名加载 adapter（`FoliaExecutor.java:53-63`）。
- 区域归属判断统一经 adapter 直调；缺失时抛错而不是误判为拥有（`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/util/FoliaExecutor.kt:23-42`）。

**反模式**：
- 在插件业务代码里反射 `Bukkit.isOwnedByCurrentRegion` 或自行探测 Folia 方法；使用公开归属 API。
- 依赖 `FoliaExecutor` 的字段做业务调度；使用 `PlatformScheduler` / 归属执行函数。

## 必须走哪条车道

| 操作 | 车道 | 说明 |
|------|------|------|
| 在线玩家名单、世界名单、计分板、广播遍历 | global | `callGlobal` / `submit` / `sync`；全局线程不拥有区域状态 |
| 实体传送、生命、属性、AI、装备、实体背包 | entity | 使用实体归属；跨区传送优先 `teleportAsync` |
| 方块读写、区块加载、位置锚点世界操作 | region(location) | 使用位置归属；`region()` 会快照位置 |
| DB、Redis、HTTP、文件 IO、纯计算 | async | 不触碰 Bukkit 世界/实体状态 |
| 全局状态快照后对实体操作 | global 取引用 → entity 车道操作 | 不要持有全局锁等待实体车道 |

证据：
- `submit` 在 Folia 非 async 时进入 `schedulerBackend.global()`（`platform/platform-bukkit-impl/src/main/kotlin/taboolib/platform/BukkitExecutor.kt:94-102`），即全局区域车道。
- `sync` / `runSync` 明确警告任务在 Folia 全局区域线程执行，不得访问实体/区域状态（`common-platform-api/src/main/kotlin/taboolib/common/util/SyncExecutor.kt:40-46`、`:58-63`）。
- 在线玩家名单/广播的线程责任说明（`module/bukkit/bukkit-util/src/main/kotlin/taboolib/platform/util/BukkitServer.kt:7-23`）。
- `PlayerSessionMap` 在区域线程不阻塞等待全局线程，改为投递初始化（`module/bukkit/bukkit-util/src/main/kotlin/taboolib/platform/util/PlayerSessionMap.kt:480-501`）。
- `PlayerScope.loadOnlinePlayers` 在区域化平台用 `callGlobal` 取名单快照（`module/database/database-ioc/src/main/kotlin/taboolib/expansion/ioc/scope/PlayerScope.kt:242-254`）。
- `TypeBossBar` 的创建、进度、`addPlayer` 收敛到玩家实体归属线程（`module/bukkit/bukkit-util/src/main/kotlin/taboolib/platform/lang/TypeBossBar.kt:64-82`）。

## 多区域真实竞争验收

**Paper / MockBukkit 不能证明 Folia 归属正确**。它们没有区域线程，单区域环境也可能因“只有一个 tick 线程”而偶然通过。

推荐最小验收矩阵：

1. **真实 Folia + 多线程**：`threaded-regions.threads` > 1（上游验收模板为 4），否则双区域可能串行，测不出竞争。
2. **双区域构造**：A 在出生点附近，B 在 +8192 方块；中间不加载区块，先各自在归属车道 `getChunkAt`，再在全局车道 `setChunkForceLoaded`，等待区域成型。
3. **归属互斥**：A 车道 `owns(A)=true && owns(B)=false`，B 车道反之。不要断言“A 永远同一线程”——区域会被调度到线程池中的任意空闲线程。
4. **真并发屏障**：A/B 两个归属任务各 countDown 自己的 latch 并等待对方 latch；单线程会超时。通过即证明两区域真并发。
5. **竞争压力**：批量混合提交 A/B 任务（上游为 200 个），每个任务同时断言 `owns(target)` 与 `!owns(other)`；统计零违例。
6. **跨区实体迁移**：A 区生成实体，`teleportAsync` 到 B，等待归属迁移后实体任务必须 `owns(B) && !owns(A)`。
7. **退役路径**：已移除实体提交 `submitEntityOwned`，主任务不得执行，`onRetired` 必须在有限时间内触发。
8. **全局车道不拥有区域**：在 `callGlobal` 中断言 `owns(A)=false && owns(B)=false`。
9. **错误用法**：区域线程调用 `sync` 应明确超时失败；全局线程调用 `sync` 应直接报错；`runSync` 在全局线程应直执。

上游验收证据：
- 测试类明示“必须在真实 Folia 服务端运行，Paper 无区域线程”（`userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaOwnedExecution.kt:21-31`）。
- 位置/实体归属、嵌套内联、退役回调、`sync` 超时、全局线程 `sync` 失败、`runSync` 直执（`TestFoliaOwnedExecution.kt:50-163`）。
- 双区域构造与归属互斥（`userspace/e2e-harness/src/main/kotlin/taboolib/e2e/TestFoliaMultiRegion.kt:49-100`）。
- 双区域并发屏障（`TestFoliaMultiRegion.kt:102-118`）。
- 200 个混合归属任务零串区（`TestFoliaMultiRegion.kt:120-138`）。
- 跨区 `teleportAsync` 后归属跟随（`TestFoliaMultiRegion.kt:140-166`）。
- 多区域退役路径（`TestFoliaMultiRegion.kt:168-185`）。
- 线程数配置（`userspace/e2e-harness/mc-testkit-folia-template/config/paper-global.yml:1-2`）。
- 测试体必须在独立非 tick 线程运行，否则阻塞等待会死锁（`userspace/e2e-harness/src/main/kotlin/taboolib/e2e/E2ERunner.kt:114-123`）。

**避免假绿**：
- 不能在 Paper 上把 Folia 用例标为 PASS；应返回 `Unsupported` / SKIP（`TestFoliaOwnedExecution.kt:29-31`）。
- 不能只比较线程名；区域可在线程间迁移，必须用 `isOwnedByCurrentThread` 断言归属。
- 不能用无限 `get()` / `await()`；每个 future 与 latch 都要有限超时。
- 全局车道阻塞探针必须在 `finally` 释放，否则测试自身会拖垮后续用例。
- 实体、区块、force-loaded 标记必须在 `finally` 清理，避免残留影响其他场景。

## Checklist

- [ ] 明确操作属于 global / entity / region / async 哪条车道
- [ ] 全局状态用 `isGlobalThread` / `callGlobal`，不用 `isPrimaryThread`
- [ ] 实体操作用实体归属；位置操作用位置归属
- [ ] 不长期复用 `region(location)` 的旧快照
- [ ] `onRetired` 只做轻量清理
- [ ] `supply*Owned` 的退役异常已处理
- [ ] 已拥有归属时不再排队同步等待
- [ ] Folia 验收使用真实 Folia + 多线程 + 双区域
- [ ] 测试有有限超时与 `finally` 清理

## References

- `common-platform-api/.../function/Plugin.kt`
- `common-platform-api/.../function/OwnedExecution.kt`
- `common-platform-api/.../service/PlatformIO.kt`
- `common-platform-api/.../service/PlatformScheduler.kt`
- `common-platform-api/.../util/SyncExecutor.kt`
- `platform/platform-bukkit-impl/.../BukkitIO.kt`
- `platform/platform-bukkit-impl/.../FoliaThreading.kt`
- `platform/platform-bukkit-impl/.../util/FoliaExecutor.kt`
- `platform/platform-bukkit/.../FoliaScope.kt`
- `userspace/e2e-harness/.../TestFoliaOwnedExecution.kt`
- `userspace/e2e-harness/.../TestFoliaMultiRegion.kt`
- Related cards: `07_scheduler.md`, `10_troubleshooting.md`, `14_testing.md`
