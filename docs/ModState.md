# Shared mod save data v1

Steam build 743506, Modding Foundation 1.8.13 and game extension 0.0.42. The optional service loads when the game starts a new character, loads a slot or saves. The game writes its own DAT. The service never edits that file.

## Players

Vortex Save Games groups _NNNN.dat with matching _NNNN.zmod (per-save variables) and _NNNN.zpos (UX position and facing). Keep these together for manual copies. Old saves can have neither companion. Restoring one backs up the replaced group and clears companions absent from the source.

Save/ZanGlobals.zmod holds settings shared across this installation. Restoring a character leaves it alone. Keep a separate backup of this file if moving installations. Disable mods in Vortex as usual. Unknown namespaces stay in the save for later use.

If verification fails, keep the original files together and restore a matching backup. A corrupt file is never silently overwritten. A valid companion from a different character is ignored at game load. Studio → Deployment → Saved mod data lists namespaces, schema versions and key names. It cannot change values.

## Native mod authors

Use the 32-bit C ABI in ZanState.h. Load the installed System/ZanState.dll once from the game directory outside DllMain. Use the named exports via GetProcAddress or link the import library. Keep the module loaded. Use the game thread. Unsubscribe before unloading a consumer. This does not add arbitrary code execution to JSON event mods.

Call ZanListen(callback,1). ZAN_NEW starts empty. ZAN_LOAD exposes the verified slot. Initialize a namespace with ZanSchema before writing. ZAN_SAVING runs after the native DAT closes and before the companion is committed. ZAN_SAVED confirms completion. ZAN_FAILED signals a rejected read or write. The integer slot is zero based. Use ZanListen(callback,0) to unsubscribe.

    void __cdecl onState(int eventId, int slot) {
        if (eventId != ZAN_LOAD && eventId != ZAN_NEW) return;
        if (!ZanSchema(ZAN_SLOT, "example", 1, nullptr)) return;
        if (!ZanRead(ZAN_SLOT, "example", "visits", nullptr, 0))
            ZanWrite(ZAN_SLOT, "example", "visits", "0");
    }

ZanRead returns the required buffer size including the terminator, or zero when absent. ZanWrite accepts a UTF-8 string or nullptr to delete a key. Call ZanFlushGlobals after global edits. Global changes are also flushed on successful saves. Register a migration callback with ZanSchema when increasing the version. Transform only that namespace with ZanRead and ZanWrite and return 1 to commit or 0 to roll back. Newer stored versions are refused. Stop writing if registration fails. Save normally to persist an upgrade.

Use your mod ID as namespace. Names and keys use 1–64 lowercase letters, digits, dot, underscore or hyphen. Maximum 16 KiB per value, 1024 keys per owner, 256 owners and 1 MiB per file. Namespaces isolate names, they do not sandbox native code. Files contain plaintext values. Do not store secrets.

System/ZanState.log records event ID, slot and success or failure. No companion is generated for an empty slot without previous data. Saves and logs remain local.

## JSON save rules

Use Tools 1.8.20 and game extension 0.0.49. Install a UTF-8 .zan.json source through Vortex. No native plugin is required from the author.

    {
      "version": 1,
      "modId": "visits",
      "state": [
        {"event": "NewGame", "key": "started", "set": 1},
        {"event": "LoadGame", "key": "loads", "add": 1},
        {"event": "Saving", "key": "saves", "add": 1, "when": {"key": "started", "equals": 1}}
      ]
    }

Vortex merges rules into Configs/ZanState.rules. ZanState applies each owner's rules in source order. The per-save namespace is script.visits for the example. Keys absent from a slot read as zero. LoadGame and NewGame update memory. Saving runs before the companion is committed, including autosaves. Failed saves roll back the Saving actions. NewGame never initializes an existing character. Disabling a mod retains its saved values.

Use signed 32-bit integers. Exactly one of set and add is required. The optional when compares an integer key from the same mod. Owners have at most 57 characters and keys at most 64. Use lowercase letters, digits, dot, underscore and hyphen. The first character must be alphanumeric. Limit each source to 128 rules and the combined file to 512 rules and 64 KiB. Invalid arithmetic skips that owner's batch. Studio shows names and versions, never values.

These counters are for save lifecycle rules. NPC interactions use the game's own saved modifier and inventory checks described in Events.md. They cannot read arbitrary companion variables during combat or dialogue.

A linked quest mirrors its giver modifier to quest.key before save rules run. Use that key in when.equals checks. See Events.md for the two-scene example.

## Command history

With Tools 1.8.26 and extension 0.0.58, Vortex Game Logs shows up to five dispatches or camera steps before a native trace. Open command log reads System/ZanCommands.log. Each entry contains UTC time, process ID, script fingerprint, line and decoded command or the retreat trigger index. The file rotates at 8 MiB and starts fresh on first dispatch per run. Command entries mark dispatch, not successful completion. From 0.0.63 the logger observes native retreat without changing the camera or NPC cleanup. Studio reports ZZ001 on hazardous fights.

## Fairy checks before loading

Steam 743506 with Foundation 1.8.33 and game extension 0.0.79 checks character selection and startup loads before the game restores inventory. Each saved fairy must match both the UID and CardId in the deployed table. A missing fairy, changed card or unreadable inventory blocks the slot. Empty slots still open New Game.

For a blocked slot, restore the original campaign or enable the missing mod and deploy again. Keep the DAT unchanged. System/ZanState.log records event 6 with the zero-based slot, UID and saved/current numbers. A current number of -1 means the UID is missing. Vortex displays one-based slots and can identify the owning mod when the profile has a matching reservation. This check does not migrate saves or verify spells.
