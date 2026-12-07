# Card 05: IoC 容器与依赖注入

## When to Use

- 用户提到 "IoC", "DI", "@Component", "@Inject", "@Resource", "Bean", "注入失败"
- 需要实现 service / repository 分层
- 排查 "No bean found"、`lateinit` 未初始化、循环依赖
- 需要判断用 TabooLib 自带 `database-ioc` 还是独立 `top.wcpe.taboolib.ioc`

## Core Idea

TabooLib 生态里有**两套互不兼容的 IoC 栈**：

| 方案 | 坐标 / 包名 | 安装方式 | 典型入口 |
|---|---|---|---|
| TabooLib 自带 | `taboolib.expansion.ioc.*` / `database-ioc` | `taboolib { env { install(IOC) } }` | `@Component`、`@Resource`、`BeanContainer` |
| WCPE 独立 IoC | `top.wcpe.taboolib.ioc.*` | `taboo("top.wcpe.taboolib.ioc:taboolib-ioc:<version>")` + `relocate`，或 `top.wcpe.taboolib.ioc` Gradle 插件 | `@Component`、`@Inject`、`BeanContainer`、`IocTestContext` |

**第一原则：先看用户项目的 import。** 两套简单名相同，但注解包名不同；混用会导致“注解不生效 / No bean found”。不要在同一个项目里同时引入两套。

## Choose the Stack

### 用 TabooLib 自带 `database-ioc`

适合：

- 项目已经在用 `taboolib.expansion.ioc.annotation.*`
- 需要 `PLAYER` 作用域、`database-ioc` 既有集成
- 项目没有独立 IoC 的依赖

安装：

```kotlin
import io.izzel.taboolib.gradle.IOC

taboolib {
    env {
        install(IOC)
    }
}
```

### 用独立 `top.wcpe.taboolib.ioc`

适合：

- 项目明确依赖 `top.wcpe.taboolib.ioc:taboolib-ioc`
- 需要 `@Service` / `@Repository` / `@Controller`、条件装配、`@Configuration`/`@Bean`、`@PropertySource`、AOP、`@ThreadScope`、`@RefreshScope`、`IocTestContext`
- 需要编译期静态诊断或 `weaving(true)`

最小安装（Kotlin DSL）：

```kotlin
plugins {
    id("io.izzel.taboolib") version "<user-version>"
    id("top.wcpe.taboolib.ioc") version "0.2.1" // 以用户项目为准
}

taboolibIoc {
    autoTakeover(true)                       // 自动注入依赖 + 自动追加 relocate
    iocVersion("1.2.0-SNAPSHOT")             // 不写则读 taboolib.ioc.version，再回退插件内置版本
    targetPackage("com.example.plugin")      // 不写则按 taboolib.env.group / project.group 推导
    weaving(false)                           // true 时构建期织入具体类切面
    analysisFailOnError(true)
    analysisFailOnWarning(false)
}

taboolib {
    env {
        install(Basic)
        install(Bukkit)
    }
    version { taboolib = "<user-taboolib-version>" }
}
```

如果不用 Gradle 插件，手工方式是：

```kotlin
repositories {
    maven("https://maven.wcpe.top/repository/maven-public/")
}

dependencies {
    taboo("top.wcpe.taboolib.ioc:taboolib-ioc:1.3.0") // 以用户项目为准
}

taboolib {
    relocate("top.wcpe.taboolib.ioc", "${project.group}.ioc")
}
```

> 独立 IoC 的插件 ID `top.wcpe.taboolib.ioc` **不在 Gradle Plugin Portal**。必须在 `settings.gradle.kts` 的 `pluginManagement.repositories` 里加 `https://maven.wcpe.top/repository/maven-releases/`。

目标包推导优先级（源码 `TaboolibIocResolver.resolveTargetPackage`）：

1. `taboolibIoc.targetPackage`
2. `gradle.properties` 的 `taboolib.ioc.version` / `taboolib.env.group`
3. `taboolib { env { group = ... } }`
4. `project.group`

最终 relocate 目标是 `<目标包根>.ioc`；如果目标包与 `top.wcpe.taboolib.ioc` 存在前缀包含关系，会追加 `.ioc` 避免自 relocate。

## Independent IoC Patterns

### 组件与注入

```kotlin
import top.wcpe.yourplugin.ioc.annotation.Component
import top.wcpe.yourplugin.ioc.annotation.Inject
import top.wcpe.yourplugin.ioc.annotation.Service
import top.wcpe.yourplugin.ioc.annotation.Repository

@Repository
class PlayerRepository {
    fun findByUuid(uuid: String): PlayerData? = null
}

@Service
class PlayerService @Inject constructor(
    private val repository: PlayerRepository
) {
    fun get(uuid: String): PlayerData? = repository.findByUuid(uuid)
}
```

字段注入、方法注入都支持：

```kotlin
@Service
class OrderService {
    @Inject
    lateinit var playerService: PlayerService

    @Inject
    fun bindFormatter(formatter: TextFormatter) {
        // method injection
    }
}
```

### 生命周期回调

```kotlin
import top.wcpe.yourplugin.ioc.annotation.PostConstruct
import top.wcpe.yourplugin.ioc.annotation.PostEnable
import top.wcpe.yourplugin.ioc.annotation.PreDestroy

@Service
class PlayerService {
    @PostConstruct
    fun init() { }

    @PostEnable
    fun onEnable() { }

    @PreDestroy
    fun cleanup() { }
}
```

### 容器查询

```kotlin
import top.wcpe.yourplugin.ioc.bean.BeanContainer

val service = BeanContainer.getBean<PlayerService>()
val maybe = BeanContainer.getBeanOrNull<PlayerService>()
```

业务代码优先用注入；`BeanContainer` 只用于入口/框架边界，避免 Service Locator。

### 测试

独立 IoC 的测试入口是：

- `top.wcpe.taboolib.ioc.IocTestContext`：纯 JUnit 容器测试，不依赖 TabooLib 运行时。
- `top.wcpe.taboolib.ioc.test.TabooLibIocTest`：JUnit 5 扩展，模拟 TabooLib 生命周期并引导 IoC。

示例：

```kotlin
import org.junit.jupiter.api.Test
import top.wcpe.taboolib.ioc.IocTestContext

class PlayerServiceTest {
    @Test
    fun injectedServiceWorks() {
        val context = IocTestContext()
        context.register(PlayerRepository::class.java)
        context.register(PlayerService::class.java)
        val service = context.getBean(PlayerService::class.java)
        // assertions
    }
}
```

## TabooLib `database-ioc` Patterns

如果用户项目用的是 `taboolib.expansion.ioc.annotation.*`，按项目现有写法维护：

```kotlin
import taboolib.expansion.ioc.annotation.Component
import taboolib.expansion.ioc.annotation.Resource
import taboolib.expansion.ioc.annotation.PostConstruct

@Component
class PlayerService {
    @Resource
    lateinit var repository: PlayerRepository

    @PostConstruct
    fun init() { }
}
```

不要把它替换成 `@Inject`、`@Service`、`top.wcpe.*`，除非项目明确迁移到独立 IoC。

## Common Mistakes

### ❌ Mistake 1: 混用两套注解

```kotlin
import taboolib.expansion.ioc.annotation.Component
import top.wcpe.taboolib.ioc.annotation.Inject // ← 不同容器
```

**Why wrong**: 两套容器各自扫描自己的注解，混用会得到一个“有注解但永远不会被注入”的 Bean。

**Fix**: 先 `grep` 项目现有 import，统一到一套。

### ❌ Mistake 2: 注入非 Bean

```kotlin
data class PlayerData(val name: String)

@Service
class MyService {
    @Inject
    lateinit var data: PlayerData // ← data class 不是 Bean
}
```

**Fix**: 注入提供数据的 Service/Repository，或把 `PlayerData` 通过方法参数传入。

### ❌ Mistake 3: 在构造函数里使用尚未注入的字段

```kotlin
@Service
class MyService {
    @Inject
    lateinit var dependency: OtherService

    init {
        dependency.initialize() // ← 还没注入
    }
}
```

**Fix**: 用 `@PostConstruct`（独立 IoC）或项目对应生命周期回调。

### ❌ Mistake 4: 独立 IoC 没加仓库或插件版本

`top.wcpe.taboolib.ioc` 不在 Plugin Portal。只写 `plugins { id("top.wcpe.taboolib.ioc") version "..." }` 会报找不到插件。

**Fix**: 在 `settings.gradle.kts` 的 `pluginManagement.repositories` 增加 `maven.wcpe.top` releases。

### ❌ Mistake 5: 以为 `@PreDestroy` 对所有作用域都生效

独立 IoC 中 prototype / 自定义作用域 Bean 不参与容器关闭时的统一销毁；需要手动清理。

## Checklist

- [ ] 用 `grep -r "ioc.annotation" src/` 确认项目用的是哪套 IoC
- [ ] 同一项目只保留一套 IoC 注解
- [ ] 独立 IoC 已声明 `pluginManagement` 仓库
- [ ] 独立 IoC 的 `autoTakeover` 或手工 `taboo + relocate` 已配置
- [ ] 注入目标有 `@Component/@Service/@Repository/@Controller` 等标记
- [ ] 初始化逻辑放在 `@PostConstruct` / `@PostEnable`，不要放在 `init`
- [ ] 测试按栈选择 `IocTestContext` / `@TabooLibIocTest` 或 TabooLib 自带测试方式

## References

- TabooLib 自带 IoC：`taboolib/module/database/`
- 独立 IoC：`taboolib-ioc/README.md`、`taboolib-ioc-gradle-plugin/README.md`
- Related cards: `02_lifecycle.md`, `08_database.md`, `14_testing.md`
- Related recipes: `create_ioc_service.md`, `fix_ioc_injection_error.md`
