# Vortex mod conflicts

## Players

Install compatible Modding Foundation and individual source mods in Vortex. Enable the ones you want. Use the Vortex conflict dialog to set Before / After rules and deploy. The later mod wins when two mods change the same field, pixel or WAV clip. Independent fields and pixels combine. Compatible subscriptions run in Vortex order, then the original script runs once.

Keep the chosen language and graphics packs enabled as the base. Disable older compiled copies of the same changes. If a patch reports a mismatched original value or asset hash, use a matching base version. Ordinary whole-file replacements follow Vortex rules. One texture can trigger a Vortex conflict even when edits touch different pixels.

To remove a change, disable its source in Vortex and deploy again. Studio is optional.

## Authors

Use Finalize mod → Build Vortex patch in standalone Studio for one project. Give the mod a unique lowercase ID. Install one .events.json, .zan.json or .zanmod.json per ZIP. The Vortex extension reads the mod ID, release and requirements and registers conflicts. Use extension 0.0.38 or later and compatible Tools. Keep unrelated loose files in a separate package.

Studio → Deployment shows the last deployed database records, contributors and event order from the default Vortex-MCP staging folder. It is read-only. Refresh after deployment. Only Vortex sets priority.

The six tables support existing fields only. Use Studio’s field names and en for Windows-1252 or ru for Windows-1251. Select the same encoding across projects. An optional top-level "requires":{"economy":"1.0.0"} checks minimum numeric major.minor.patch releases of other selected sources. Release defaults to 1.0.0. Use a unique lowercase modId or the filename stem. The compiler does not install dependencies.

For offline CLI checks, conflicting edits stop compilation. During Vortex deployment, the later mod determines whether a slot uses its direct replacement or the compatible subscriptions. See Events.md. Review scripts and test in game. Field checks do not prove gameplay semantics.

## Sprites and audio

Edit a copy of a loose asset, preserving the original texture format, dimensions and headers. Generate one source per edit with a distinct ID. Use forward slashes in the game path.

    node merge.cjs --asset menu-icons Resources/TEXTURES/MISC/BMS000M.BMP edited.bmp menu-icons.json

The generator records a SHA-256 base check and changed pixels for uncompressed 24/32-bit BMP or uncompressed 32-bit DDS. Include all affected color, mask and mip levels yourself. Different values on one pixel conflict. WAV files under Resources/Audio are whole-clip replacements. Audio mixing, compressed DDS, packed assets and automatic extraction of arbitrary Vortex ZIP changes are unsupported. Use Localization.md for movie audio and captions.

## Adding records

Use Modding Foundation 1.8.18 and game extension 0.0.47 or newer. Save the JSON source as UTF-8. Choose ru for a Windows-1251 game database or en for Windows-1252. The compiler rejects malformed UTF-8 and characters that cannot be stored in that database. Fix the indicated field or select the correct base language before trying again.

This example adds a text entry on Steam build 743506. It becomes visible when a mod refers to its UID.

    {
      "version": 1,
      "modId": "extra-text",
      "database": {
        "lang": "en",
        "add": [
          {"db": 2, "uid": "FEEE0001", "template": "11126631", "values": {"text": "Hidden grove"}}
        ]
      }
    }

Tables 1 through 6 contain fairies, text, spells, items, NPCs and dialogue. Use an unused eight-digit uppercase hexadecimal UID. Pick a template UID from the same original table. The new row inherits all fields except those supplied in values. A reference has uid and metadata. Script fields take an array of native command lines. Keep a final empty string for a trailing newline. Campaign imports can supply columns by field name to preserve layout variants.

Vortex decides between two creators of the same table and UID using a single record rule. The later definition wins as a whole. Separate field edits and event handlers run after creation. Declare a dependency on the creator and use expected for edits to a new record. Duplicate card IDs within a table must be resolved explicitly. Records append in source order. This step does not remove existing rows or change scene triggers.

## Scene triggers and campaigns

Extension 0.0.48 and Tools 1.8.19 support a scenes array. Supply the scene name without its .scn suffix, the SHA-256 of the entire base file, and edits. The key combines the original trigger ID and its zero-based occurrence. For example, 51:0 identifies the first trigger with ID 51. Set value to a complete trigger or null to remove it. New triggers may specify before with an original key. Omit before to append. Other scene sections remain unchanged. Vortex order resolves edits to the same key.

For campaign authors, database.sequence entries contain db, sha256, remove and order. The digest covers the original table. Removed UIDs must exist. Recreate a removed record with add to change its layout. Supply the intended UID order. Additional mods' records append after it.

Use author.cjs offline to build native script arrays. randomDeck creates alternative fairy decks. ifState, setState and hasCards use native NPC and inventory conditions. reward and fight emit native commands. These helpers use game commands and their original persistence rules. Ship the generated JSON only. No JavaScript runs in the game.

## Fairy portraits and profile numbers

Use Modding Foundation 1.8.32 and game extension 0.0.78 or later. Put the PNG next to the source under `icons/`. Add this top-level property to the mod JSON.

    "icons": [{"db": 1, "uid": "FEA000B0", "file": "icons/FEA000B0.png"}]

Use an existing UID to replace its portrait. For a new fairy, add its database row with the same UID and omit `values.cardId`. Supply portraits for every new fairy in the merged profile. Keep the mod ID and UID stable. Vortex order decides which portrait wins. The compiler crops the center to fill the square.

The extension keeps reservations beside the staging folder in `ZanFairyIds/zanzarahthehiddenportal/<profile-id>.json`. Keep this file when moving staging. Disabling a mod leaves its numbers reserved. Restore the mod before loading a save that owns its fairies. Reservations do not repair missing records or migrate old saves.

## Static scene models

Foundation 1.8.34 and extension 0.0.80 merge individual fields in Models_v3 and FOModels_v4. Use the same scene name and unmodified SHA-256 as trigger edits. Add a models array to that scene. Trigger edits are optional.

    "models": [
      {"section":"Models_v3","key":"35:0","values":{"position":[357,184,402]}}
    ]

Keys use the object ID and its zero-based occurrence in the original section. Vortex order decides overlapping fields. A vector counts as one field. The model name, position, direction and packed color merge independently. Models_v3 also has scale. FOModels_v4 has five parameters.

For insertion set add to true and provide all fields plus flags, the remaining 6 or 11 bytes as hex. Use the next occurrence number and optionally a before key from the original section. The compiler rejects inserts that would renumber an existing occurrence. Dynamic models and behavior references remain separate.
