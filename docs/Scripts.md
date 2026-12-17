# Native script mods

See [Vortex mod conflicts](Merge.md) for deployment and read-only inspection.

For independent subscriptions to item use and NPC interaction, follow [Native event mods](Events.md). Install each source through Vortex. Existing version 1 script projects still use the original single-project command.

Extract Studio.exe and the runtime folder together outside the game.
Run Studio.exe and select the game folder, or set ZAN_GAME before launch.
Studio runs directly from the extracted directory. The tray icon reopens
the editor, shows the application files or stops Studio. Running Studio again for the same game
reuses its tray icon. Closing the last editor tab stops Studio after five seconds. In a writable directory the launcher
saves last-launch.json and startup errors beside Studio.exe.
Source checkouts use Node.js 22 and npm.

Profiler opens a live process monitor. Pause stops polling. Export saves the
last 2,000 lines to a local file.

## Workspace and completion

Click the Studio logo to open the 3D workspace. The first visit loads the 3D editor and indexes
game assets. Use Script IDE to return. Select an NPC spawn before switching
to open its first event. The event selector lists existing nonempty slots.
Click **Local mod** beside Script IDE to create or open a saved mod.
Scripts, Database, Scenes and Window Designer share this selection.
Save a scene with Ctrl+S or download a separate copy with Export SCN.
Opening a folder or archive for reference keeps the active mod selected.

Press Ctrl+Space or type a dot. Suggestions depend on the argument. For
example, say offers translated dialogue, goto offers labels,
lookAtTrigger.-1. lists current scene triggers, changeWaypoint filters to
waypoints, and deployNpcAtTrigger offers NPCs after the trigger number.
The designer suggests @keys from the current translation catalog and English,
and actions from the current controls. Native dialogue uses table 06 IDs.

Right-click a command or argument and choose Change, or press Alt+Enter.
Ctrl+. opens Quick Actions. Choose Change there for the same completion list.
Enter replaces the current token. Escape dismisses the list. Ctrl+Z undoes the edit.
Type part of a translated line to search. Hover the inserted text for the dialogue ID.
Repeated translations carry a number to distinguish them. Existing dialogue only
is supported. The script editor does not write new strings to table 06.

The explorer reads names from table 02 and keeps internal codes searchable.
Badges use known Init model families or NPC behaviour. Unknown or mixed models
can retain a generic icon. Diagnostics stay open below the cursor explanation.

Command view displays known enum values by name. playAnimation.Talk0.-1
exports as A.13.-1. Unknown numeric values stay numeric. Click Opcodes or Commands beside the script title to switch views.
Hold F4 while editing to preview the other view. Release it to restore the editor, selection and undo history. Mappings use the zzio AnimationType and CardType
definitions and zzre NPCScript and DialogScript dispatchers.

In the Vite editor mount the game and use Panels → Script IDE
or open Data/_fb0x04.fbs or Data/_fb0x05.fbs.

Select a script, browse commands and press Ctrl+Space for completion. Save script and Ctrl+S both save the current script to the local project.
Later edits update it automatically. More actions → Remove script from project
excludes it from the build and keeps the editor draft. Choose More actions → Save project source for a portable .zan.json project.
Open mod loads that source. Validate checks the project locally without launching the game.
In the standalone Studio window, Database → Save (Ctrl+S) stages installed-game
edits in the same project as Scripts. The same browser profile and game folder remember the active mod.
Use Save project source for a backup or to move between browsers.
Open mod restores that source into the selected mod.
The local Global Mod campaign uses its own source files and compiler.

For a structured patch choose More actions → Finalize mod → Build Vortex patch. Use a unique mod name. For a complete file replacement choose Build mod ZIP instead. Choose a mod folder if you want to add
assets such as saved scenes under Resources/Worlds. Select a dedicated mod
folder with Resources, Data, Configs or System subfolders, never the game folder.
Saved scenes and the saved Window Designer layout travel with project source.
Build mod ZIP includes saved scenes and lets you deselect the layout.
Additional files from the chosen folder only enter the ZIP.
Build mod ZIP combines the changes and stops on duplicate paths or edits to the
same event in both editors. Reload Studio after changing deployed mods.

The game executes its own opcodes on item use or NPC Trigger, Init, Update,
Defeated and Victorious events. Source JSON is build input only. Use existing
nonempty script slots and dot-separated arguments. Lines starting with // are
comments. View opcodes switches between command names and compact instructions.
A version 1 project has a scripts array. Each entry contains an id
(table-hexUID-cell), source and an optional expected original opcode string
with LF newlines. Keep expected to detect conflicting edits. Checks use
observed event signatures and dialogue and label references. They cannot
prove game logic or all parameter ranges correct.

## Test mod

Choose More actions → Load sample mod, then Finalize mod → Build mod ZIP. Healing.zan.json changes modifyWizform.0.20
to modifyWizform.0.50 on 23173793 and 50 to 100 on 99D2B4A3.
Install the resulting ZIP into an isolated Vortex profile, enable and deploy
with the game closed. Use each healing item on a fairy missing more than
100 health. Compare the health increase with the unmodified game. Disable
the test mod, deploy again and restart to restore the previous table.

For Vortex deployment, distribute the saved .zan.json source in its own ZIP and follow [Merge mods](Merge.md). For manual compilation, only changed tables ship, each as a complete FBS file. Two ZIPs replacing
the same table conflict. Combine their script entries into one source project
and rebuild from a clean base. Share the source to avoid distributing game data.
Dialogue table 06 is read only.

## Build from the installed Modding Foundation folder

From System/ZanScripts run this with Node.js and a new output path.

    node build.cjs Healing.zan.json "%USERPROFILE%\Downloads\Healing.zip"

The CLI reads the adjacent game installation or ZAN_GAME. It refuses to overwrite
existing output. The Studio MCP tool validate_script_mod accepts the project
as a JSON string in source and reports changed paths and byte counts in memory.
Run node IDE/native.test.cjs from the Studio directory on the original test base.

## Following commands in Scripts

Red counts on Script IDE and Scripts include errors across all loaded scripts and local edits, even when the tree is filtered. Click the count beside Scripts to jump to the next error. NPC rows total their events. Warnings stay in the diagnostics list.

Focus the code editor or use its context menu.

| Shortcut | Action |
| --- | --- |
| F12 | Follow a label from a choice or jump. On fight, open the NPC outcome script. If both exist, choose Defeated or Victorious. |
| Alt+Left | Return to the previous script and cursor position. |
| Ctrl+Alt+End | Refresh recent commands from System/ZanCommands.log and jump to the latest. |
| Ctrl+Alt+Left / Right | Step backward or forward through the snapshot in execution order, across actors. |
| F8 | Show the latest game crash with matching Vortex context and up to five recorded steps. |

A source link shows a possible path. Executed steps can interleave unrelated NPCs. The snapshot reads the last 256 KiB. Commands shared by several scripts, changed drafts and unknown hashes stay in the status bar without selecting a guessed location. F8 matches the crash timestamp and trace hash to the local Vortex journal. Read-only code blocks use the script editor's syntax colors and deployed line numbers. Switch between Readable (names), Numeric (command names with numeric arguments) and Opcodes (compact commands). This affects only the report. Earlier crashes can lack command history. Vortex Technical details keeps the original stack.

## NPC duels and retreat

`fight.23.SingleOpponent` compiles to `*.23.0`. The encounterType argument selects one opponent (0) or MultipleOpponents (1) with eligible nearby NPCs. Existing undocumented -1 values remain numeric. Arena 23 has an escape light (scene trigger 45). Check reachability in play.

Arena -1 selects from a pool based on the primary NPC's first fairy. Hover the arena to see candidate IDs. ✓ indicates an exit, × no exit, and ? missing or unreadable data. Studio uses a literal slot-zero assignment in Init. Conditional or changing decks may require checking every level band. For the Tiralin goblin, level 5 gives 220, 223 or 229 in single mode. All three lack exits in the tested Steam install.

### ZZ001 · NPC retreat may crash

A dialogue fight at a normal NPC start point (type 3) can reach the retreat camera without a world attack trigger. On Steam 743506, stepping into the arena's escape light with world trigger -1 can crash the game. Choose an arena without Escape (45). The second fight argument controls opponent count only.

Studio marks the fight line as an error for a known type 3 placement and a warning for unknown or attack-only placements. A type 8 placement alone does not establish safety. Reload Scripts after deploying scenes or mods. Inspect the selected arena and script before testing on a disposable save. Validation checks script projects against deployed scenes. External archives and direct Vortex imports bypass Studio.

Keep the decision to remove an NPC in its own script. Defeated runs when the NPC loses. Retreat is a separate path. Vortex 0.0.63 restores native behavior and records commands without intervening in the outcome. The earlier camera overrides could remove or preserve NPCs unexpectedly. Existing saves are left untouched.

The private regression case uses Endeva, Forest Owl D2600234, scene 2411 trigger 83, Trigger line 9. Normal conversation is the first choice. The second choice begins an intentionally unsafe duel. Never publish this fixture. Use F8 to inspect a captured crash, or open Game Logs in Vortex.

## Reviewing a script patch

Use Open mod for a version 1 database patch containing NPC or item script changes.
The funnel switches between all entries and changes in the active mod.
In Scripts it shows included events. Database includes affected records.
In Assets it shows saved scenes. Window Designer compares widgets with the sample.
An imported ZZ001 error opens the affected event at the risky fight command.
Save project source preserves the patch and its dialogue rows. An additional
layout, scene or database edit makes this a Studio project backup.
Use the Vortex merge pipeline for the patch. Full ZIP compilation from
an imported database patch is unavailable in this editor.
