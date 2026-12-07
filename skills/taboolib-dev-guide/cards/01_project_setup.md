# Card 01: Project Setup

## When to Use

Load this card when:
- User asks about "项目搭建", "Gradle配置", "TabooLib依赖"
- Starting a new TabooLib plugin project
- Troubleshooting dependency or version issues
- Need to detect user's TabooLib version

## Core Idea

TabooLib 是 Gradle 驱动的插件框架。项目必须声明 TabooLib Gradle 插件、选择 TabooLib 版本、安装所需模块，并让插件 DSL 生成 `plugin.yml`。**始终先读用户项目的 `build.gradle.kts` / `settings.gradle.kts`，不要假设版本或 DSL 形态。**

## Recommended Pattern

### Gradle Configuration Structure

当前 WCPE 分支使用 `io.izzel.taboolib` 的 `2.0.39-wcpe.N` 系列 Gradle 插件（以用户项目声明为准）。模块通过类型安全数组安装，不再手写 `platform-bukkit`、`module-*` 字符串。

**File: `settings.gradle.kts`**

```kotlin
pluginManagement {
    repositories {
        mavenLocal()
        maven("https://maven.wcpe.top/repository/maven-releases/")
        maven("https://maven.aliyun.com/repository/public")
        maven("https://maven.wcpe.top/repository/maven-public/")
        mavenCentral()
        gradlePluginPortal()
    }
}
```

**File: `build.gradle.kts`**

```kotlin
import io.izzel.taboolib.gradle.Basic
import io.izzel.taboolib.gradle.Bukkit
import io.izzel.taboolib.gradle.BukkitUI
import io.izzel.taboolib.gradle.CommandHelper
import io.izzel.taboolib.gradle.I18n

plugins {
    kotlin("jvm") version "1.9.25"                    // 以用户项目为准
    id("io.izzel.taboolib") version "2.0.39-wcpe.4"   // 以用户项目为准
}

repositories {
    maven("https://maven.wcpe.top/repository/maven-releases/")
    mavenLocal()
    mavenCentral()
    maven("https://maven.wcpe.top/repository/maven-public/")
    maven("https://repo.tabooproject.org/repository/releases/")
}

java {
    toolchain { languageVersion = JavaLanguageVersion.of(17) }
}

taboolib {
    description {
        name("ExamplePlugin")
        desc("Example TabooLib plugin")
        contributors { name("YourName") }
    }
    env {
        install(Basic)
        install(Bukkit)
        install(BukkitUI)
        install(CommandHelper)
        install(I18n)
    }
    version { taboolib = "6.3.0-88720d8" } // 必须读取用户项目
}
```

说明：

- TabooLib 自身模块优先用 `env { install(...) }` 的类型安全数组。
- `taboo(...)` 只用于额外依赖（第三方库、独立 IoC 等）。
- `description { }` 用于生成 `plugin.yml` 等描述文件。
- `relocate(...)` 按需配置，不要盲目全局重定向 `taboolib`；先看用户项目与依赖要求。

### Plugin Main Class Structure

**File: `src/main/kotlin/com/example/plugin/ExamplePlugin.kt`**

```kotlin
package com.example.plugin

import taboolib.common.LifeCycle
import taboolib.common.platform.Awake
import taboolib.common.platform.Plugin
import taboolib.common.platform.function.info

object ExamplePlugin : Plugin() {

    @Awake(LifeCycle.ENABLE)
    fun enable() {
        info("Plugin enabled")
    }

    @Awake(LifeCycle.DISABLE)
    fun disable() {
        info("Plugin disabled")
    }
}
```

`Plugin` 是抽象类；`onLoad` / `onEnable` / `onActive` / `onDisable` 都可以重写。`@Awake` 与重写二选一，不要对同一阶段重复初始化。

### Plugin Metadata

`plugin.yml` 由 TabooLib Gradle 插件根据 `taboolib { description { ... } }` 生成。只有需要覆盖特殊字段时才手写 `src/main/resources/plugin.yml`；不要同时维护两份冲突的元数据。

需要显式控制时，最小内容如下：

```yaml
name: ExamplePlugin
version: 1.0.0
main: taboolib.platform.BukkitPlugin
api-version: "1.20"
```

`main` 指向 TabooLib 的 `BukkitPlugin`，不是你的 `Plugin` 子类。

## Detecting User's TabooLib Version

**Step 1**: Read `build.gradle.kts` / `settings.gradle.kts`
```kotlin
// Look for the Gradle plugin version and TabooLib runtime version
plugins {
    id("io.izzel.taboolib") version "..." // ← Gradle plugin
}
taboolib {
    version { taboolib = "..." }           // ← runtime
}
```

**Step 2**: Check imports and existing module installation
```kotlin
import taboolib.common.platform.*
import taboolib.module.configuration.*
```

**Step 3**: If version unclear, ask the user or mark APIs as "unverified"

## Common Mistakes

### ❌ Mistake 1: Using `compileOnly()` for TabooLib modules
```kotlin
dependencies {
    compileOnly("taboolib:platform-bukkit:6.2.0")  // ← WRONG!
}
```
**Why wrong**: TabooLib modules must be installed through the Gradle plugin so they are properly bundled.

**Fix**: Use `env { install(...) }` for TabooLib modules; `taboo(...)` only for extra dependencies.
```kotlin
taboolib {
    env {
        install(Bukkit)  // ← CORRECT
    }
}
```

### ❌ Mistake 2: Assuming relocation is always required
```kotlin
taboolib {
    version { taboolib = "6.2.0" }
    relocate("taboolib", "${project.group}.taboolib")  // ← not always correct
}
```
**Why wrong**: Relocation rules depend on the dependency and the user's project. Blindly relocating all of `taboolib` can break lookups and duplicate classes.

**Fix**: Add relocation only when the project or dependency requires it.
```kotlin
taboolib {
    version { taboolib = "6.2.0" }
    relocate("top.wcpe.taboolib.ioc", "${project.group}.ioc")  // ← only when required
}
```

### ❌ Mistake 3: Plugin main class extends JavaPlugin
```kotlin
class ExamplePlugin : JavaPlugin() {  // ← WRONG for TabooLib
    override fun onEnable() { }
}
```
**Why wrong**: TabooLib 用自己的 `Plugin` 基类与 `BukkitPlugin` 入口点管理跨平台生命周期。

**Fix**: Use TabooLib's `Plugin` class. `onEnable/onDisable` overrides are allowed; `@Awake` is preferred for multiple lifecycle entries.
```kotlin
object ExamplePlugin : Plugin() {  // ← CORRECT
    @Awake(LifeCycle.ENABLE)
    fun enable() { }
}
```

### ❌ Mistake 4: Assuming fixed TabooLib version
```kotlin
// In LLM-generated code
import taboolib.module.configuration.Config  // ← May not exist in user's version!
```
**Why wrong**: TabooLib APIs change across versions.

**Fix**: Always check the user's version first.
```kotlin
// Step 1: Read user's build.gradle.kts
// Step 2: Verify import exists in their project
// Step 3: If uncertain, mark as "unverified - check project"
```

## Minimal Example

```text
my-plugin/
├── build.gradle.kts
├── settings.gradle.kts
└── src/main/
    ├── kotlin/com/example/plugin/
    │   └── ExamplePlugin.kt
    └── resources/
        └── plugin.yml        # optional; usually generated
```

**`ExamplePlugin.kt`**:
```kotlin
package com.example.plugin

import taboolib.common.LifeCycle
import taboolib.common.platform.Awake
import taboolib.common.platform.Plugin
import taboolib.common.platform.function.info

object ExamplePlugin : Plugin() {
    @Awake(LifeCycle.ENABLE)
    fun enable() {
        info("Plugin enabled")
    }
}
```

## Checklist

Before generating project setup code:

- [ ] Read user's `build.gradle.kts` to detect Gradle plugin and TabooLib versions
- [ ] Read user's Kotlin version and Java toolchain
- [ ] Check existing `taboolib { env { install(...) } }` modules
- [ ] Check whether the project uses `taboo(...)` for extra dependencies
- [ ] Check whether relocation is already configured and why
- [ ] Verify plugin main class extends `Plugin`, not `JavaPlugin`
- [ ] Confirm generated `plugin.yml` points to `taboolib.platform.BukkitPlugin`

After generating project setup code:

- [ ] `./gradlew build` succeeds
- [ ] Generated JAR contains expected TabooLib modules
- [ ] Plugin loads without `ClassNotFoundException`

## Version-Specific Notes

**TabooLib 6.2.0+ / WCPE 2.0.3x**:
- Requires Java 17+
- Modules use type-safe `install(Basic)`, `install(Bukkit)`, `install(BukkitUI)` etc.
- `database-ioc` is installed with `install(IOC)`.
- The independent `top.wcpe.taboolib.ioc` is a different stack and must not be mixed with `database-ioc`.
- New command system with option support (`newParser = true`)

**TabooLib 6.1.x**:
- Java 11+ supported
- Older IoC annotations may differ
- Check wiki for version-specific migration notes

**TabooLib 6.0.x and earlier**:
- Significantly different API surface
- Recommend upgrading to 6.2.x+

## References

- Source code: `taboolib-gradle-plugin/` (WCPE fork), `taboolib/module/`, `taboolib/platform/`
- Related cards: `02_lifecycle.md`, `05_ioc.md`, `14_testing.md`
