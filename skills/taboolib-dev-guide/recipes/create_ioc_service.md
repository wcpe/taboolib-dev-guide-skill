# Recipe: Create IoC Service

## Use When

- 需要实现 service / repository 分层
- 需要可测试、低耦合的组件
- 需要判断用哪套 IoC

## Required Checks

- [ ] `grep -r "ioc.annotation" src/` 确认项目使用 `taboolib.expansion.ioc` 还是 `top.wcpe.taboolib.ioc`
- [ ] 同一项目不混用两套注解
- [ ] 独立 IoC 已配置仓库、Gradle 插件或 `taboo + relocate`
- [ ] 检查用户现有 service / repository 命名与包结构

## Implementation Steps

### Step 1: 选择 IoC 栈

**TabooLib 自带 `database-ioc`**：

```kotlin
import io.izzel.taboolib.gradle.IOC

taboolib {
    env { install(IOC) }
}
```

**独立 `top.wcpe.taboolib.ioc`**：

```kotlin
plugins {
    id("io.izzel.taboolib") version "<user-version>"
    id("top.wcpe.taboolib.ioc") version "0.2.1" // 以用户项目为准
}

taboolibIoc {
    autoTakeover(true)
    iocVersion("1.2.0-SNAPSHOT")
    targetPackage("com.example.plugin")
    analysisFailOnError(true)
}
```

### Step 2: 创建 Repository

独立 IoC：

```kotlin
package com.example.plugin.repository

import top.wcpe.yourplugin.ioc.annotation.Repository
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

@Repository
class PlayerRepository {
    private val cache = ConcurrentHashMap<UUID, PlayerData>()

    fun findByUuid(uuid: UUID): PlayerData? = cache[uuid]

    fun save(data: PlayerData) {
        cache[data.uuid] = data
    }
}
```

TabooLib `database-ioc`：

```kotlin
import taboolib.expansion.ioc.annotation.Component

@Component
class PlayerRepository {
    // same shape
}
```

### Step 3: 创建 Service

独立 IoC：

```kotlin
package com.example.plugin.service

import top.wcpe.yourplugin.ioc.annotation.Inject
import top.wcpe.yourplugin.ioc.annotation.Service
import java.util.UUID

@Service
class PlayerService @Inject constructor(
    private val repository: PlayerRepository
) {
    fun get(uuid: UUID): PlayerData =
        repository.findByUuid(uuid) ?: PlayerData(uuid).also(repository::save)
}
```

TabooLib `database-ioc`：

```kotlin
import taboolib.expansion.ioc.annotation.Component
import taboolib.expansion.ioc.annotation.Resource

@Component
class PlayerService {
    @Resource
    lateinit var repository: PlayerRepository
}
```

### Step 4: 使用在命令中

```kotlin
@CommandHeader(name = "example")
object ExampleCommand {

    @Inject // 或 @Resource，取决于 IoC 栈
    lateinit var playerService: PlayerService

    @CommandBody
    val balance = subCommand {
        execute<ProxyPlayer> { player, _, _ ->
            val data = playerService.get(player.uniqueId)
            player.sendMessage("Balance: ${data.coins}")
        }
    }
}
```

## Verification Steps

1. `./gradlew build` 成功。
2. 起服后确认 Bean 被创建、注入成功。
3. 执行命令验证 service 可调用。
4. 关闭服务器确认 `@PreDestroy`（适用作用域）被调用。
5. 独立 IoC 项目额外运行 `./gradlew test`，可用 `IocTestContext` / `@TabooLibIocTest`。

## References

- Card: `05_ioc.md`
- 独立 IoC 文档：`taboolib-ioc/README.md`
- 相关 recipes：`fix_ioc_injection_error.md`
