import { HINTZ_MANOR, MANOR_FLOORS, MANOR_SPACES, NPC_ROSTER, STAIR_ZONES } from './data.js';

const WALL_PRESETS = {
  wall: { door: 0, ds: 0, move: 20, sight: 20, light: 20, sound: 20 },
  door: { door: 1, ds: 0, move: 20, sight: 20, light: 20, sound: 20 },
  window: { door: 0, ds: 0, move: 20, sight: 0, light: 0, sound: 20 },
  invisible: { door: 0, ds: 0, move: 20, sight: 0, light: 0, sound: 0 },
  terrain: { door: 0, ds: 0, move: 0, sight: 10, light: 10, sound: 0 },
  canopy: { door: 0, ds: 0, move: 0, sight: 20, light: 0, sound: 0 }
};

/**
 * Importer handles system-agnostic 13-NPC Actor creation, unified V14 Multi-Level Scene import
 * with padding-corrected walls/doors/regions/tokens, cross-level visibility, and native Shared Fog.
 */
export class Importer {
  static _cachedGeometry = null;

  /**
   * Loads and caches data/manor-geometry.json when running in Foundry VTT (or returns pre-seeded cache).
   * @returns {Promise<Object|null>}
   */
  static async loadCanonicalGeometry() {
    if (this._cachedGeometry) return this._cachedGeometry;
    if (typeof fetch !== 'function') return null;
    try {
      const response = await fetch('modules/hintz-manor/data/manor-geometry.json');
      if (!response?.ok) return null;
      this._cachedGeometry = await response.json();
      return this._cachedGeometry;
    } catch {
      return null;
    }
  }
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
   * Returns true if a token/prototypeToken tint value is unset or Foundry's default white (#ffffff).
   * @param {any} tint
   * @returns {boolean}
   */
  static isDefaultTokenTint(tint) {
    if (tint == null || tint === '') return true;
    if (typeof tint === 'number') return tint === 0xffffff;
    const str = String(tint?.css ?? tint).trim().toLowerCase();
    return !str || str === '#ffffff' || str === '#fff' || str === '16777215';
  }

  /**
   * Resolves the hex tint color for an NPC token, preserving any custom non-white tint set on its Actor.
   * @param {Object|null} npc
   * @param {Actor|null} [actor=null]
   * @returns {string}
   */
  static resolveNpcTokenTint(npc, actor = null) {
    const protoTint = actor?.prototypeToken?.texture?.tint;
    if (!this.isDefaultTokenTint(protoTint)) {
      if (typeof protoTint === 'number') {
        return `#${protoTint.toString(16).padStart(6, '0')}`;
      }
      return String(protoTint?.css ?? protoTint);
    }
    return npc?.tokenColor || '#ffffff';
  }

  /**
   * Imports all 13 Hintz Manor NPCs into game.actors, backfilling flags and default prototype token colors on existing matches.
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
        if (
          npc.tokenColor &&
          this.isDefaultTokenTint(existing.prototypeToken?.texture?.tint) &&
          typeof existing.update === 'function'
        ) {
          await existing.update({ 'prototypeToken.texture.tint': npc.tokenColor });
        }
        resolvedActors.push(existing);
      } else {
        const avatarSrc = npc.avatar || 'icons/svg/mystery-man.svg';
        toCreate.push({
          name: npc.name,
          type: actorType,
          img: avatarSrc,
          prototypeToken: {
            name: npc.name,
            actorLink: true,
            texture: {
              src: avatarSrc,
              ...(npc.tokenColor ? { tint: npc.tokenColor } : {})
            },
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
   * Returns true if canvas point (px, py) at targetElev falls inside any Stair Zone footprint.
   * @param {number} px
   * @param {number} py
   * @param {number} targetElev
   * @param {number} ox
   * @param {number} oy
   * @returns {boolean}
   */
  static isPointInStairZone(px, py, targetElev, ox = 0, oy = 0) {
    for (const stair of STAIR_ZONES) {
      if (targetElev < stair.elevation.bottom || targetElev >= stair.elevation.top) continue;
      for (const s of stair.shapes) {
        const sx = s.x + ox;
        const sy = s.y + oy;
        if (px >= sx && px < sx + s.width && py >= sy && py < sy + s.height) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Builds a Foundry V14 multi-level Stair Zone Region payload with an embedded Change Level behavior.
   * @param {Object} stair
   * @param {Scene} scene
   * @param {number} ox
   * @param {number} oy
   * @returns {Object}
   */
  static buildStairRegionData(stair, scene, ox, oy) {
    const regionFields = foundry.documents?.BaseRegion?.schema?.fields || {};
    const levelDocs = Array.from(scene?.levels || []);
    const levelIds = [];
    for (const fk of stair.floorKeys) {
      const floorSpec = MANOR_FLOORS.find(f => f.key === fk);
      const levelDoc = levelDocs.find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === fk || l.name === floorSpec?.name
      );
      if (levelDoc?.id) levelIds.push(levelDoc.id);
    }

    const regionData = {
      name: stair.name,
      color: stair.color,
      shapes: stair.shapes.map(s => ({
        type: 'rectangle',
        x: s.x + ox,
        y: s.y + oy,
        width: s.width,
        height: s.height
      })),
      flags: {
        [HINTZ_MANOR.ID]: {
          isStairZone: true,
          [HINTZ_MANOR.FLAGS.STAIR_ID]: stair.id
        }
      }
    };

    if ('levels' in regionFields && levelIds.length > 0) {
      regionData.levels = levelIds;
    } else if ('level' in regionFields && levelIds.length > 0) {
      regionData.level = levelIds[0];
    }
    if ('elevation' in regionFields) {
      regionData.elevation = { bottom: stair.elevation.bottom, top: stair.elevation.top };
    }
    if ('visibility' in regionFields) {
      regionData.visibility = CONST?.REGION_VISIBILITY?.LAYER ?? 0;
    }

    const hasChangeLevelType =
      !globalThis.CONFIG?.RegionBehavior?.dataModels ||
      'changeLevel' in globalThis.CONFIG.RegionBehavior.dataModels;
    if (hasChangeLevelType) {
      regionData.behaviors = [
        {
          name: stair.behaviorName,
          type: 'changeLevel',
          disabled: false,
          system: {}
        }
      ];
    }

    return regionData;
  }

  /**
   * Ensures all 5 multi-level Stair Zone Regions (and their V14 changeLevel behaviors) exist and match
   * canonical shapes, level assignments, and elevation bounds on the scene.
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Promise<boolean>}
   */
  static async ensureStairRegions(scene = canvas?.scene) {
    if (!game.user?.isGM || !scene) return false;

    const { ox, oy } = this.getSceneOriginOffset(scene);
    const regionFields = foundry.documents?.BaseRegion?.schema?.fields || {};
    const currentRegions = Array.from(scene.regions || []);
    const hasChangeLevelType =
      !globalThis.CONFIG?.RegionBehavior?.dataModels ||
      'changeLevel' in globalThis.CONFIG.RegionBehavior.dataModels;

    const sameShapes = (actualShapes, expectedShapes) => {
      const list = Array.from(actualShapes || []);
      if (list.length !== expectedShapes.length) return false;
      return expectedShapes.every((exp, idx) => {
        const act = list[idx];
        return (
          act &&
          (act.type === 'rectangle' || typeof act.x === 'number') &&
          act.x === exp.x &&
          act.y === exp.y &&
          act.width === exp.width &&
          act.height === exp.height
        );
      });
    };

    const sameLevelSet = (actualLevels, expectedIds) => {
      if (!expectedIds || expectedIds.length === 0) return true;
      const actIds = actualLevels instanceof Set
        ? Array.from(actualLevels)
        : Array.isArray(actualLevels)
          ? actualLevels
          : [];
      if (actIds.length !== expectedIds.length) return false;
      return expectedIds.every(id => actIds.includes(id));
    };

    const toCreate = [];
    const toUpdate = [];
    const behaviorsToEnsure = [];

    for (const stair of STAIR_ZONES) {
      const payload = this.buildStairRegionData(stair, scene, ox, oy);
      const existing = currentRegions.find(
        r =>
          r.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.STAIR_ID) === stair.id ||
          r.name === stair.name
      );

      if (!existing) {
        toCreate.push({ stair, payload });
        continue;
      }

      const patch = { _id: existing.id };
      let needsUpdate = false;

      if (!sameShapes(existing.shapes, payload.shapes)) {
        patch.shapes = payload.shapes;
        needsUpdate = true;
      }
      if (
        'elevation' in regionFields &&
        (existing.elevation?.bottom !== payload.elevation?.bottom ||
          existing.elevation?.top !== payload.elevation?.top)
      ) {
        patch.elevation = payload.elevation;
        needsUpdate = true;
      }
      if ('levels' in regionFields && payload.levels && !sameLevelSet(existing.levels, payload.levels)) {
        patch.levels = payload.levels;
        needsUpdate = true;
      }
      if (existing.getFlag?.(HINTZ_MANOR.ID, 'isStairZone') !== true) {
        patch[`flags.${HINTZ_MANOR.ID}.isStairZone`] = true;
        patch[`flags.${HINTZ_MANOR.ID}.${HINTZ_MANOR.FLAGS.STAIR_ID}`] = stair.id;
        needsUpdate = true;
      }

      if (needsUpdate) {
        toUpdate.push(patch);
      }

      if (hasChangeLevelType) {
        const behaviors = Array.from(existing.behaviors || []);
        const hasBehavior = behaviors.some(b => b?.type === 'changeLevel' && !b.disabled);
        if (!hasBehavior) {
          behaviorsToEnsure.push({ region: existing, stair });
        }
      }
    }

    let changed = false;

    if (toCreate.length > 0) {
      try {
        await scene.createEmbeddedDocuments(
          'Region',
          toCreate.map(x => x.payload)
        );
        changed = true;
      } catch (err) {
        console.warn(`${HINTZ_MANOR.TITLE} | Stair Region batch create fallback:`, err);
        for (const { stair, payload } of toCreate) {
          const { behaviors, ...withoutBehaviors } = payload;
          try {
            const [createdRegion] = await scene.createEmbeddedDocuments('Region', [withoutBehaviors]);
            changed = true;
            if (createdRegion && behaviors?.length && typeof createdRegion.createEmbeddedDocuments === 'function') {
              await createdRegion.createEmbeddedDocuments('RegionBehavior', behaviors).catch(bErr => {
                console.warn(`${HINTZ_MANOR.TITLE} | Stair RegionBehavior warning (${stair.name}):`, bErr);
              });
            }
          } catch (singleErr) {
            console.warn(`${HINTZ_MANOR.TITLE} | Could not create Stair Region (${stair.name}):`, singleErr);
          }
        }
      }
    }

    if (toUpdate.length > 0) {
      await scene.updateEmbeddedDocuments('Region', toUpdate);
      changed = true;
    }

    for (const { region, stair } of behaviorsToEnsure) {
      const disabledExisting = Array.from(region.behaviors || []).find(b => b?.type === 'changeLevel' && b.disabled);
      if (disabledExisting && typeof region.updateEmbeddedDocuments === 'function') {
        await region.updateEmbeddedDocuments('RegionBehavior', [{ _id: disabledExisting.id, disabled: false }]).catch(() => {});
        changed = true;
      } else if (typeof region.createEmbeddedDocuments === 'function') {
        await region
          .createEmbeddedDocuments('RegionBehavior', [
            {
              name: stair.behaviorName,
              type: 'changeLevel',
              disabled: false,
              system: {}
            }
          ])
          .catch(() => {});
        changed = true;
      }
    }

    return changed;
  }

  /**
   * Builds a compact solid-white (#ffffff) PNG data URL used to mark a FogExploration
   * texture as 100% pre-explored while keeping Foundry's native VisibilityFilter shading.
   * @param {number} [width=64]
   * @param {number} [height=64]
   * @returns {string}
   */
  static createWhiteFogMaskDataUrl(width = 64, height = 64) {
    const canvasEl = document.createElement('canvas');
    canvasEl.width = width;
    canvasEl.height = height;
    const ctx = canvasEl.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }
    return canvasEl.toDataURL('image/png');
  }

  /**
   * Writes a pre-explored white FogExploration mask for the specified users (all world users
   * by default) across all scene levels and reloads canvas.fog when active.
   * @param {Scene} [scene=canvas?.scene]
   * @param {User[]|null} [targetUsers=null]
   * @returns {Promise<number>}
   */
  static async seedFogExploration(scene = canvas?.scene, targetUsers = null) {
    if (!scene) return 0;

    const FogCls = getDocumentClass('FogExploration');
    if (!FogCls) return 0;

    const fogSchemaFields = FogCls.schema?.fields || {};
    const hasPerLevelField = 'level' in fogSchemaFields;
    const users = Array.isArray(targetUsers) && targetUsers.length > 0
      ? targetUsers.filter(Boolean)
      : Array.from(game.users || []);
    if (users.length === 0) return 0;

    const maskDataUrl = this.createWhiteFogMaskDataUrl(64, 64);
    const levelDocs = Array.from(scene.levels || []);
    const levelIds = levelDocs.map(l => l.id);
    const timestamp = Date.now();
    let seededCount = 0;

    const upsertFogDoc = async (user, levelId = null) => {
      const query = { scene, user };
      if (levelId) query.level = levelId;

      let existing = null;
      try {
        existing = await FogCls.get(query);
      } catch {
        existing = null;
      }
      if (existing && levelId && existing.level && existing.level !== levelId) {
        existing = null;
      }

      const payload = { timestamp };
      if ('explored' in fogSchemaFields || !('levels' in fogSchemaFields)) {
        payload.explored = maskDataUrl;
      }
      if ('levels' in fogSchemaFields && !levelId && levelIds.length > 0) {
        const levelsMask = {};
        for (const id of levelIds) levelsMask[id] = maskDataUrl;
        payload.levels = levelsMask;
      }
      if (levelId && hasPerLevelField) {
        payload.level = levelId;
      }

      if (existing) {
        await existing.update(payload, { diff: false });
      } else {
        await FogCls.create({
          scene: scene.id,
          user: user.id,
          ...payload
        });
      }
      seededCount += 1;
    };

    for (const user of users) {
      if (hasPerLevelField && levelIds.length > 0) {
        for (const levelId of levelIds) {
          try {
            await upsertFogDoc(user, levelId);
          } catch (err) {
            console.warn(`${HINTZ_MANOR.TITLE} | Could not seed fog for user "${user.name}" level "${levelId}":`, err);
          }
        }
      } else {
        try {
          await upsertFogDoc(user, null);
        } catch (err) {
          console.warn(`${HINTZ_MANOR.TITLE} | Could not seed fog for user "${user.name}":`, err);
        }
      }
    }

    if (canvas?.ready && canvas.scene?.id === scene.id && canvas.fog) {
      try {
        await canvas.fog.load();
      } catch (err) {
        console.warn(`${HINTZ_MANOR.TITLE} | canvas.fog.load() warning:`, err);
      }
    }

    return seededCount;
  }

  /**
   * Removes legacy DefineSurface regions (and any stale v2.1.0 fog image/color overrides)
   * and enforces REGION_VISIBILITY.LAYER on remaining regions so no untextured surface box renders.
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Promise<boolean>}
   */
  static async cleanupLegacySurfaceAndFog(scene = canvas?.scene) {
    if (!game.user?.isGM || !scene) return false;

    let changed = false;

    // 1. Delete any Floor Surface / defineSurface regions
    const existingRegions = Array.from(scene.regions || []);
    const surfaceIds = existingRegions
      .filter(r => r.name?.endsWith('Floor Surface') || r.behaviors?.some(b => b.type === 'defineSurface'))
      .map(r => r.id);

    if (surfaceIds.length > 0) {
      await scene.deleteEmbeddedDocuments('Region', surfaceIds);
      changed = true;
    }

    // 2. Ensure all remaining regions use REGION_VISIBILITY.LAYER (0)
    const regionFields = foundry.documents?.BaseRegion?.schema?.fields || {};
    if ('visibility' in regionFields) {
      const layerVis = CONST?.REGION_VISIBILITY?.LAYER ?? 0;
      const surfaceSet = new Set(surfaceIds);
      const regionUpdates = existingRegions
        .filter(r => !surfaceSet.has(r.id) && r.visibility !== layerVis)
        .map(r => ({ _id: r.id, visibility: layerVis }));
      if (regionUpdates.length > 0) {
        await scene.updateEmbeddedDocuments('Region', regionUpdates);
        changed = true;
      }
    }

    // 3. Scrub any legacy v2.1.0 fog image/color overrides from Scene and embedded Levels
    const buildFogCleanupPatch = (fogObj, fogFields) => {
      if (!fogObj || !fogFields) return null;
      const patch = {};
      if ('src' in fogFields && fogObj.src) patch['fog.src'] = null;
      if ('overlay' in fogFields && fogObj.overlay) patch['fog.overlay'] = null;
      if ('texture' in fogFields) {
        if (typeof fogObj.texture === 'string' && fogObj.texture.length > 0) {
          patch['fog.texture'] = null;
        } else if (fogObj.texture?.src && String(fogObj.texture.src).includes('hintz-manor')) {
          patch['fog.texture.src'] = null;
        }
      }
      if ('colors' in fogFields && fogObj.colors) {
        if (String(fogObj.colors.explored || '').toLowerCase() === '#a8a8a8') {
          patch['fog.colors.explored'] = null;
        }
        if (String(fogObj.colors.unexplored || '').toLowerCase() === '#a8a8a8') {
          patch['fog.colors.unexplored'] = null;
        }
      }
      return Object.keys(patch).length > 0 ? patch : null;
    };

    const levelFogFields = foundry.documents?.BaseLevel?.schema?.fields?.fog?.fields || null;
    if (levelFogFields) {
      for (const levelDoc of Array.from(scene.levels || [])) {
        const levelPatch = buildFogCleanupPatch(levelDoc.fog, levelFogFields);
        if (levelPatch) {
          await levelDoc.update(levelPatch).catch(err => {
            console.warn(`${HINTZ_MANOR.TITLE} | Level fog cleanup warning (${levelDoc.name}):`, err);
          });
          changed = true;
        }
      }
    }

    const sceneFogFields = foundry.documents?.BaseScene?.schema?.fields?.fog?.fields || null;
    if (sceneFogFields) {
      const sceneFogPatch = buildFogCleanupPatch(scene.fog, sceneFogFields);
      if (sceneFogPatch) {
        await scene.update(sceneFogPatch).catch(err => {
          console.warn(`${HINTZ_MANOR.TITLE} | Scene fog cleanup warning:`, err);
        });
        changed = true;
      }
    }

    // Look up current mystery phase so the solving phase keeps Coat Check back room unlocked
    const caseJournal = game.journal?.find?.(
      j => j.name === HINTZ_MANOR.GM_CASE_JOURNAL_NAME || j.getFlag?.(HINTZ_MANOR.ID, 'isCaseFile') === true
    );
    const phase = caseJournal?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.CASE_DATA)?.phase;
    const isSolvingPhase =
      phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED || phase === HINTZ_MANOR.PHASES.SOLVED;

    // 4. Auto-sync all 49 Manor Room & Transit Space regions to MANOR_SPACES (+ ox, + oy), creating any new regions
    const { ox, oy } = this.getSceneOriginOffset(scene);
    const currentRegions = Array.from(scene.regions || []);
    const sameShapes = (actualShapes, expectedShapes) => {
      const list = Array.from(actualShapes || []);
      if (list.length !== expectedShapes.length) return false;
      return expectedShapes.every((exp, idx) => {
        const act = list[idx];
        return (
          act &&
          (act.type === 'rectangle' || typeof act.x === 'number') &&
          act.x === exp.x &&
          act.y === exp.y &&
          act.width === exp.width &&
          act.height === exp.height
        );
      });
    };

    const regionFieldsSchema = foundry.documents?.BaseRegion?.schema?.fields || {};
    const shapeUpdates = [];
    const missingRegions = [];
    for (const space of MANOR_SPACES) {
      const expectedShapes = space.shapes.map(s => ({
        type: 'rectangle',
        x: s.x + ox,
        y: s.y + oy,
        width: s.width,
        height: s.height
      }));
      const region = currentRegions.find(r => r.name === space.name);
      if (!region) {
        const floorSpec = MANOR_FLOORS.find(f => f.key === space.floorKey);
        const levelDoc = Array.from(scene.levels || []).find(
          l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === space.floorKey || l.name === floorSpec?.name
        );
        const regionData = {
          name: space.name,
          color: space.color,
          shapes: expectedShapes
        };
        if ('levels' in regionFieldsSchema && levelDoc) regionData.levels = [levelDoc.id];
        else if ('level' in regionFieldsSchema && levelDoc) regionData.level = levelDoc.id;
        if ('elevation' in regionFieldsSchema && floorSpec) {
          regionData.elevation = { bottom: floorSpec.bottom, top: floorSpec.top };
        }
        if ('visibility' in regionFieldsSchema) {
          regionData.visibility = CONST?.REGION_VISIBILITY?.LAYER ?? 0;
        }
        missingRegions.push(regionData);
        continue;
      }
      if (!sameShapes(region.shapes, expectedShapes)) {
        shapeUpdates.push({ _id: region.id, shapes: expectedShapes });
      }
    }
    if (missingRegions.length > 0) {
      await scene.createEmbeddedDocuments('Region', missingRegions);
      changed = true;
    }
    if (shapeUpdates.length > 0) {
      await scene.updateEmbeddedDocuments('Region', shapeUpdates);
      changed = true;
    }

    // 4b. Auto-sync all 6 Foundry V14 multi-level Stair Zone Regions (changeLevel behaviors)
    if (await this.ensureStairRegions(scene)) {
      changed = true;
    }

    const hasSameSegment = (w, [ax, ay, bx, by]) => {
      if (!Array.isArray(w.c)) return false;
      const [x1, y1, x2, y2] = w.c;
      return (
        (x1 === ax + ox && y1 === ay + oy && x2 === bx + ox && y2 === by + oy) ||
        (x1 === bx + ox && y1 === by + oy && x2 === ax + ox && y2 === ay + oy)
      );
    };

    if (!isSolvingPhase) {
      if (await this.setCoatCheckBackDoorLocked(scene, true)) {
        changed = true;
      }
    }

    // Run one-time wall geometry migrations only when upgrading an older scene (< GEOMETRY_VERSION),
    // so manual GM wall/window edits in Foundry VTT are never overwritten on subsequent reloads.
    const sceneGeoVersion = scene.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.GEOMETRY_VERSION);
    const needsWallMigration = sceneGeoVersion !== HINTZ_MANOR.GEOMETRY_VERSION;

    if (needsWallMigration) {
      // 4c. Backfill Basement-level outdoor north stairwell retaining walls ([1600..1800, 1400..1700]) if missing
      const levelBasement = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'HintzBasement' || l.name === 'Basement'
      );
      const isBasementWall = (w) =>
        (levelBasement &&
          (w.level === levelBasement.id ||
            w.levels?.has?.(levelBasement.id) ||
            (Array.isArray(w.levels) && w.levels.includes(levelBasement.id)))) ||
        (w.elevation?.bottom === -10 && w.elevation?.top === 0);

      const basementWalls = Array.from(scene.walls || []).filter(isBasementWall);
      const expectedRetainingSegments = [
        [1600, 1700, 1600, 1400],
        [1600, 1400, 1800, 1400],
        [1800, 1400, 1800, 1700]
      ];
      const missingRetaining = expectedRetainingSegments.filter(
        seg => !basementWalls.some(w => hasSameSegment(w, seg))
      );
      if (missingRetaining.length > 0) {
        const wallFields = foundry.documents?.BaseWall?.schema?.fields || {};
        const bScope = {};
        if ('levels' in wallFields && levelBasement) bScope.levels = [levelBasement.id];
        else if ('level' in wallFields && levelBasement) bScope.level = levelBasement.id;
        if ('elevation' in wallFields) bScope.elevation = { bottom: -10, top: 0 };
        const wp = WALL_PRESETS.wall;
        await scene.createEmbeddedDocuments(
          'Wall',
          missingRetaining.map(([x1, y1, x2, y2]) => ({
            c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy],
            door: wp.door,
            ds: wp.ds,
            move: wp.move,
            sight: wp.sight,
            light: wp.light,
            sound: wp.sound,
            ...bScope
          }))
        );
        changed = true;
      }

      // Convert legacy 1F Den north door ([1600..1800, 1600]) to an unrestricted-vision window
      const level1F = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'Hintz1f' || l.name === 'Ground Floor (1F)'
      );
      const is1FWall = (w) =>
        (level1F &&
          (w.level === level1F.id ||
            w.levels?.has?.(level1F.id) ||
            (Array.isArray(w.levels) && w.levels.includes(level1F.id)))) ||
        (w.elevation?.bottom === 0 && w.elevation?.top === 10);

      const denNorthDoorWalls = Array.from(scene.walls || []).filter(w => {
        if (!is1FWall(w) || w.door !== 1 || !Array.isArray(w.c)) return false;
        const [x1, y1, x2, y2] = w.c;
        return (
          y1 === 1600 + oy &&
          y2 === 1600 + oy &&
          Math.min(x1, x2) === 1600 + ox &&
          Math.max(x1, x2) === 1800 + ox
        );
      });
      if (denNorthDoorWalls.length > 0) {
        const wp = WALL_PRESETS.window;
        await scene.updateEmbeddedDocuments(
          'Wall',
          denNorthDoorWalls.map(w => ({
            _id: w.id,
            door: wp.door,
            ds: wp.ds,
            move: wp.move,
            sight: wp.sight,
            light: wp.light,
            sound: wp.sound
          }))
        );
        changed = true;
      }

      // Migrate 2F Art Room / Gallery partition: replace full-height [1300, 3500..4000] wall & phantom north door [1100..1200, 3500]
      // with solid north wall [800..1300, 3500], north jog [1300, 3500..3600], open archway y=3600..3800, and partial wall [1300, 3800..4000]
      const level2F = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'Hintz2fa' || l.name === 'Upper Floor (2F)'
      );
      if (level2F) {
        const is2FWall = (w) =>
          w.level === level2F.id ||
          w.levels?.has?.(level2F.id) ||
          (Array.isArray(w.levels) && w.levels.includes(level2F.id)) ||
          (w.elevation?.bottom === 10 && w.elevation?.top === 20);

        let upperWalls = Array.from(scene.walls || []).filter(is2FWall);
        const obsolete2FSegments = [
          [800, 3500, 1100, 3500],
          [1100, 3500, 1200, 3500],
          [1200, 3500, 1300, 3500],
          [1300, 3500, 1300, 4000]
        ];
        const obsolete2FIds = upperWalls
          .filter(w => obsolete2FSegments.some(seg => hasSameSegment(w, seg)))
          .map(w => w.id);

        if (obsolete2FIds.length > 0) {
          await scene.deleteEmbeddedDocuments('Wall', obsolete2FIds);
          changed = true;
          upperWalls = Array.from(scene.walls || []).filter(is2FWall);
        }

        const required2FSegments = [
          [800, 3500, 1300, 3500],
          [1300, 3500, 1300, 3600],
          [1300, 3800, 1300, 4000]
        ];
        const missing2FSegments = required2FSegments.filter(
          seg => !upperWalls.some(w => hasSameSegment(w, seg))
        );
        if (missing2FSegments.length > 0) {
          const wallFields = foundry.documents?.BaseWall?.schema?.fields || {};
          const scope2F = {};
          if ('levels' in wallFields) scope2F.levels = [level2F.id];
          else if ('level' in wallFields) scope2F.level = level2F.id;
          if ('elevation' in wallFields) scope2F.elevation = { bottom: 10, top: 20 };
          const wp = WALL_PRESETS.wall;
          await scene.createEmbeddedDocuments(
            'Wall',
            missing2FSegments.map(([x1, y1, x2, y2]) => ({
              c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy],
              door: wp.door,
              ds: wp.ds,
              move: wp.move,
              sight: wp.sight,
              light: wp.light,
              sound: wp.sound,
              ...scope2F
            }))
          );
          changed = true;
          upperWalls = Array.from(scene.walls || []).filter(is2FWall);
        }

        // Re-align legacy -12px shifted 2F Garden tree LIMITED segments ([3088..4488] -> [3100..4500])
        const legacyShifted2FX = new Set([2801, 2851, 2951, 3088, 3151, 3176, 3238, 3376, 3888, 4051, 4326, 4488]);
        const shifted2FTreeIds = upperWalls
          .filter(
            w =>
              Array.isArray(w.c) &&
              w.sight === 10 &&
              (legacyShifted2FX.has(Math.round(w.c[0] - ox)) || legacyShifted2FX.has(Math.round(w.c[2] - ox)))
          )
          .map(w => w.id);
        if (shifted2FTreeIds.length > 0) {
          await scene.deleteEmbeddedDocuments('Wall', shifted2FTreeIds);
          changed = true;
          upperWalls = Array.from(scene.walls || []).filter(is2FWall);

          const aligned2FTreeSegments = [
            [3100, 3351, 2863, 3426],
            [2813, 3763, 2863, 3426],
            [3188, 3926, 2963, 3926],
            [3250, 3626, 3100, 3351],
            [4063, 3601, 3388, 3363],
            [3163, 2938, 3388, 3363],
            [4338, 3526, 4063, 3601],
            [3900, 2938, 4500, 3213],
            [4500, 3213, 4338, 3526],
            [3900, 2938, 3163, 2938],
            [3250, 3626, 3188, 3926],
            [2963, 3926, 2813, 3763]
          ].filter(seg => !upperWalls.some(w => hasSameSegment(w, seg)));

          if (aligned2FTreeSegments.length > 0) {
            const wallFields = foundry.documents?.BaseWall?.schema?.fields || {};
            const scope2F = {};
            if ('levels' in wallFields) scope2F.levels = [level2F.id];
            else if ('level' in wallFields) scope2F.level = level2F.id;
            if ('elevation' in wallFields) scope2F.elevation = { bottom: 10, top: 20 };
            await scene.createEmbeddedDocuments(
              'Wall',
              aligned2FTreeSegments.map(([x1, y1, x2, y2]) => ({
                c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy],
                door: 0,
                ds: 0,
                move: 20,
                sight: 10,
                light: 10,
                sound: 10,
                ...scope2F
              }))
            );
          }
        }
      }

      const levelRoof = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'HintzRoof' || l.name === 'Roof'
      );
      if (levelRoof) {
        const isRoofWall = (w) =>
          w.level === levelRoof.id ||
          w.levels?.has?.(levelRoof.id) ||
          (Array.isArray(w.levels) && w.levels.includes(levelRoof.id)) ||
          (w.elevation?.bottom === 20 && w.elevation?.top === 30);

        let roofWalls = Array.from(scene.walls || []).filter(isRoofWall);
        const wallFields = foundry.documents?.BaseWall?.schema?.fields || {};
        const roofScopeFields = {};
        if ('levels' in wallFields) roofScopeFields.levels = [levelRoof.id];
        else if ('level' in wallFields) roofScopeFields.level = levelRoof.id;
        if ('elevation' in wallFields) roofScopeFields.elevation = { bottom: 20, top: 30 };

        const hasLegacyTearoomSouth = roofWalls.some(w => w.c?.[1] === 3800 + oy || w.c?.[3] === 3800 + oy);
        if (hasLegacyTearoomSouth) {
          const legacyWallIds = roofWalls
            .filter(
              w =>
                (w.door === 0 && w.move === 20 && w.sight === 0 && w.sound === 20) ||
                (w.door === 1 && w.c?.[1] >= 2500 + oy && w.c?.[0] >= 1600 + ox)
            )
            .map(w => w.id);

          if (legacyWallIds.length > 0) {
            await scene.deleteEmbeddedDocuments('Wall', legacyWallIds);
            changed = true;
          }

          const windowPreset = WALL_PRESETS.window;
          const alignedRoofCoords = [
            [2000, 2400, 2400, 2400],
            [2400, 2400, 2400, 3000],
            [2400, 3000, 2000, 3000],
            [1900, 2400, 1900, 3000],
            [1100, 3200, 1600, 3200],
            [1800, 3200, 2300, 3200],
            [2300, 3200, 2300, 3700],
            [2300, 3700, 1100, 3700],
            [1100, 3200, 1100, 3400],
            [1100, 3500, 1100, 3700]
          ];
          const replacementWalls = alignedRoofCoords.map(([x1, y1, x2, y2]) => ({
            c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy],
            door: windowPreset.door,
            ds: windowPreset.ds,
            move: windowPreset.move,
            sight: windowPreset.sight,
            light: windowPreset.light,
            sound: windowPreset.sound,
            ...roofScopeFields
          }));
          await scene.createEmbeddedDocuments('Wall', replacementWalls);
          changed = true;
          roofWalls = Array.from(scene.walls || []).filter(isRoofWall);
        }

        // Split any unbroken Tearoom west wall ([1100, 3200..3700]) to open y=3400..3500 into the SW stairwell,
        // remove any legacy south-side wall on the Central Roof Stairs ([1400..1600, 2900]),
        // replace legacy coarse Roof canopy lines ([2700,3500..4550,3700]) with contoured LIMITED tree walls,
        // and backfill invisible stairwell railings around both the Central (N, E, W) and South-Western (N, S) Roof staircases.
        const legacyCanopySegs = [
          [2700, 3500, 3200, 3300],
          [3200, 3300, 3800, 2850],
          [3800, 2850, 4550, 2950],
          [4550, 2950, 4550, 3700]
        ];
        const hadLegacyCanopy = roofWalls.some(w => legacyCanopySegs.some(seg => hasSameSegment(w, seg)));
        const obsoleteRoofWallIds = roofWalls
          .filter(w => {
            if (!Array.isArray(w.c)) return false;
            const [x1, y1, x2, y2] = w.c;
            const isUnbrokenTearoomWest =
              x1 === 1100 + ox &&
              x2 === 1100 + ox &&
              Math.min(y1, y2) === 3200 + oy &&
              Math.max(y1, y2) === 3700 + oy;
            const isLegacyCentralStairSouth = hasSameSegment(w, [1400, 2900, 1600, 2900]);
            const isLegacyCanopy = legacyCanopySegs.some(seg => hasSameSegment(w, seg));
            return isUnbrokenTearoomWest || isLegacyCentralStairSouth || isLegacyCanopy;
          })
          .map(w => w.id);

        if (obsoleteRoofWallIds.length > 0) {
          await scene.deleteEmbeddedDocuments('Wall', obsoleteRoofWallIds);
          changed = true;
          roofWalls = Array.from(scene.walls || []).filter(isRoofWall);
        }

        const requiredRoofSegments = [
          { seg: [1100, 3200, 1100, 3400], kind: 'window' },
          { seg: [1100, 3500, 1100, 3700], kind: 'window' },
          { seg: [1400, 2500, 1400, 2900], kind: 'invisible' },
          { seg: [1400, 2500, 1600, 2500], kind: 'invisible' },
          { seg: [1600, 2900, 1600, 2500], kind: 'invisible' },
          { seg: [900, 3400, 1100, 3400], kind: 'invisible' },
          { seg: [900, 3500, 1100, 3500], kind: 'invisible' },
          ...(hadLegacyCanopy
            ? [
                { seg: [4075, 3601, 3400, 3363], kind: 'limitedWall' },
                { seg: [3912, 2938, 4512, 3213], kind: 'limitedWall' },
                { seg: [4512, 3213, 4350, 3526], kind: 'limitedWall' },
                { seg: [3912, 2938, 3175, 2938], kind: 'limitedWall' },
                { seg: [4350, 3526, 4075, 3601], kind: 'limitedWall' },
                { seg: [3175, 2938, 3400, 3363], kind: 'limitedWall' }
              ]
            : [])
        ];
        const missingRoofWalls = requiredRoofSegments.filter(
          ({ seg }) => !roofWalls.some(w => hasSameSegment(w, seg))
        );
        if (missingRoofWalls.length > 0) {
          await scene.createEmbeddedDocuments(
            'Wall',
            missingRoofWalls.map(({ seg: [x1, y1, x2, y2], kind }) => {
              const wp =
                kind === 'limitedWall'
                  ? { door: 0, ds: 0, move: 20, sight: 10, light: 10, sound: 10 }
                  : (WALL_PRESETS[kind] || WALL_PRESETS.invisible);
              return {
                c: [x1 + ox, y1 + oy, x2 + ox, y2 + oy],
                door: wp.door,
                ds: wp.ds,
                move: wp.move,
                sight: wp.sight,
                light: wp.light,
                sound: wp.sound,
                ...roofScopeFields
              };
            })
          );
          changed = true;
        }
      }

      // Sync canonical default door states (8 default-open doors in Dining/Ballroom/Kitchen, 39 closed, 1 locked) on one-time geometry upgrade
      if (await this.restoreDefaultDoorStates(scene)) {
        changed = true;
      }
      if (!isSolvingPhase) {
        if (await this.setCoatCheckBackDoorLocked(scene, true)) {
          changed = true;
        }
      }

      if (typeof scene.setFlag === 'function') {
        await scene.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.GEOMETRY_VERSION, HINTZ_MANOR.GEOMETRY_VERSION);
      } else if (typeof scene.update === 'function') {
        await scene.update({
          [`flags.${HINTZ_MANOR.ID}.${HINTZ_MANOR.FLAGS.GEOMETRY_VERSION}`]: HINTZ_MANOR.GEOMETRY_VERSION
        });
      }
    }

    // 5. Sync scene tokens with the GM's Active Cast selection & backfill token npcId flags
    if (await this.syncActiveCastTokens(scene, null, { notify: false })) {
      changed = true;
    }

    // 6. Rescue any active NPC tokens currently stranded inside voids, pillars, or outside valid floor spaces
    const gridSize = scene.grid?.size || 100;
    const allTokens = Array.from(scene.tokens || []);
    const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
    const occupiedCells = new Set(
      allTokens
        .filter(t => !t.hidden)
        .map(t => `${t.x},${t.y},${t.elevation ?? 0}`)
    );

    const rescueUpdates = [];
    for (const tokenDoc of allTokens) {
      if (tokenDoc.hidden) continue;
      const npcId =
        tokenDoc.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
        tokenDoc.actor?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
        game.actors?.get?.(tokenDoc.actorId)?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
        NPC_ROSTER.find(n => n.name === tokenDoc.name)?.id;
      if (!npcId) continue;

      const elev = tokenDoc.elevation ?? 0;
      const floorSpec = MANOR_FLOORS.find(f => elev >= f.bottom && elev < f.top);
      const cx = (tokenDoc.x ?? 0) + ((tokenDoc.width || 1) * gridSize) / 2;
      const cy = (tokenDoc.y ?? 0) + ((tokenDoc.height || 1) * gridSize) / 2;
      const localX = cx - ox;
      const localY = cy - oy;

      const floorSpaces = (floorSpec
        ? MANOR_SPACES.filter(s => s.floorKey === floorSpec.key)
        : MANOR_SPACES
      ).filter(s => isSolvingPhase || !s.inaccessibleDuringPlay);
      const getAllowedShapes = (space) =>
        Array.isArray(space.npcZones) && space.npcZones.length > 0 ? space.npcZones : space.shapes;

      const inValidSpace = floorSpaces.some(space =>
        getAllowedShapes(space).some(
          s => localX >= s.x && localX < s.x + s.width && localY >= s.y && localY < s.y + s.height
        )
      );
      if (inValidSpace || floorSpaces.length === 0) continue;

      const containingSpace = floorSpaces.find(space =>
        space.shapes.some(
          s => localX >= s.x && localX < s.x + s.width && localY >= s.y && localY < s.y + s.height
        )
      );

      let nearestSpace = containingSpace || floorSpaces[0];
      if (!containingSpace) {
        let minDist = Infinity;
        for (const space of floorSpaces) {
          for (const s of getAllowedShapes(space)) {
            const rx = Math.max(s.x, Math.min(localX, s.x + s.width));
            const ry = Math.max(s.y, Math.min(localY, s.y + s.height));
            const d = Math.hypot(localX - rx, localY - ry);
            if (d < minDist) {
              minDist = d;
              nearestSpace = space;
            }
          }
        }
      }

      occupiedCells.delete(`${tokenDoc.x},${tokenDoc.y},${elev}`);
      const rescuedCell = this.#findSpawnCellInSpace(
        scene,
        nearestSpace.name,
        ox,
        oy,
        gridSize,
        occupiedCells,
        { x: cx, y: cy }
      );
      const patch = {
        _id: tokenDoc.id,
        x: rescuedCell.x,
        y: rescuedCell.y,
        elevation: rescuedCell.elevation
      };
      const targetFloor = MANOR_FLOORS.find(f => f.key === nearestSpace.floorKey);
      const levelDoc = targetFloor
        ? Array.from(scene.levels || []).find(
            l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === targetFloor.key || l.name === targetFloor.name
          )
        : null;
      if ('level' in tokenFields && levelDoc) {
        patch.level = levelDoc.id;
      }
      rescueUpdates.push(patch);
    }

    if (rescueUpdates.length > 0) {
      await this.withStairRegionsSuspended(scene, async () => {
        for (const t of allTokens) t.stopMovement?.();
        await scene.updateEmbeddedDocuments('Token', rescueUpdates, { teleport: true, animate: false });
      });
      changed = true;
    }

    if (changed && canvas?.ready && canvas.scene?.id === scene.id) {
      try {
        canvas.perception?.update({
          refreshLighting: true,
          refreshVision: true,
          refreshOcclusion: true
        });
      } catch (err) {
        console.warn(`${HINTZ_MANOR.TITLE} | Perception refresh warning after cleanup:`, err);
      }
    }

    return changed;
  }

  /**
   * Ensures a Hintz Manor scene has Shared Fog enabled, seeds native FogExploration masks
   * for all users, and optionally runs a temporary wall-ignoring AmbientLight vision pulse.
   * @param {Scene} [scene=canvas?.scene]
   * @param {Object} [options]
   * @param {boolean} [options.pulseLights=true]
   * @returns {Promise<boolean>}
   */
  static async preExploreSceneFog(scene = canvas?.scene, { pulseLights = true } = {}) {
    if (!game.user?.isGM || !scene) return false;

    await this.cleanupLegacySurfaceAndFog(scene);

    const sceneFields = foundry.documents?.BaseScene?.schema?.fields || {};
    const scenePatch = {};
    if ('fogExploration' in sceneFields) scenePatch.fogExploration = true;
    if (sceneFields.fog?.fields) {
      const fogFields = sceneFields.fog.fields;
      const sharedMode = CONST?.FOG_EXPLORATION_MODES?.SHARED ?? 2;
      const fogPatch = {};
      if ('exploration' in fogFields) fogPatch.exploration = true;
      if ('mode' in fogFields) fogPatch.mode = sharedMode;
      else if ('explorationMode' in fogFields) fogPatch.explorationMode = sharedMode;
      if (Object.keys(fogPatch).length > 0) scenePatch.fog = fogPatch;
    }
    if (Object.keys(scenePatch).length > 0) {
      await scene.update(scenePatch);
    }

    await this.seedFogExploration(scene);

    if (pulseLights && canvas?.ready && canvas.scene?.id === scene.id) {
      const lightFields = foundry.documents?.BaseAmbientLight?.schema?.fields || {};
      const dims = scene.dimensions || {};
      const cx = (dims.sceneX ?? 0) + (dims.sceneWidth ?? scene.width ?? 6000) / 2;
      const cy = (dims.sceneY ?? 0) + (dims.sceneHeight ?? scene.height ?? 4800) / 2;
      const maxSpan = Math.max(dims.width || 6600, dims.height || 5400);
      const gridSize = scene.grid?.size || 100;
      const gridDist = scene.grid?.distance || 5;
      const maxR = Math.ceil((maxSpan / gridSize) * gridDist);

      const levelDocs = Array.from(scene.levels || []);
      const targets = levelDocs.length > 0 ? levelDocs : [null];
      const tempLightData = targets.map((lvl) => {
        const lightDoc = {
          x: cx,
          y: cy,
          config: {
            dim: maxR,
            bright: maxR,
            alpha: 0
          }
        };
        if ('walls' in lightFields) lightDoc.walls = false;
        if ('vision' in lightFields) lightDoc.vision = true;
        if ('elevation' in lightFields) lightDoc.elevation = lvl?.elevation?.bottom ?? 0;
        if ('level' in lightFields && lvl) lightDoc.level = lvl.id;
        return lightDoc;
      });

      let createdIds = [];
      try {
        const createdLights = await scene.createEmbeddedDocuments('AmbientLight', tempLightData);
        createdIds = createdLights.map(l => l.id);
        await new Promise(resolve => setTimeout(resolve, 250));
        if (canvas.fog?.commit) canvas.fog.commit();
        if (canvas.fog?.save) await canvas.fog.save();
      } catch (pulseErr) {
        console.warn(`${HINTZ_MANOR.TITLE} | Temporary vision-pulse light warning:`, pulseErr);
      } finally {
        if (createdIds.length > 0) {
          try {
            await scene.deleteEmbeddedDocuments('AmbientLight', createdIds);
          } catch (cleanupErr) {
            console.warn(`${HINTZ_MANOR.TITLE} | Failed cleaning up temporary pulse lights:`, cleanupErr);
          }
        }
      }

      await this.seedFogExploration(scene);
    }

    return true;
  }

  /**
   * Imports Hintz Manor as a unified 4-Level Foundry V14 Scene with padding-aligned walls,
   * cross-level visibility, subtle vision shading, 48 room Regions, and NPC tokens.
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
    this._cachedGeometry = geometry;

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
      fogExploration: true,
      flags: {
        [HINTZ_MANOR.ID]: {
          isManorScene: true,
          [HINTZ_MANOR.FLAGS.GEOMETRY_VERSION]: HINTZ_MANOR.GEOMETRY_VERSION
        }
      }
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
      const fogFields = sceneFields.fog.fields;
      const sharedMode = CONST?.FOG_EXPLORATION_MODES?.SHARED ?? 2;
      const fogData = {};
      if ('exploration' in fogFields) fogData.exploration = true;
      if ('mode' in fogFields) fogData.mode = sharedMode;
      else if ('explorationMode' in fogFields) fogData.explorationMode = sharedMode;
      if (Object.keys(fogData).length > 0) sceneData.fog = fogData;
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
        const wallPayload = {
          c: [seg.c[0] + ox, seg.c[1] + oy, seg.c[2] + ox, seg.c[3] + oy],
          door: seg.door ?? preset.door,
          ds: seg.ds ?? preset.ds,
          move: seg.move ?? preset.move,
          sight: seg.sight ?? preset.sight,
          light: seg.light ?? preset.light,
          sound: seg.sound ?? preset.sound,
          ...scopeFields
        };
        if (seg.dir && 'dir' in wallFields) {
          wallPayload.dir = seg.dir;
        }
        if (seg.threshold && 'threshold' in wallFields) {
          wallPayload.threshold = seg.threshold;
        }
        allWalls.push(wallPayload);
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
      if ('visibility' in regionFields) {
        regionData.visibility = CONST?.REGION_VISIBILITY?.LAYER ?? 0;
      }
      regionDocs.push(regionData);
    }

    try {
      await scene.createEmbeddedDocuments('Region', regionDocs);
      await this.ensureStairRegions(scene);
    } catch (regionErr) {
      console.warn(`${HINTZ_MANOR.TITLE} | Could not create Regions automatically:`, regionErr);
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Scene created, but Regions skipped (${regionErr.message}).`);
    }

    if (spawnTokens) {
      await this.spawnNPCTokens(scene, activeNpcIds);
    }

    await scene.view();
    await this.preExploreSceneFog(scene, { pulseLights: true });
    ui.notifications.info(
      `${HINTZ_MANOR.TITLE}: Imported 4-level Manor Scene (${allWalls.length} walls/windows/doors, padding offset +${ox},+${oy}).`
    );
    return scene;
  }

  /**
   * Serializes all WallDocuments across all 4 levels of a Hintz Manor Scene back into the exact
   * unpadded manor-geometry.json schema, preserving custom Foundry wall/window/door overrides.
   * @param {Scene|null} [scene=null]
   * @returns {{sceneName: string, data: Object, json: string, totalSegments: number, countsByFloor: Object}|null}
   */
  static exportSceneGeometry(scene = null) {
    const targetScene =
      scene ||
      (canvas?.scene &&
      (canvas.scene.getFlag?.(HINTZ_MANOR.ID, 'isManorScene') === true || canvas.scene.name === HINTZ_MANOR.TITLE)
        ? canvas.scene
        : null) ||
      game.scenes?.find?.(s => s.getFlag?.(HINTZ_MANOR.ID, 'isManorScene') === true || s.name === HINTZ_MANOR.TITLE) ||
      canvas?.scene ||
      null;
    if (!targetScene) return null;

    const ppg = targetScene.grid?.size || 100;
    const mapCols = Math.round((targetScene.width || 6000) / ppg);
    const mapRows = Math.round((targetScene.height || 4800) / ppg);
    const { ox, oy } = this.getSceneOriginOffset(targetScene);

    const levelDocs = Array.from(targetScene.levels || []);
    const levelIdToFloorKey = new Map();
    for (const floor of MANOR_FLOORS) {
      const match = levelDocs.find(
        l =>
          l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floor.key ||
          l.name === floor.name ||
          (l.elevation && l.elevation.bottom === floor.bottom && l.elevation.top === floor.top)
      );
      if (match?.id) levelIdToFloorKey.set(match.id, floor.key);
    }

    const roundCoord = (v) => {
      const r = Math.round(v * 100) / 100;
      return Object.is(r, -0) ? 0 : r;
    };

    const classifyWallKind = (w) => {
      const door = Number(w.door ?? 0);
      const move = Number(w.move ?? 20);
      const sight = Number(w.sight ?? 20);
      const light = Number(w.light ?? 20);
      const sound = Number(w.sound ?? 20);
      if (door > 0) return 'door';
      if (move === 0 && sight === 10) return 'terrain';
      if (move === 0 && sight === 20) return 'canopy';
      if (move > 0 && sight === 0 && light === 0 && sound === 0) return 'invisible';
      if (move > 0 && (sight === 0 || sight === 30)) return 'window';
      return 'wall';
    };

    const output = {};
    const countsByFloor = {};
    for (const floor of MANOR_FLOORS) {
      output[floor.key] = {
        resolution: {
          pixels_per_grid: ppg,
          map_size: { x: mapCols, y: mapRows }
        },
        segments: []
      };
      countsByFloor[floor.key] = 0;
    }

    const lockedState = CONST?.WALL_DOOR_STATES?.LOCKED ?? 2;
    let totalSegments = 0;

    for (const rawWall of Array.from(targetScene.walls || [])) {
      const w = rawWall?.document || rawWall;
      if (!w || !Array.isArray(w.c) || w.c.length < 4) continue;

      const matchedFloorKeys = [];
      const wallLevelIds = w.levels instanceof Set
        ? Array.from(w.levels)
        : Array.isArray(w.levels)
          ? w.levels
          : w.level
            ? [w.level]
            : [];

      for (const lid of wallLevelIds) {
        const fk = levelIdToFloorKey.get(lid);
        if (fk && !matchedFloorKeys.includes(fk)) matchedFloorKeys.push(fk);
      }

      if (matchedFloorKeys.length === 0 && w.elevation && Number.isFinite(w.elevation.bottom)) {
        const elevFloor = MANOR_FLOORS.find(
          f => w.elevation.bottom >= f.bottom && w.elevation.bottom < f.top
        );
        if (elevFloor) matchedFloorKeys.push(elevFloor.key);
      }
      if (matchedFloorKeys.length === 0) {
        matchedFloorKeys.push('Hintz1f');
      }

      const kind = classifyWallKind(w);
      const preset = WALL_PRESETS[kind] || WALL_PRESETS.wall;
      const seg = {
        c: [
          roundCoord(w.c[0] - ox),
          roundCoord(w.c[1] - oy),
          roundCoord(w.c[2] - ox),
          roundCoord(w.c[3] - oy)
        ],
        kind
      };

      const door = Number(w.door ?? preset.door);
      const rawDs = Number(w.ds ?? preset.ds);
      const normalizedDs = door > 0 ? rawDs : 0;
      const dir = Number(w.dir ?? 0);
      const move = Number(w.move ?? preset.move);
      const sight = Number(w.sight ?? preset.sight);
      const light = Number(w.light ?? preset.light);
      const sound = Number(w.sound ?? preset.sound);

      if (door !== preset.door) seg.door = door;
      if (kind === 'door' || normalizedDs !== preset.ds) {
        seg.ds = normalizedDs;
      }
      if (dir !== 0) seg.dir = dir;
      if (move !== preset.move) seg.move = move;
      if (sight !== preset.sight) seg.sight = sight;
      if (light !== preset.light) seg.light = light;
      if (sound !== preset.sound) seg.sound = sound;

      const thr = w.threshold;
      if (thr && (thr.light != null || thr.sight != null || thr.sound != null)) {
        seg.threshold = {
          ...(thr.light != null ? { light: thr.light } : {}),
          ...(thr.sight != null ? { sight: thr.sight } : {}),
          ...(thr.sound != null ? { sound: thr.sound } : {}),
          ...(thr.attenuation ? { attenuation: true } : {})
        };
      }

      for (const fk of matchedFloorKeys) {
        output[fk].segments.push(structuredClone(seg));
        countsByFloor[fk] += 1;
        totalSegments += 1;
      }
    }

    return {
      sceneName: targetScene.name,
      data: output,
      json: `${JSON.stringify(output, null, 2)}\n`,
      totalSegments,
      countsByFloor
    };
  }

  /**
   * Exports all 4 levels of walls/windows/doors from the Hintz Manor Scene and downloads manor-geometry.json.
   * @param {Scene|null} [scene=null]
   * @returns {Promise<Object|null>}
   */
  static async downloadSceneGeometry(scene = null) {
    if (!game.user?.isGM) return null;

    const exported = this.exportSceneGeometry(scene);
    if (!exported) {
      ui.notifications?.warn?.(`${HINTZ_MANOR.TITLE}: Open or import the Hintz Manor scene before exporting wall geometry.`);
      return null;
    }

    const saveFn =
      foundry?.utils?.saveDataToFile ||
      (typeof saveDataToFile === 'function' ? saveDataToFile : null);

    if (saveFn) {
      saveFn(exported.json, 'application/json', 'manor-geometry.json');
    } else if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      const blob = new Blob([exported.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'manor-geometry.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    const summary = MANOR_FLOORS.map(f => `${f.idSlug}: ${exported.countsByFloor[f.key] || 0}`).join(', ');
    ui.notifications?.info?.(
      `${HINTZ_MANOR.TITLE}: Exported manor-geometry.json (${exported.totalSegments} segments — ${summary}).`
    );
    return exported;
  }

  /**
   * Restores all door WallDocuments on a Hintz Manor scene back to their canonical default door states
   * (ds: 0 Closed, ds: 1 Open, ds: 2 Locked) defined in manor-geometry.json.
   * Called on Reset Mystery / 1-Click Full Setup so doors toggled during play return to their map defaults.
   * @param {Scene} [scene=canvas?.scene]
   * @param {Object|null} [geometry=null]
   * @returns {Promise<boolean>}
   */
  static async restoreDefaultDoorStates(scene = canvas?.scene, geometry = null) {
    if (!game.user?.isGM || !scene) return false;

    const geo = geometry || (await this.loadCanonicalGeometry());
    if (!geo) return false;

    const { ox, oy } = this.getSceneOriginOffset(scene);
    const levelDocs = Array.from(scene.levels || []);
    const levelIdToFloorKey = new Map();
    for (const floor of MANOR_FLOORS) {
      const match = levelDocs.find(
        l =>
          l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floor.key ||
          l.name === floor.name ||
          (l.elevation && l.elevation.bottom === floor.bottom && l.elevation.top === floor.top)
      );
      if (match?.id) levelIdToFloorKey.set(match.id, floor.key);
    }

    const doorsByFloor = new Map();
    for (const floor of MANOR_FLOORS) {
      const segs = (geo[floor.key]?.segments || []).filter(
        s => Array.isArray(s.c) && s.c.length >= 4 && (s.kind === 'door' || Number(s.door ?? 0) > 0)
      );
      doorsByFloor.set(floor.key, segs);
    }

    const updates = [];
    for (const rawWall of Array.from(scene.walls || [])) {
      const w = rawWall?.document || rawWall;
      if (!w || !(Number(w.door ?? 0) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;

      let floorKey = null;
      const wallLevelIds = w.levels instanceof Set
        ? Array.from(w.levels)
        : Array.isArray(w.levels)
          ? w.levels
          : w.level
            ? [w.level]
            : [];
      for (const lid of wallLevelIds) {
        const fk = levelIdToFloorKey.get(lid);
        if (fk) {
          floorKey = fk;
          break;
        }
      }
      if (!floorKey && w.elevation && Number.isFinite(w.elevation.bottom)) {
        const elevFloor = MANOR_FLOORS.find(
          f => w.elevation.bottom >= f.bottom && w.elevation.bottom < f.top
        );
        if (elevFloor) floorKey = elevFloor.key;
      }
      if (!floorKey) floorKey = 'Hintz1f';

      const lx1 = w.c[0] - ox;
      const ly1 = w.c[1] - oy;
      const lx2 = w.c[2] - ox;
      const ly2 = w.c[3] - oy;

      // Coat Check's back door lock is managed explicitly per mystery phase
      if (
        floorKey === 'Hintz1f' &&
        Math.abs(lx1 - 2300) <= 1 &&
        Math.abs(lx2 - 2300) <= 1 &&
        Math.abs(Math.min(ly1, ly2) - 3700) <= 1 &&
        Math.abs(Math.max(ly1, ly2) - 3800) <= 1
      ) {
        continue;
      }

      const candidates = doorsByFloor.get(floorKey) || [];
      const matchedSeg = candidates.find(seg => {
        const [sx1, sy1, sx2, sy2] = seg.c;
        return (
          (Math.abs(lx1 - sx1) <= 1 && Math.abs(ly1 - sy1) <= 1 && Math.abs(lx2 - sx2) <= 1 && Math.abs(ly2 - sy2) <= 1) ||
          (Math.abs(lx1 - sx2) <= 1 && Math.abs(ly1 - sy2) <= 1 && Math.abs(lx2 - sx1) <= 1 && Math.abs(ly2 - sy1) <= 1)
        );
      });
      if (!matchedSeg) continue;

      const defaultDs = Number(matchedSeg.ds ?? WALL_PRESETS.door.ds);
      if (Number(w.ds ?? 0) !== defaultDs) {
        updates.push({ _id: w.id, ds: defaultDs });
      }
    }

    if (updates.length === 0) return false;
    await scene.updateEmbeddedDocuments('Wall', updates);
    return true;
  }

  /**
   * Locks or unlocks the Coat Check back room partition door ([2300, 3700]..[2300, 3800] on 1F).
   * @param {Scene} [scene=canvas?.scene]
   * @param {boolean} [locked=true]
   * @returns {Promise<boolean>}
   */
  static async setCoatCheckBackDoorLocked(scene = canvas?.scene, locked = true) {
    if (!game.user?.isGM || !scene) return false;
    const { ox, oy } = this.getSceneOriginOffset(scene);
    const level1F = Array.from(scene.levels || []).find(
      l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === 'Hintz1f' || l.name === 'Ground Floor (1F)'
    );
    const is1FWall = (w) =>
      (level1F &&
        (w.level === level1F.id ||
          w.levels?.has?.(level1F.id) ||
          (Array.isArray(w.levels) && w.levels.includes(level1F.id)))) ||
      (w.elevation?.bottom === 0 && w.elevation?.top === 10);

    const targetState = locked
      ? (CONST?.WALL_DOOR_STATES?.LOCKED ?? 2)
      : (CONST?.WALL_DOOR_STATES?.CLOSED ?? 0);

    const updates = [];
    for (const w of Array.from(scene.walls || [])) {
      if (!is1FWall(w) || w.door !== 1 || !Array.isArray(w.c)) continue;
      const [x1, y1, x2, y2] = w.c;
      if (
        x1 === 2300 + ox &&
        x2 === 2300 + ox &&
        Math.min(y1, y2) === 3700 + oy &&
        Math.max(y1, y2) === 3800 + oy &&
        w.ds !== targetState
      ) {
        updates.push({ _id: w.id, ds: targetState });
      }
    }
    if (updates.length === 0) return false;
    await scene.updateEmbeddedDocuments('Wall', updates);
    return true;
  }

  /**
   * Synchronizes tokens on the Manor scene with the active cast: deletes inactive roster tokens,
   * backfills token-level npcId flags so visual edits cannot detach identity, and spawns missing active tokens.
   * @param {Scene} [scene=canvas?.scene]
   * @param {string[]|null} [activeNpcIds=null]
   * @param {Object} [options]
   * @param {boolean} [options.notify=false]
   * @returns {Promise<boolean>}
   */
  static async syncActiveCastTokens(scene = canvas?.scene, activeNpcIds = null, { notify = false } = {}) {
    if (!game.user?.isGM || !scene) return false;

    let resolvedIds = activeNpcIds;
    if (!Array.isArray(resolvedIds)) {
      const caseJournal = game.journal?.find(
        j => j.name === HINTZ_MANOR.GM_CASE_JOURNAL_NAME || j.getFlag?.(HINTZ_MANOR.ID, 'isCaseFile') === true
      );
      resolvedIds = caseJournal?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.CASE_DATA)?.activeNpcIds ?? null;
    }

    const allowedSet = Array.isArray(resolvedIds) && resolvedIds.length > 0
      ? new Set(['lord-hintz', ...resolvedIds])
      : null;

    const toDeleteIds = [];
    const tokenUpdates = [];
    const updatedActors = new Set();

    for (const t of Array.from(scene.tokens || [])) {
      const tokenFlag = t.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID);
      const npcId =
        tokenFlag ||
        t.actor?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
        game.actors?.get?.(t.actorId)?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
        NPC_ROSTER.find(n => n.name === t.name)?.id;

      if (!npcId) continue;

      if (allowedSet && !allowedSet.has(npcId)) {
        toDeleteIds.push(t.id);
      } else {
        const npc = NPC_ROSTER.find(n => n.id === npcId);
        const actor = t.actor || game.actors?.get?.(t.actorId) || (npc ? this.findActorForNPC(npc) : null);
        if (
          actor &&
          npc?.tokenColor &&
          !updatedActors.has(actor.id) &&
          this.isDefaultTokenTint(actor.prototypeToken?.texture?.tint) &&
          typeof actor.update === 'function'
        ) {
          updatedActors.add(actor.id);
          await actor.update({ 'prototypeToken.texture.tint': npc.tokenColor });
        }

        const patch = { _id: t.id };
        let needsPatch = false;
        if (!tokenFlag) {
          patch[`flags.${HINTZ_MANOR.ID}.${HINTZ_MANOR.FLAGS.NPC_ID}`] = npcId;
          needsPatch = true;
        }
        if (npc?.tokenColor && this.isDefaultTokenTint(t.texture?.tint)) {
          patch['texture.tint'] = this.resolveNpcTokenTint(npc, actor);
          needsPatch = true;
        }
        if (needsPatch) tokenUpdates.push(patch);
      }
    }

    let modified = false;
    if (toDeleteIds.length > 0) {
      await scene.deleteEmbeddedDocuments('Token', toDeleteIds);
      modified = true;
    }
    if (tokenUpdates.length > 0) {
      await scene.updateEmbeddedDocuments('Token', tokenUpdates);
      modified = true;
    }
    if (allowedSet) {
      const created = await this.spawnNPCTokens(scene, Array.from(allowedSet), { notify });
      if (created.length > 0) modified = true;
    }

    return modified;
  }

  /**
   * Spawns Lord Hintz plus any selected active NPCs into their starting rooms on the target scene,
   * accounting for scene padding offset (sceneX, sceneY) and starting floor elevation/level.
   * @param {Scene} [scene=canvas.scene]
   * @param {string[]|null} [activeNpcIds=null]
   * @param {Object} [options]
   * @param {boolean} [options.notify=true]
   * @returns {Promise<TokenDocument[]>}
   */
  static async spawnNPCTokens(scene = canvas?.scene, activeNpcIds = null, { notify = true } = {}) {
    if (!game.user.isGM || !scene) return [];

    const actors = await this.importAllActors();
    const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
    const { ox, oy } = this.getSceneOriginOffset(scene);
    const gridSize = scene.grid?.size || 100;
    const occupiedCells = new Set(
      Array.from(scene.tokens || [])
        .filter(t => !t.hidden)
        .map(t => `${t.x},${t.y},${t.elevation ?? 0}`)
    );
    const toSpawn = [];

    const allowedIds = activeNpcIds ? new Set(['lord-hintz', ...activeNpcIds]) : null;

    for (const npc of NPC_ROSTER) {
      if (allowedIds && !allowedIds.has(npc.id)) continue;

      const actor = actors.find(
        a => a.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npc.id || a.name === npc.name
      );
      if (!actor) continue;

      const alreadyPlaced = scene.tokens?.some(
        t =>
          t.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npc.id ||
          t.actorId === actor.id ||
          t.name === npc.name
      );
      if (alreadyPlaced) continue;

      const space = MANOR_SPACES.find(s => s.name === npc.startingRoom);
      const floorSpec = MANOR_FLOORS.find(f => f.key === (space?.floorKey || 'Hintz1f')) || MANOR_FLOORS[1];
      const levelDoc = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floorSpec.key || l.name === floorSpec.name
      ) || Array.from(scene.levels || [])[0];

      const anchor = npc.startingRoom === 'Garden' ? { x: 2800 + ox, y: 2900 + oy } : null;
      const cell = this.#findSpawnCellInSpace(scene, npc.startingRoom, ox, oy, gridSize, occupiedCells, anchor);
      const resolvedTint = this.resolveNpcTokenTint(npc, actor);

      const tokenData = {
        name: npc.name,
        actorId: actor.id,
        actorLink: true,
        x: cell.x,
        y: cell.y,
        elevation: floorSpec.bottom,
        texture: {
          src: actor.img || npc.avatar || 'icons/svg/mystery-man.svg',
          tint: resolvedTint
        },
        sight: { enabled: true },
        flags: {
          [HINTZ_MANOR.ID]: {
            [HINTZ_MANOR.FLAGS.NPC_ID]: npc.id
          }
        }
      };

      if ('level' in tokenFields && levelDoc) {
        tokenData.level = levelDoc.id;
      }

      toSpawn.push(tokenData);
    }

    if (toSpawn.length === 0) {
      if (notify) {
        ui.notifications.info(`${HINTZ_MANOR.TITLE}: Selected NPC tokens are already placed on "${scene.name}".`);
      }
      return [];
    }

    const created = await scene.createEmbeddedDocuments('Token', toSpawn);
    if (notify) {
      ui.notifications.info(`${HINTZ_MANOR.TITLE}: Spawned ${created.length} NPC tokens into their starting rooms.`);
    }
    return created;
  }

  /**
   * Temporarily disables changeLevel behaviors on Hintz Manor Stair Zone Regions while executing
   * a bulk administrative token reposition (such as Reset Mystery or token rescue) so straight-line
   * coordinate updates across the map can never trigger a V14 floor-selection prompt.
   * @param {Scene} scene
   * @param {Function} fn
   * @returns {Promise<any>}
   */
  static async withStairRegionsSuspended(scene, fn) {
    if (!scene) return await fn();

    const toggled = [];
    try {
      for (const rawRegion of Array.from(scene.regions || [])) {
        const reg = rawRegion?.document || rawRegion;
        const isStair =
          reg?.getFlag?.(HINTZ_MANOR.ID, 'isStairZone') === true ||
          Boolean(reg?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.STAIR_ID)) ||
          String(reg?.name || '').startsWith('Stairs:');
        if (!isStair || typeof reg.updateEmbeddedDocuments !== 'function') continue;

        const activeBehaviors = Array.from(reg.behaviors || []).filter(
          b => b?.type === 'changeLevel' && !b.disabled && b.id
        );
        if (activeBehaviors.length > 0) {
          await reg
            .updateEmbeddedDocuments(
              'RegionBehavior',
              activeBehaviors.map(b => ({ _id: b.id, disabled: true }))
            )
            .catch(() => {});
          toggled.push({ reg, ids: activeBehaviors.map(b => b.id) });
        }
      }

      return await fn();
    } finally {
      for (const { reg, ids } of toggled) {
        await reg
          .updateEmbeddedDocuments(
            'RegionBehavior',
            ids.map(id => ({ _id: id, disabled: false }))
          )
          .catch(() => {});
      }
    }
  }

  /**
   * Returns Lord Hintz + all active NPC tokens to their startingRoom ('Dining Room'),
   * syncing active cast membership and clearing any 'dead' overlay on Lord Hintz.
   * @param {Scene} [scene=canvas?.scene]
   * @param {string[]|null} [activeNpcIds=null]
   * @returns {Promise<number>}
   */
  static async returnNPCTokensToStartingRooms(scene = canvas?.scene, activeNpcIds = null) {
    if (!game.user?.isGM || !scene) return 0;

    await this.syncActiveCastTokens(scene, activeNpcIds, { notify: false });

    const hintzSpec = NPC_ROSTER.find(n => n.id === 'lord-hintz');
    const hintzActor = hintzSpec ? this.findActorForNPC(hintzSpec) : null;
    if (hintzActor) {
      try {
        await hintzActor.toggleStatusEffect?.('dead', { active: false, overlay: true });
      } catch (err) {
        console.warn(`${HINTZ_MANOR.TITLE} | Could not clear dead overlay on reset:`, err);
      }
    }

    const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
    const { ox, oy } = this.getSceneOriginOffset(scene);
    const gridSize = scene.grid?.size || 100;
    const allTokens = Array.from(scene.tokens || []);

    const getNpcId = (t) =>
      t.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
      t.actor?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
      game.actors?.get?.(t.actorId)?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
      NPC_ROSTER.find(n => n.name === t.name)?.id ||
      null;

    // Reserve cells occupied by non-NPC (Player) tokens only so returning NPCs redistribute cleanly
    const occupiedCells = new Set();
    const npcTokens = [];
    for (const t of allTokens) {
      if (t.hidden) continue;
      const nid = getNpcId(t);
      if (nid) npcTokens.push({ token: t, npcId: nid });
      else occupiedCells.add(`${t.x},${t.y},${t.elevation ?? 0}`);
    }

    const updates = [];
    for (const { token, npcId } of npcTokens) {
      const npc = NPC_ROSTER.find(n => n.id === npcId);
      const startRoom = npc?.startingRoom || 'Dining Room';
      const space = MANOR_SPACES.find(s => s.name === startRoom);
      const floorSpec = MANOR_FLOORS.find(f => f.key === (space?.floorKey || 'Hintz1f')) || MANOR_FLOORS[1];
      const levelDoc = Array.from(scene.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === floorSpec.key || l.name === floorSpec.name
      ) || Array.from(scene.levels || [])[0];

      const cell = this.#findSpawnCellInSpace(scene, startRoom, ox, oy, gridSize, occupiedCells);
      const patch = {
        _id: token.id,
        x: cell.x,
        y: cell.y,
        elevation: cell.elevation
      };
      if ('level' in tokenFields && levelDoc) {
        patch.level = levelDoc.id;
      }
      updates.push(patch);
    }

    if (updates.length > 0) {
      await this.withStairRegionsSuspended(scene, async () => {
        for (const { token } of npcTokens) token.stopMovement?.();
        await scene.updateEmbeddedDocuments('Token', updates, { teleport: true, animate: false });
      });
    }
    return updates.length;
  }

  /**
   * Selects an unoccupied grid-aligned cell whose center lies inside one of roomName's rectangles.
   * @param {Scene} scene
   * @param {string} roomName
   * @param {number} ox
   * @param {number} oy
   * @param {number} gridSize
   * @param {Set<string>} occupiedCells
   * @param {{x:number,y:number}|null} [anchorPoint=null]
   * @returns {{x: number, y: number, elevation: number}}
   */
  static #findSpawnCellInSpace(scene, roomName, ox, oy, gridSize, occupiedCells, anchorPoint = null) {
    const space = MANOR_SPACES.find(s => s.name === roomName);
    const elevation = space?.elevation ?? 0;
    let shapes;
    if (Array.isArray(space?.npcZones) && space.npcZones.length > 0) {
      shapes = space.npcZones.map(s => ({ x: s.x + ox, y: s.y + oy, width: s.width, height: s.height }));
    } else {
      const region = Array.from(scene?.regions || []).find(r => r.name === roomName);
      const regionShapes = region?.shapes
        ? Array.from(region.shapes).filter(s => typeof s.x === 'number' && typeof s.width === 'number')
        : [];
      shapes = regionShapes.length > 0
        ? regionShapes.map(s => ({ x: s.x, y: s.y, width: s.width, height: s.height }))
        : (space?.shapes || []).map(s => ({ x: s.x + ox, y: s.y + oy, width: s.width, height: s.height }));
    }

    if (shapes.length === 0) {
      const fx = Math.round((1500 + ox) / gridSize) * gridSize;
      const fy = Math.round((2500 + oy) / gridSize) * gridSize;
      occupiedCells.add(`${fx},${fy},${elevation}`);
      return { x: fx, y: fy, elevation };
    }

    const sortedShapes = [...shapes].sort((a, b) => {
      if (anchorPoint) {
        const ax = Math.max(a.x, Math.min(anchorPoint.x, a.x + a.width));
        const ay = Math.max(a.y, Math.min(anchorPoint.y, a.y + a.height));
        const bx = Math.max(b.x, Math.min(anchorPoint.x, b.x + b.width));
        const by = Math.max(b.y, Math.min(anchorPoint.y, b.y + b.height));
        return Math.hypot(anchorPoint.x - ax, anchorPoint.y - ay) - Math.hypot(anchorPoint.x - bx, anchorPoint.y - by);
      }
      return b.width * b.height - a.width * a.height;
    });

    for (const rect of sortedShapes) {
      const minCol = Math.floor(rect.x / gridSize);
      const maxCol = Math.floor((rect.x + rect.width - 1) / gridSize);
      const minRow = Math.floor(rect.y / gridSize);
      const maxRow = Math.floor((rect.y + rect.height - 1) / gridSize);
      const focusX = anchorPoint ? Math.max(rect.x + gridSize / 2, Math.min(anchorPoint.x, rect.x + rect.width - gridSize / 2)) : rect.x + rect.width / 2;
      const focusY = anchorPoint ? Math.max(rect.y + gridSize / 2, Math.min(anchorPoint.y, rect.y + rect.height - gridSize / 2)) : rect.y + rect.height / 2;

      const cells = [];
      for (let col = minCol; col <= maxCol; col++) {
        for (let row = minRow; row <= maxRow; row++) {
          const tx = col * gridSize;
          const ty = row * gridSize;
          const cx = tx + gridSize / 2;
          const cy = ty + gridSize / 2;
          if (cx >= rect.x && cx < rect.x + rect.width && cy >= rect.y && cy < rect.y + rect.height) {
            const inStair = this.isPointInStairZone(cx, cy, elevation, ox, oy) ? 1 : 0;
            cells.push({ x: tx, y: ty, inStair, d2: (cx - focusX) ** 2 + (cy - focusY) ** 2 });
          }
        }
      }
      cells.sort((a, b) => a.inStair - b.inStair || a.d2 - b.d2);

      for (const cell of cells) {
        const key = `${cell.x},${cell.y},${elevation}`;
        if (!occupiedCells.has(key)) {
          occupiedCells.add(key);
          return { x: cell.x, y: cell.y, elevation };
        }
      }
    }

    const r0 = sortedShapes[0];
    const tx = Math.floor(r0.x / gridSize) * gridSize;
    const ty = Math.floor(r0.y / gridSize) * gridSize;
    occupiedCells.add(`${tx},${ty},${elevation}`);
    return { x: tx, y: ty, elevation };
  }
}
