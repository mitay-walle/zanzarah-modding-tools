# Native event mods v1

Modding Foundation combines subscriptions before exporting one patch. The game runs the resulting native instructions when the event occurs. No background service or JavaScript runs in game.

For automatic deployment, put each subscription in its own ZIP and follow [Merge mods](Merge.md). The CLI below is available for offline builds.

## Linked quests

Requires Modding Foundation 1.8.21 and game extension 0.0.51. Start with the local Tiralin example in [Tiralin-trial.zan.json](Tiralin-trial.zan.json). This example targets the stock Steam NPCs, with Russian Localization 1.3. Keep it separate from a campaign that replaces those scripts.

A single NpcInteraction handler can own a giver and a defeat target. Set quest.key to the name used by save rules. Set quest.scene and quest.trigger to the giver's placement. Set quest.defeat to the opponent's uid, scene, trigger and expected Defeated script. The handler's expected field still checks the giver's Trigger script. Supply a reward item and amount. Optional when and commands run only at acceptance.

| Stage | Event | Result |
| --- | --- | --- |
| 0 | Talk to the giver | Arm the opponent in the other scene and set the giver to 1 |
| 1 | Defeat that opponent | Set both stages to 2 |
| 2 | Return to the giver | Award the item and set the giver to 3 |
| 3 | Talk or win again | Run the usual scripts without a second reward |

The game stores each stage in its NPC modifier. Vortex order picks one owner for each linked pair. The compiler checks both scene placements, empty initial modifiers and original scripts. Use distinct scenes, a unique placed NPC per role and a still-available opponent. Victory before acceptance does not count. A story opponent may leave permanently, so use a separate save from before the encounter.

The Tiralin example uses the goblin at scene 232 trigger 14, Siamus at scene 231 trigger 55 and five units of item 0. It adds no new dialogue. Compilation and scripted transitions have been verified on copies. Play through the encounter before distribution.

The stage is copied to the named key before LoadGame and Saving rules. NewGame starts at zero. Keys are read-only to the mod's JSON actions. Other companion variables cannot drive live dialogue. Removing a mod preserves native quest stages in the game save.

Local reference for reward commands is Studio's zzdocs snapshot at revision 85faac2cab73252fd40144646f6b6c33d42f8547, internal/script commands/givePlayerCards.md. The modifier reader follows zzio/GameStateMod.cs and the Steam save layout checked against the local slots.

## Conditional quests

Use game extension 0.0.49 with Modding Foundation 1.8.20. The example below is a compiler fixture for a stock NPC. Verify the NPC's initial modifier and scene placement in game before using it. A modifier belongs to the placed NPC, so the same NPC template in different scenes can award separately.

    {
      "version": 1,
      "modId": "visitor",
      "handlers": [{
        "event": "NpcInteraction",
        "uid": "8B410394",
        "expected": "!.6D341F95.0\n#\n",
        "when": {"item": 1, "amount": 1},
        "quest": {"from": 0, "to": 1, "reward": {"item": 0, "amount": 1}}
      }]
    }

The optional when checks inventory without consuming an item. Use numeric item IDs, not table UIDs. Amount defaults to one. The quest checks the current NPC modifier, runs optional dialogue commands, grants the optional reward and advances the modifier. The original interaction always follows. A player already at stage 1 skips this reward. Stages are integers 0 through 255 and must increase. Do not reuse a modifier addressed by other scenes or scripts. The compiler rejects local NPC scripts already using it. Only one quest handler owns that NPC's modifier. Vortex order decides competing owners. Ordinary greetings still stack. Existing saves retain native modifier changes when a mod is disabled.

See ModState.md for separate integer variables on new game, load and save.

## First subscription

Save this as `small-heal.events.json`. It adds five points of healing before the original twenty on the Steam 743506 small balm.

```json
{
  "version": 1,
  "modId": "small-heal",
  "handlers": [
    {
      "event": "ItemUsed",
      "uid": "23173793",
      "expected": ";.0.20\n",
      "order": 0,
      "commands": ["modifyWizform.0.5"]
    }
  ]
}
```

In PowerShell, from the game folder, point the compiler at a clean base or the chosen total conversion before deploying any generated patch. Use Node.js 22.

```powershell
$env:ZAN_GAME = (Get-Location).Path
node .\System\ZanScripts\build.cjs --events "$env:TEMP\events-v1.zip" .\small-heal.events.json
```

Pass additional event JSON paths after the first. Use a fresh output name each time. Install the generated ZIP through Vortex. Replace the previous generated patch as a unit. To disable one subscription, rebuild from the same unpatched base without that input. To disable all, remove the generated patch and redeploy. Keep event sources outside the game.

## Contract

| Event | Native script | Supported commands |
|---|---|---|
| ItemUsed | Item use, table 4, cell 4 | `modifyWizform.0.N` for healing or `modifyWizform.1.N` for XP |
| NpcInteraction | NPC Trigger, table 5, cell 1 | `say.UID.0` or `say.UID.1` using an existing dialogue |
| NpcModelReady | NPC Init, table 5, cell 2 | One `startActorEffect.0` or `startActorEffect.1` after the leading model command |
| NpcDefeated | NPC Defeated, table 5, cell 4, player wins | `playSound.0` or the same dialogue commands as NpcInteraction |

NpcModelReady requires one leading setModel and no existing actor effect. A second owner is an error. For example, NPC 837B7934 has `C.d000s00m\n` on the Steam base. NPC 52107C84 has `a.49\na.41\n-\n` in its defeat script. These placements have compiler tests. Check visuals and sound in game. Recurring Update and the player-loss script remain restricted.

Use uppercase eight-digit hexadecimal UIDs. N is a positive integer of at most nine digits. Choose game-appropriate values. Use Studio to inspect the exact original native opcodes for `expected`, including the final newline. CRLF and LF are equivalent.

Each mod has one unique lowercase ID and at most one handler per event and UID. Lower integer order runs first, default zero. Ties use ascending mod ID. Commands keep their declared order, including identical effects from different mods. The original script runs last, once. Handlers cannot branch, cancel or replace the original. Changed bases, unknown events, missing targets and duplicate subscriptions stop the build before output.

For example, the Steam NPC `8B410394` has Trigger source `!.6D341F95.0\n#\n`. A handler using `say.6D341F95.1` adds a line before that script. Validate dialogue timing and gameplay in game. The compiler checks structure and references.

## Cutscenes

Tools 1.8.5 registers HD cutscenes and localized cutscene audio under Settings → Mods → Other. Changes take effect at the next movie open. Both default on. Missing or incompatible assets fall back to the game. The two preferences are `mod.video.hd` and `mod.video.dub`.

Native rendering mods can observe playback through the loaded Tools wrapper. Look up `_ZanVideoStateV1@4` in the already loaded binkw32.dll. The signature is `HANDLE (__stdcall *)(BOOL playing)`. Pass TRUE for playing and FALSE for idle. An absent export or null result means observation is unavailable. Each returned handle belongs to the caller. Close it once on teardown.

The handles signal the current state, not a queue of transitions. Playing begins after successful movie setup. Idle resumes after the last open movie closes, including early skips. Poll with `WaitForSingleObject(handle, 0)` on the render thread. Never wait for the movie to finish on that thread. No callback, replacement decoder or second movie hook is needed.

## Settings events

With the UX Overhaul Mods page installed, put a JSON array at `Configs/ZanUI/Settings/weather.json` in the mod. Use a unique filename per mod. Leave Mods.json and the game executable alone.

```json
[{"id":"rain","en":"Rain","ru":"Дождь","enabled":true}]
```

On ModsOpening the shared UI reads these files in filename order and adds one Other tab. Use 1–31 lowercase ASCII letters, digits or hyphens starting with a letter for owner and setting IDs. Include an English label. Russian falls back to English. Limits are 16 toggles and 16 KiB per file and 128 additional toggles total.

Read `Configs/mod.weather.rain.cfg` as a single ASCII 0 or 1. Until the first change use the declared default. The shared UI writes the preference and raises `ZanUI.Game.PreferenceChanged(string key, bool value)` after successful persistence, including for the three original preferences. Existing managed consumers can subscribe and unsubscribe with += and -=. The key is `mod.weather.rain`. This registers a control only. The consuming mod implements the behavior. No plugin loader is installed by the settings file.

Reference: zzdocs revision `85faac2cab73252fd40144646f6b6c33d42f8547`, `internal/Scripts.md`, `internal/script commands/modifyWizform.md` and `internal/script commands/say.md`. Record examples were checked against the local Steam tables.

## Save lifecycle

See [Shared mod save data](ModState.md) for native new-game, load and save events, global variables and schema migrations.
