# Hintz Manor - Clue-Style Murder Mystery Engine for Foundry VTT (V14)

![Foundry V14](https://img.shields.io/badge/Foundry-V14.363+-orange.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)

**Hintz Manor** transforms tactical map movement and combat turns into a deduction-driven murder mystery engine inspired by *Clue* / *Cluedo*, built natively for **Foundry VTT Version 14** with zero external dependencies or build steps.

---

## Key Features

- 🏰 **Unified 4-Level Manor Scene Importer**: Imports Hintz Manor as a single Foundry V14 multi-level Scene (**Basement**, **Ground Floor 1F**, **Upper Floor 2F**, **Roof**) with pre-extracted walls/doors, starter room Regions, and WebP map textures.
- 👥 **System-Agnostic 13-NPC Roster & Token Spawner**: Dynamically detects a valid Actor subtype for any active game system via `Actor.TYPES`, creates all 13 characters, and places their tokens in starting rooms.
- 🔒 **Spoiler-Proof Case Storage**: Secret culprit, weapon location, motives, relationships, and full GM turn logs live inside a hidden GM-only `JournalEntry` inaccessible to players.
- 🧭 **Cascading NPC Movement & BFS Pathing**: Evaluates co-travel odds, killer-only weapon/victim agenda vectoring, and novelty-weighted room exploration along a connected manor room graph.
- 🗡️ **Opportunity & Crime Trigger Engine**: Evaluates silent weapon pickup and isolated murder triggers with zero third-party sightline witnesses, then announces the discovery to Chat.
- 📑 **Detective Notebook & Formal Accusations**: Interactive player deduction sheet with cross-off matrix, personal notes, player-witnessed encounter logs, and Chat-adjudicated accusations.

---

## Usage

1. Install via manifest URL (`https://github.com/Jacobthompsonfisher-RP/hintz-manor/releases/latest/download/module.json`) and enable **Hintz Manor** in your Foundry V14 world.
2. Open the **GM Mystery Control Center** from the right-hand **Actors / Scenes / Settings** sidebar or **Token Controls** (`masks-theater` icon).
3. Click **1-Click Full Setup & Start** to import the 13 NPC Actors, create the 4-Level Manor Scene, spawn tokens, and start tracking!
4. Players open **Detective Notebook** from the **Journal Directory** header, **Settings**, or **Token Controls**.

---

## Developer Scripts

```bash
npm run check     # Syntax-check all native ES modules in scripts/
npm run package   # Create release module.zip with POSIX paths
```
