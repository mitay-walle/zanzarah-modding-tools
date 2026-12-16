# ZanZarah Modding Tools

[Download ZIP from release](https://github.com/mitay-walle/zanzarah-modding-tools/releases/tag/v1.8.28) · [Nexus Mods](https://www.nexusmods.com/zanzarahthehiddenportal/mods/6)

Merge database changes, scene triggers and scripts in Vortex order. Add in-game settings, save mod state and play localized cutscenes with subtitles.

Install the [game extension](https://www.nexusmods.com/site/mods/2745) and deploy the release ZIP with Vortex. Keep the original game videos and decoder.

<a href="images/Tools-15-controls.png"><img width="420" src="images/Tools-15-controls.png" alt="UI Kit controls"></a>
<a href="images/Tools-15-items.png"><img width="420" src="images/Tools-15-items.png" alt="Inventory list"></a>

[Scripts](docs/Scripts.md) · [Events](docs/Events.md) · [Merging](docs/Merge.md) · [Save state](docs/ModState.md) · [Studio](https://github.com/mitay-walle/zanzarah-tools)

Run `npm ci` and `npm test` with Node.js 22. For the database tests, set `ZAN_GAME` to the game directory and run `npm run test:game`.

Original project code is licensed under GNU GPL v3.0 only. Third-party components, game assets and screenshots retain their respective rights. See the notices in [compiler](compiler/).
