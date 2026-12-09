# Recipe: Create Scheduler Task

## Use When

- Need to run periodic background tasks
- Implementing auto-save or cleanup jobs
- Scheduling delayed actions

## Required Checks

- [ ] Verify task should run in ACTIVE lifecycle (not ENABLE)
- [ ] Determine if task should be async (IO), global (global state), or owned (entity/position)
- [ ] If Folia and the task touches entities/blocks, read `../cards/15_folia_threading.md`
- [ ] Check if periodic task needs cancellation on disable

## Implementation Steps

### Step 1: Create Scheduler Manager

**File**: `src/main/kotlin/<package>/scheduler/SchedulerManager.kt`
```kotlin
package com.example.plugin.scheduler

import taboolib.common.LifeCycle
import taboolib.common.platform.Awake
import taboolib.common.platform.Schedule
import taboolib.common.platform.function.submit
import taboolib.common.platform.function.submitEntityOwned
import taboolib.common.platform.function.supplyEntityOwned
import taboolib.common.platform.PlatformTask

object SchedulerManager {
    
    private var autoSaveTask: PlatformTask? = null
    
    // Start tasks when scheduler ready
    @Awake(LifeCycle.ACTIVE)
    fun startTasks() {
        // Periodic auto-save (every 5 minutes)
        autoSaveTask = submit(delay = 6000, period = 6000, async = true) {
            database.saveAll()
            submit(async = false) {
                console.sendMessage("§aAuto-saved!")
            }
        }
    }
    
    // Stop tasks on disable
    @Awake(LifeCycle.DISABLE)
    fun stopTasks() {
        autoSaveTask?.cancel()
    }
    
    // Declarative periodic task (global lane; global state only on Folia)
    @Schedule(period = 20, async = false)
    fun updateScoreboard() {
        // Runs every second on the global lane
        onlinePlayers.forEach { player ->
            submitEntityOwned(player) {
                updatePlayerScoreboard(player)
            }
        }
    }
}
```

### Step 2: Async Task with Callback

```kotlin
fun loadPlayerDataAsync(player: Player) {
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
```

### Step 3: Sequential Async Operations

```kotlin
import taboolib.common.platform.function.submitChain
import taboolib.common.platform.function.submitEntityOwned
import taboolib.common.platform.function.supplyEntityOwned

fun processTransaction(player: Player, amount: Int) {
    submitChain {
        // Step 1: Async database query
        val balance = database.getBalance(player.uniqueId)
        
        // Step 2: Entity-owned validation (do not use sync for entity state on Folia)
        val allowed = supplyEntityOwned(player) {
            if (balance < amount) {
                player.sendMessage("§cInsufficient balance!")
                false
            } else {
                player.sendMessage("§eProcessing transaction...")
                true
            }
        }.get(5, java.util.concurrent.TimeUnit.SECONDS)
        if (!allowed) {
            return@submitChain
        }
        
        // Step 3: Async database update
        async {
            database.deductBalance(player.uniqueId, amount)
        }
        
        // Step 4: Entity-owned confirmation
        submitEntityOwned(player) {
            player.sendMessage("§aPurchase successful!")
        }
    }
}
```

## Verification Steps

1. Build: `./gradlew build` → success
2. Start server → check logs for task execution
3. Wait for periodic task → verify it executes at correct interval
4. Stop server → verify tasks cancelled cleanly

## References

- Card: `07_scheduler.md`
- Folia: `15_folia_threading.md`
- Related cards: `02_lifecycle.md` (ACTIVE timing)
