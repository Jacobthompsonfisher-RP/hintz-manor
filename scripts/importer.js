import { DEFAULT_ROOMS, HINTZ_MANOR, MANOR_FLOORS, NPC_ROSTER } from './data.js';

/**
 * Importer handles system-agnostic 13-NPC Actor creation, unified V14 Multi-Level Scene import,
 * starter Region placement, and initial NPC token spawning.
 */
export class Importer {
  /**
   * Resolves a valid Actor subtype for the active game system using Foundry V14's Actor.TYPES.
   * Excludes CONST.BASE_DOCUMENT_TYPE ('base') which cannot be instantiated in most systems.
   * @returns {string}
   */
  static getValidActorType() {
    const rawTypes = Array.isArray(Actor.TYPES)
      ? Actor.TYPES
      : Object.keys(game.system?.documentTypes?.Actor || {});

    const baseType = CONST?.BASE_DOCUMENT_TYPE ?? 'base';
    const validTypes = rawTypes.filter(t => t && t !== baseType && t !== 'base');

    const preferred = ['npc', 'monster', 'adversary', 'enemy', 'character', 'pc', 'hero', 'investigator', 'person'];
    return preferred.find(t => validTypes.includes(t)) ?? validTypes[0] ?? Actor.defaultType;
  }

  /**
   * Resolves an existing Actor for an NPC roster entry by flag first, then exact name.
   * @param {Object} npc
   * @returns {Actor|undefined}
   */
  static findActorForNPC(npc) {
    return game.actors?.find(
      a => a.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npc.id || a.name === npc.name
    );
  }

  /**
   * Imports all 13 Hintz Manor NPCs into game.actors, backfilling flags on any existing matches.
   * @returns {Promise<Actor[]>} All 13 resolved Actor documents
   */
  static async importAllActors() {
    if (!game.user.isGM) return [];

    const actorType = this.getValidActorType();
    const resolvedActors = [];
    const toCreate = [];

    for (const npc of NPC_ROSTER) {
      const existing = this.findActorForNPC(npc);
      if (existing) {
        if (!existing.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID)) {
          await existing.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID, npc.id);
        }
        resolvedActors.push(existing);
      } else {
        toCreate.push({
          name: npc.name,
          type: actorType,
          img: npc.avatar || 'icons/svg/mystery-man.svg',
          prototypeToken: {
            name: npc.name,
            actorLink: true,
            sight: { enabled: true }
          },
          flags: {
            [HINTZ_MANOR.ID]: {
              [HINTZ_MANOR.FLAGS.NPC_ID]: npc.id,
              role: npc.role,
              category: npc.category,
              personality: npc.personality,
              startingRoom: npc.startingRoom
            }
          }
        });
      }
    }

    if (toCreate.length === 0) {
      ui.notifications.info(`${HINTZ_MANOR.TITLE}: All ${NPC_ROSTER.length} NPC Actors are ready.`);
      return resolvedActors;
    }

    let created = [];
    try {
      created = await Actor.createDocuments(toCreate);
    } catch (batchErr) {
      console.warn(`${HINTZ_MANOR.TITLE} | Batch Actor.createDocuments failed, falling back to single create:`, batchErr);
      for (const payload of toCreate) {
        try {
          const doc = await Actor.create(payload);
          if (doc) created.push(doc);
        } catch (singleErr) {
          console.error(`${HINTZ_MANOR.TITLE} | Failed creating Actor "${payload.name}" (type "${actorType}"):`, singleErr);
        }
      }
      if (created.length === 0) {
        ui.notifications.error(`${HINTZ_MANOR.TITLE}: Failed creating NPC Actors for system "${game.system.id}" (type "${actorType}").`);
        return resolvedActors;
      }
    }

    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Imported ${created.length} NPC Actors (type "${actorType}").`);
    return [...resolvedActors, ...created];
  }

  /**
   * Imports Hintz Manor as a unified 4-Level Foundry V14 Scene with backgrounds, walls, doors,
   * starter room Regions, and optionally spawns the 13 NPC tokens.
   * @param {Object} [options]
   * @param {boolean} [options.spawnTokens=true]
   * @returns {Promise<Scene|null>}
   */
  static async importManorScene({ spawnTokens = true } = {}) {
    if (!game.user.isGM) return null;

    const response = await fetch('modules/hintz-manor/data/manor-geometry.json');
    if (!response.ok) {
      ui.notifications.error(`${HINTZ_MANOR.TITLE}: Could not load manor-geometry.json (${response.status}).`);
      return null;
    }
    const geometry = await response.json();

    const groundSpec = geometry.Hintz1f?.resolution || { pixels_per_grid: 100, map_size: { x: 60, y: 48 } };
    const ppg = groundSpec.pixels_per_grid || 100;
    const width = (groundSpec.map_size?.x || 60) * ppg;
    const height = (groundSpec.map_size?.y || 48) * ppg;

    const sceneFields = foundry.documents?.BaseScene?.schema?.fields || {};
    const levelFields = foundry.documents?.BaseLevel?.schema?.fields || {};
    const wallFields = foundry.documents?.BaseWall?.schema?.fields || {};
    const regionFields = foundry.documents?.BaseRegion?.schema?.fields || {};

    const levelsData = MANOR_FLOORS.map((floor, index) => {
      const levelPayload = {
        name: floor.name,
        sort: index * 100,
        elevation: { bottom: floor.bottom, top: floor.top },
        background: { src: floor.img },
        flags: {
          [HINTZ_MANOR.ID]: {
            [HINTZ_MANOR.FLAGS.FLOOR_KEY]: floor.key
          }
        }
      };

      const texturesSchema = levelFields.textures?.fields;
      if (texturesSchema?.background) {
        levelPayload.textures = { background: { src: floor.img } };
      }

      return levelPayload;
    });

    const sceneData = {
      name: HINTZ_MANOR.TITLE,
      width,
      height,
      padding: 0.05,
      grid: {
        size: ppg,
        type: CONST.GRID_TYPES.SQUARE,
        color: '#000000',
        alpha: 0.2
      },
      tokenVision: true,
      fogExploration: true
    };

    if ('levels' in sceneFields) {
      sceneData.levels = levelsData;
    }
    if ('background' in sceneFields) {
      sceneData.background = { src: 'modules/hintz-manor/assets/maps/Hintz1f.webp' };
    }

    const scene = await Scene.create(sceneData);
    if (!scene) {
      ui.notifications.error(`${HINTZ_MANOR.TITLE}: Scene creation failed.`);
      return null;
    }

    // Match created Level documents back to MANOR_FLOORS and verify background.src
    const levelDocs = Array.from(scene.levels || []);
    const floorLevelMap = new Map();

    for (let i = 0; i < MANOR_FLOORS.length; i++) {
      const floor = MANOR_FLOORS[i];
      const levelDoc =
        levelDocs.find(l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floor.key) ||
        levelDocs.find(l => l.name === floor.name) ||
        levelDocs[i];

      if (levelDoc) {
        floorLevelMap.set(floor.key, levelDoc);
        if (!levelDoc.background?.src) {
          await levelDoc.update({ 'background.src': floor.img });
        }
      }
    }

    const groundLevel = floorLevelMap.get('Hintz1f') || levelDocs[0] || null;
    if ('initialLevel' in sceneFields && groundLevel) {
      await scene.update({ initialLevel: groundLevel.id });
    }

    // Build Walls & Doors across all 4 floors
    const allWalls = [];
    for (const floor of MANOR_FLOORS) {
      const floorGeo = geometry[floor.key];
      if (!floorGeo) continue;

      const levelDoc = floorLevelMap.get(floor.key);
      const scopeFields = {};
      if ('levels' in wallFields && levelDoc) {
        scopeFields.levels = [levelDoc.id];
      } else if ('level' in wallFields && levelDoc) {
        scopeFields.level = levelDoc.id;
      }
      if ('elevation' in wallFields) {
        scopeFields.elevation = { bottom: floor.bottom, top: floor.top };
      }

      for (const c of floorGeo.walls || []) {
        allWalls.push({ c, door: 0, ds: 0, ...scopeFields });
      }
      for (const door of floorGeo.doors || []) {
        allWalls.push({ c: door.c, door: 1, ds: door.ds ?? 0, ...scopeFields });
      }
    }

    if (allWalls.length > 0) {
      await scene.createEmbeddedDocuments('Wall', allWalls);
    }

    // Create starter Room Regions on Ground Floor
    const regionDocs = DEFAULT_ROOMS.map(room => {
      const regionData = {
        name: room.name,
        color: room.color,
        shapes: [{
          type: 'rectangle',
          x: room.x,
          y: room.y,
          width: room.width,
          height: room.height
        }]
      };
      if ('levels' in regionFields && groundLevel) {
        regionData.levels = [groundLevel.id];
      } else if ('level' in regionFields && groundLevel) {
        regionData.level = groundLevel.id;
      }
      if ('elevation' in regionFields) {
        regionData.elevation = { bottom: 0, top: 10 };
      }
      return regionData;
    });

    try {
      await scene.createEmbeddedDocuments('Region', regionDocs);
    } catch (regionErr) {
      console.warn(`${HINTZ_MANOR.TITLE} | Could not create starter Regions automatically:`, regionErr);
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Scene created, but starter Regions skipped (${regionErr.message}).`);
    }

    if (spawnTokens) {
      await this.spawnNPCTokens(scene);
    }

    await scene.view();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Imported 4-level Manor Scene with ${allWalls.length} walls/doors!`);
    return scene;
  }

  /**
   * Spawns any missing Hintz Manor NPC tokens into their starting rooms on the target scene.
   * @param {Scene} [scene=canvas.scene]
   * @returns {Promise<TokenDocument[]>}
   */
  static async spawnNPCTokens(scene = canvas?.scene) {
    if (!game.user.isGM || !scene) return [];

    const actors = await this.importAllActors();
    const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
    const groundLevel = Array.from(scene.levels || []).find(
      l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'Hintz1f' || l.name === 'Ground Floor (1F)'
    ) || Array.from(scene.levels || [])[0];

    const gridSize = scene.grid?.size || 100;
    const roomCounts = new Map();
    const toSpawn = [];

    for (const npc of NPC_ROSTER) {
      const actor = actors.find(
        a => a.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npc.id || a.name === npc.name
      );
      if (!actor) continue;

      const alreadyPlaced = scene.tokens?.some(
        t => t.actorId === actor.id || t.name === npc.name
      );
      if (alreadyPlaced) continue;

      const roomRect = this.#findRoomBounds(scene, npc.startingRoom) || { x: 800, y: 2000, width: 800, height: 800 };
      const idx = roomCounts.get(npc.startingRoom) || 0;
      roomCounts.set(npc.startingRoom, idx + 1);

      const centerX = roomRect.x + roomRect.width / 2;
      const centerY = roomRect.y + roomRect.height / 2;
      const offsetCol = (idx % 3) - 1;
      const offsetRow = Math.floor(idx / 3);

      const x = Math.round((centerX + offsetCol * gridSize * 1.5) / gridSize) * gridSize;
      const y = Math.round((centerY + offsetRow * gridSize * 1.5) / gridSize) * gridSize;

      const tokenData = {
        name: npc.name,
        actorId: actor.id,
        actorLink: true,
        x,
        y,
        elevation: 0,
        texture: { src: actor.img || npc.avatar || 'icons/svg/mystery-man.svg' },
        sight: { enabled: true }
      };

      if ('level' in tokenFields && groundLevel) {
        tokenData.level = groundLevel.id;
      }

      toSpawn.push(tokenData);
    }

    if (toSpawn.length === 0) {
      ui.notifications.info(`${HINTZ_MANOR.TITLE}: All 13 NPC tokens are already placed on "${scene.name}".`);
      return [];
    }

    const created = await scene.createEmbeddedDocuments('Token', toSpawn);
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Spawned ${created.length} NPC tokens in their starting rooms.`);
    return created;
  }

  /**
   * Finds rectangular bounds for a named room on the scene (Region first, then DEFAULT_ROOMS).
   * @param {Scene} scene
   * @param {string} roomName
   * @returns {{x: number, y: number, width: number, height: number}|null}
   */
  static #findRoomBounds(scene, roomName) {
    const region = scene.regions?.find(r => r.name === roomName);
    const rectShape = region?.shapes?.find?.(s => s.type === 'rectangle') || region?.shapes?.[0];
    if (rectShape && typeof rectShape.x === 'number' && typeof rectShape.width === 'number') {
      return { x: rectShape.x, y: rectShape.y, width: rectShape.width, height: rectShape.height };
    }
    return DEFAULT_ROOMS.find(r => r.name === roomName) || null;
  }
}
