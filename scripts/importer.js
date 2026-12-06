import { HINTZ_MANOR, MANOR_FLOORS, MANOR_SPACES, NPC_ROSTER } from './data.js';

const WALL_PRESETS = {
  wall: { door: 0, ds: 0, move: 20, sight: 20, light: 20, sound: 20 },
  door: { door: 1, ds: 0, move: 20, sight: 20, light: 20, sound: 20 },
  window: { door: 0, ds: 0, move: 20, sight: 0, light: 0, sound: 20 },
  invisible: { door: 0, ds: 0, move: 20, sight: 0, light: 0, sound: 0 },
  terrain: { door: 0, ds: 0, move: 0, sight: 10, light: 10, sound: 0 },
  canopy: { door: 0, ds: 0, move: 0, sight: 20, light: 0, sound: 0 }
};

/**
 * Solid upper-floor surface polygons for V14 DefineSurface regions (excluding Atrium & Library 2F cutouts).
 */
const SURFACE_SHAPES = {
  Hintz2fa: [
    // Master Suite + Office + NW/W strip of Library 2F (avoiding 2100..2500 x 1700..2100 mezzanine hole)
    { type: 'rectangle', x: 800, y: 1600, width: 1300, height: 900 },
    { type: 'rectangle', x: 2100, y: 1600, width: 500, height: 100 },
    { type: 'rectangle', x: 2500, y: 1700, width: 100, height: 500 },
    { type: 'rectangle', x: 2100, y: 2100, width: 500, height: 400 },
    // West Wing (Guest Rooms 1-3 + Landing)
    { type: 'rectangle', x: 800, y: 2500, width: 600, height: 900 },
    // Grand Stair North Landing (1400..1800 x 2500..2900)
    { type: 'rectangle', x: 1400, y: 2500, width: 400, height: 400 },
    // East Wing (Guest Rooms 4-6 + Landing)
    { type: 'rectangle', x: 2000, y: 2500, width: 600, height: 900 },
    // South Wing (Art Room + Gallery + South Landing)
    { type: 'rectangle', x: 800, y: 3400, width: 1800, height: 600 },
    // Staff Outbuilding Roof
    { type: 'rectangle', x: 3800, y: 600, width: 1600, height: 800 }
  ],
  HintzRoof: [
    { type: 'rectangle', x: 900, y: 1700, width: 1600, height: 2200 },
    { type: 'rectangle', x: 3800, y: 600, width: 1600, height: 800 }
  ]
};

/**
 * Importer handles system-agnostic 13-NPC Actor creation, unified V14 Multi-Level Scene import
 * with padding-corrected walls/doors/regions/tokens, cross-level visibility, surface occlusion,
 * and fog-free lit shading.
 */
export class Importer {
  /**
   * Resolves a valid Actor subtype for the active game system using Foundry V14's Actor.TYPES.
   * Excludes CONST.BASE_DOCUMENT_TYPE ('base').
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
   * @returns {Promise<Actor[]>}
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
   * Computes the map origin offset (sceneX, sceneY) added by Foundry scene padding.
   * @param {Scene} scene
   * @returns {{ ox: number, oy: number }}
   */
  static getSceneOriginOffset(scene) {
    if (!scene) return { ox: 0, oy: 0 };
    const ppg = scene.grid?.size || 100;
    const width = scene.width || 6000;
    const height = scene.height || 4800;
    const padding = scene.padding ?? 0.05;
    const ox = scene.dimensions?.sceneX ?? Math.ceil((width * padding) / ppg) * ppg;
    const oy = scene.dimensions?.sceneY ?? Math.ceil((height * padding) / ppg) * ppg;
    return { ox, oy };
  }

  /**
   * Builds schema-safe fog & environment fields for Scene and Level documents.
   * Disables fog exploration and colors both explored & unexplored shades to subtle gray (#a8a8a8).
   */
  static #buildFogPayload(fields, imageSrc) {
    if (!fields) return {};
    const payload = {};
    if ('exploration' in fields) payload.exploration = false;
    if ('colors' in fields) {
      payload.colors = { explored: '#a8a8a8', unexplored: '#a8a8a8' };
    }
    if ('src' in fields) payload.src = imageSrc;
    else if ('overlay' in fields) payload.overlay = imageSrc;
    else if ('texture' in fields) payload.texture = imageSrc;
    return payload;
  }

  /**
   * Imports Hintz Manor as a unified 4-Level Foundry V14 Scene with padding-aligned walls,
   * cross-level visibility, DefineSurface occlusion, subtle vision shading, 48 room Regions, and NPC tokens.
   * @param {Object} [options]
   * @param {boolean} [options.spawnTokens=true]
   * @param {string[]|null} [options.activeNpcIds=null]
   * @returns {Promise<Scene|null>}
   */
  static async importManorScene({ spawnTokens = true, activeNpcIds = null } = {}) {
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

      if (levelFields.fog?.fields) {
        levelPayload.fog = this.#buildFogPayload(levelFields.fog.fields, floor.img);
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
      fogExploration: false
    };

    if ('levels' in sceneFields) {
      sceneData.levels = levelsData;
    }
    if ('background' in sceneFields) {
      sceneData.background = { src: 'modules/hintz-manor/assets/maps/Hintz1f.webp' };
    }
    if (sceneFields.environment?.fields) {
      const envFields = sceneFields.environment.fields;
      const env = { globalLight: { enabled: true } };
      if ('darknessLevel' in envFields) env.darknessLevel = 0;
      else if ('darkness' in envFields) env.darkness = 0;
      sceneData.environment = env;
    } else if ('globalLight' in sceneFields) {
      sceneData.globalLight = true;
    }
    if (sceneFields.fog?.fields) {
      sceneData.fog = this.#buildFogPayload(sceneFields.fog.fields, 'modules/hintz-manor/assets/maps/Hintz1f.webp');
    }

    const scene = await Scene.create(sceneData);
    if (!scene) {
      ui.notifications.error(`${HINTZ_MANOR.TITLE}: Scene creation failed.`);
      return null;
    }

    // Match created Level documents back to MANOR_FLOORS & configure cross-level visibility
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

    const level1F = floorLevelMap.get('Hintz1f') || levelDocs[0] || null;
    const level2F = floorLevelMap.get('Hintz2fa') || null;
    const levelRoof = floorLevelMap.get('HintzRoof') || null;

    if ('initialLevel' in sceneFields && level1F) {
      await scene.update({ initialLevel: level1F.id });
    }

    // Configure V14 cross-level visibility so 2F and Roof render 1F in transparent/empty spaces
    const visFields = levelFields.visibility?.fields || {};
    if ('levels' in visFields) {
      if (level2F && level1F) {
        await level2F.update({ 'visibility.levels': [level1F.id] }).catch(() => {});
      }
      if (levelRoof && level1F) {
        const lowerIds = [level1F.id, ...(level2F ? [level2F.id] : [])];
        await levelRoof.update({ 'visibility.levels': lowerIds }).catch(() => {});
      }
    }

    // Compute exact Foundry padding offset (sceneX, sceneY) for all embedded documents
    const { ox, oy } = this.getSceneOriginOffset(scene);

    // 1. Create Walls, Doors, Windows, Invisible Parapets, Garden Terrain, and Canopy blockers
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

      for (const seg of floorGeo.segments || []) {
        const preset = WALL_PRESETS[seg.kind] || WALL_PRESETS.wall;
        allWalls.push({
          c: [seg.c[0] + ox, seg.c[1] + oy, seg.c[2] + ox, seg.c[3] + oy],
          door: preset.door,
          ds: seg.kind === 'door' ? (seg.ds ?? preset.ds) : preset.ds,
          move: preset.move,
          sight: preset.sight,
          light: preset.light,
          sound: preset.sound,
          ...scopeFields
        });
      }
    }

    if (allWalls.length > 0) {
      await scene.createEmbeddedDocuments('Wall', allWalls);
    }

    // 2. Create all 48 Manor Room & Transit Space Regions across the 4 levels
    const regionDocs = [];
    for (const space of MANOR_SPACES) {
      const levelDoc = floorLevelMap.get(space.floorKey);
      const floorSpec = MANOR_FLOORS.find(f => f.key === space.floorKey);
      const regionData = {
        name: space.name,
        color: space.color,
        shapes: space.shapes.map(s => ({
          type: 'rectangle',
          x: s.x + ox,
          y: s.y + oy,
          width: s.width,
          height: s.height
        }))
      };
      if ('levels' in regionFields && levelDoc) {
        regionData.levels = [levelDoc.id];
      } else if ('level' in regionFields && levelDoc) {
        regionData.level = levelDoc.id;
      }
      if ('elevation' in regionFields && floorSpec) {
        regionData.elevation = { bottom: floorSpec.bottom, top: floorSpec.top };
      }
      regionDocs.push(regionData);
    }

    // 3. Add DefineSurface Floor Occlusion Regions on 2F & Roof (so upper solid floors block/occlude 1F properly)
    const defineSurfaceFields = CONFIG?.RegionBehavior?.dataModels?.defineSurface?.schema?.fields || null;
    if (defineSurfaceFields) {
      const surfaceSystem = {};
      if ('placement' in defineSurfaceFields) surfaceSystem.placement = 'bottom';
      if ('sight' in defineSurfaceFields) surfaceSystem.sight = true;
      if ('light' in defineSurfaceFields) surfaceSystem.light = true;
      if ('move' in defineSurfaceFields) surfaceSystem.move = true;
      if ('sound' in defineSurfaceFields) surfaceSystem.sound = false;
      if ('occlusion' in defineSurfaceFields) surfaceSystem.occlusion = true;

      for (const floorKey of ['Hintz2fa', 'HintzRoof']) {
        const levelDoc = floorLevelMap.get(floorKey);
        const floorSpec = MANOR_FLOORS.find(f => f.key === floorKey);
        const rawShapes = SURFACE_SHAPES[floorKey] || [];
        if (!levelDoc || rawShapes.length === 0) continue;

        const surfRegion = {
          name: `${floorSpec.name} Floor Surface`,
          color: '#222222',
          shapes: rawShapes.map(s => ({
            type: 'rectangle',
            x: s.x + ox,
            y: s.y + oy,
            width: s.width,
            height: s.height
          })),
          behaviors: [
            {
              name: `${floorSpec.name} Surface`,
              type: 'defineSurface',
              system: surfaceSystem
            }
          ]
        };
        if ('levels' in regionFields) surfRegion.levels = [levelDoc.id];
        else if ('level' in regionFields) surfRegion.level = levelDoc.id;
        if ('elevation' in regionFields) {
          surfRegion.elevation = { bottom: floorSpec.bottom, top: floorSpec.top };
        }
        regionDocs.push(surfRegion);
      }
    }

    try {
      await scene.createEmbeddedDocuments('Region', regionDocs);
    } catch (regionErr) {
      console.warn(`${HINTZ_MANOR.TITLE} | Could not create Regions automatically:`, regionErr);
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Scene created, but Regions skipped (${regionErr.message}).`);
    }

    if (spawnTokens) {
      await this.spawnNPCTokens(scene, activeNpcIds);
    }

    await scene.view();
    ui.notifications.info(
      `${HINTZ_MANOR.TITLE}: Imported 4-level Manor Scene (${allWalls.length} walls/windows/doors, padding offset +${ox},+${oy}).`
    );
    return scene;
  }

  /**
   * Spawns Lord Hintz plus any selected active NPCs into their starting rooms on the target scene,
   * accounting for scene padding offset (sceneX, sceneY) and starting floor elevation/level.
   * @param {Scene} [scene=canvas.scene]
   * @param {string[]|null} [activeNpcIds=null]
   * @returns {Promise<TokenDocument[]>}
   */
  static async spawnNPCTokens(scene = canvas?.scene, activeNpcIds = null) {
    if (!game.user.isGM || !scene) return [];

    const actors = await this.importAllActors();
    const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
    const { ox, oy } = this.getSceneOriginOffset(scene);
    const gridSize = scene.grid?.size || 100;
    const roomCounts = new Map();
    const toSpawn = [];

    const allowedIds = activeNpcIds ? new Set(['lord-hintz', ...activeNpcIds]) : null;

    for (const npc of NPC_ROSTER) {
      if (allowedIds && !allowedIds.has(npc.id)) continue;

      const actor = actors.find(
        a => a.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npc.id || a.name === npc.name
      );
      if (!actor) continue;

      const alreadyPlaced = scene.tokens?.some(
        t => t.actorId === actor.id || t.name === npc.name
      );
      if (alreadyPlaced) continue;

      const space = MANOR_SPACES.find(s => s.name === npc.startingRoom);
      const floorSpec = MANOR_FLOORS.find(f => f.key === (space?.floorKey || 'Hintz1f')) || MANOR_FLOORS[1];
      const levelDoc = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floorSpec.key || l.name === floorSpec.name
      ) || Array.from(scene.levels || [])[0];

      const roomRect = this.#findRoomBounds(scene, npc.startingRoom, ox, oy) || {
        x: 1500 + ox,
        y: 2500 + oy,
        width: 400,
        height: 400
      };

      const idx = roomCounts.get(npc.startingRoom) || 0;
      roomCounts.set(npc.startingRoom, idx + 1);

      const centerX = roomRect.x + roomRect.width / 2;
      const centerY = roomRect.y + roomRect.height / 2;
      const offsetCol = (idx % 3) - 1;
      const offsetRow = Math.floor(idx / 3);

      const x = Math.round((centerX + offsetCol * gridSize - gridSize / 2) / gridSize) * gridSize;
      const y = Math.round((centerY + offsetRow * gridSize - gridSize / 2) / gridSize) * gridSize;

      const tokenData = {
        name: npc.name,
        actorId: actor.id,
        actorLink: true,
        x,
        y,
        elevation: floorSpec.bottom,
        texture: { src: actor.img || npc.avatar || 'icons/svg/mystery-man.svg' },
        sight: { enabled: true }
      };

      if ('level' in tokenFields && levelDoc) {
        tokenData.level = levelDoc.id;
      }

      toSpawn.push(tokenData);
    }

    if (toSpawn.length === 0) {
      ui.notifications.info(`${HINTZ_MANOR.TITLE}: Selected NPC tokens are already placed on "${scene.name}".`);
      return [];
    }

    const created = await scene.createEmbeddedDocuments('Token', toSpawn);
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Spawned ${created.length} NPC tokens into their starting rooms.`);
    return created;
  }

  /**
   * Finds rectangular bounds for a named space on the scene (Region first, then MANOR_SPACES + offset).
   * @param {Scene} scene
   * @param {string} roomName
   * @param {number} ox
   * @param {number} oy
   * @returns {{x: number, y: number, width: number, height: number}|null}
   */
  static #findRoomBounds(scene, roomName, ox, oy) {
    const region = scene.regions?.find(r => r.name === roomName);
    const rectShape = region?.shapes?.find?.(s => s.type === 'rectangle') || region?.shapes?.[0];
    if (rectShape && typeof rectShape.x === 'number' && typeof rectShape.width === 'number') {
      return { x: rectShape.x, y: rectShape.y, width: rectShape.width, height: rectShape.height };
    }
    const space = MANOR_SPACES.find(s => s.name === roomName);
    if (space?.shapes?.[0]) {
      const s = space.shapes[0];
      return { x: s.x + ox, y: s.y + oy, width: s.width, height: s.height };
    }
    return null;
  }
}
