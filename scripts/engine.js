import { HINTZ_MANOR, MANOR_FLOORS, MANOR_SPACES, MOTIVE_TYPES, NPC_ROSTER, ROOM_GRAPH } from './data.js';
import { Importer } from './importer.js';

/**
 * Engine manages world state (spoiler-free publicState + hidden GM-only JournalEntry),
 * multi-level room/sightline resolution, solo visit tracking, emergent retroactive murder,
 * weapon hiding, scavenger hunt item availability, NPC movement planning, and accusations.
 */
export class Engine {
  static _queue = Promise.resolve();

  /**
   * Serializes async state mutations so concurrent token/turn updates never overwrite each other.
   * @param {Function} fn
   * @returns {Promise<any>}
   */
  static _enqueue(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  /**
   * Registers world settings for Hintz Manor.
   */
  static registerSettings() {
    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.CO_TRAVEL_PROBABILITY, {
      name: 'Co-Travel Probability',
      hint: 'Odds (0.0 to 1.0) that an NPC will follow a character who recently left their room.',
      scope: 'world',
      config: true,
      type: Number,
      default: HINTZ_MANOR.DEFAULTS.CO_TRAVEL_PROBABILITY,
      range: { min: 0.0, max: 1.0, step: 0.05 }
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.NOVELTY_WEIGHT, {
      name: 'Novelty Room Weighting',
      hint: 'Weight factor favoring rooms an NPC has not yet visited.',
      scope: 'world',
      config: true,
      type: Number,
      default: HINTZ_MANOR.DEFAULTS.NOVELTY_WEIGHT,
      range: { min: 0.0, max: 2.0, step: 0.1 }
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE, {
      name: 'Auto-Execute NPC Moves',
      hint: 'If enabled, active NPC tokens automatically move toward planned adjacent spaces on their combat turn.',
      scope: 'world',
      config: true,
      type: Boolean,
      default: HINTZ_MANOR.DEFAULTS.AUTO_EXECUTE_NPC_MOVE
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PUBLIC_STATE, {
      scope: 'world',
      config: false,
      type: Object,
      default: {
        status: HINTZ_MANOR.PUBLIC_STATUS.SETUP,
        rooms: this.getWeaponEligibleRoomNames(),
        activeSuspectNames: NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.name),
        availableWeaponNames: this.collectDistinctWeaponNames(this.buildDefaultRoomItems()),
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      }
    });
  }

  /**
   * Returns all weapon-eligible room names across all 4 manor floors.
   * @returns {string[]}
   */
  static getWeaponEligibleRoomNames() {
    return MANOR_SPACES.filter(s => s.weaponEligible).map(s => s.name);
  }

  /**
   * Builds the default room-to-weapon manifest: every weapon-eligible space gets
   * 'Candlestick' plus its space-specific defaultItems.
   * @returns {Object}
   */
  static buildDefaultRoomItems() {
    const manifest = {};
    for (const space of MANOR_SPACES) {
      if (!space.weaponEligible) continue;
      const itemNames = ['Candlestick', ...(space.defaultItems || [])];
      manifest[space.name] = itemNames.map(name => ({
        id: foundry?.utils?.randomID ? foundry.utils.randomID() : `${space.name}-${name}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        status: 'available',
        originRoom: space.name
      }));
    }
    return manifest;
  }

  /**
   * Collects sorted unique item names present across a roomItems manifest.
   * @param {Object} roomItems
   * @returns {string[]}
   */
  static collectDistinctWeaponNames(roomItems) {
    const names = new Set();
    for (const items of Object.values(roomItems || {})) {
      for (const item of items || []) {
        if (item.name && item.status !== 'hidden_murder_weapon') {
          names.add(item.name);
        }
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }

  /**
   * Reads spoiler-free public mystery state visible to all players.
   * @returns {Object}
   */
  static getPublicState() {
    const fallbackItems = this.buildDefaultRoomItems();
    return foundry.utils.deepClone(
      game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PUBLIC_STATE) || {
        status: HINTZ_MANOR.PUBLIC_STATUS.SETUP,
        rooms: this.getWeaponEligibleRoomNames(),
        activeSuspectNames: NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.name),
        availableWeaponNames: this.collectDistinctWeaponNames(fallbackItems),
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      }
    );
  }

  /**
   * Persists spoiler-free public mystery state (GM only).
   * @param {Object} nextState
   */
  static async savePublicState(nextState) {
    if (!game.user.isGM) return;
    await game.settings.set(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PUBLIC_STATE, nextState);
  }

  /**
   * Finds or creates the GM-only hidden JournalEntry storing secret motives, room weapons,
   * solo visits, turn logs, and emergent murder solution.
   * @param {boolean} [createIfMissing=true]
   * @returns {Promise<JournalEntry|null>}
   */
  static async getOrCreateGMCaseJournal(createIfMissing = true) {
    if (!game.user.isGM) return null;

    let journal = game.journal?.find(
      j => j.name === HINTZ_MANOR.GM_CASE_JOURNAL_NAME || j.getFlag(HINTZ_MANOR.ID, 'isCaseFile') === true
    );

    if (!journal && createIfMissing) {
      journal = await JournalEntry.create({
        name: HINTZ_MANOR.GM_CASE_JOURNAL_NAME,
        ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        flags: {
          [HINTZ_MANOR.ID]: {
            isCaseFile: true,
            [HINTZ_MANOR.FLAGS.CASE_DATA]: {
              phase: HINTZ_MANOR.PHASES.SETUP,
              activeNpcIds: NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id),
              motives: null,
              alliances: [],
              rivalries: [],
              roomItems: this.buildDefaultRoomItems(),
              soloVisits: [],
              turnLogs: [],
              solution: null
            }
          }
        }
      });
    }

    return journal || null;
  }

  /**
   * Reads GM-only secret case state from the hidden JournalEntry.
   * @returns {Promise<Object>}
   */
  static async getGMState() {
    if (!game.user.isGM) return {};
    const journal = await this.getOrCreateGMCaseJournal(true);
    const data = journal?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.CASE_DATA) || {};
    return foundry.utils.deepClone({
      phase: HINTZ_MANOR.PHASES.SETUP,
      activeNpcIds: NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id),
      motives: null,
      alliances: [],
      rivalries: [],
      roomItems: this.buildDefaultRoomItems(),
      soloVisits: [],
      turnLogs: [],
      solution: null,
      ...data
    });
  }

  /**
   * Saves GM-only secret case state into the hidden JournalEntry.
   * @param {Object} nextState
   */
  static async saveGMState(nextState) {
    if (!game.user.isGM) return;
    const journal = await this.getOrCreateGMCaseJournal(true);
    if (journal) {
      await journal.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.CASE_DATA, nextState);
    }
  }

  /**
   * Generates randomized motives, secrets, alliances, and rivalries for active NPCs.
   * No killer or weapon is pre-selected — murder emerges dynamically during play.
   * @param {string[]} activeNpcIds
   * @returns {{ motives: Object, alliances: Array, rivalries: Array }}
   */
  static rollMotivesAndRelationships(activeNpcIds = null) {
    const victim = NPC_ROSTER.find(n => n.id === 'lord-hintz') || NPC_ROSTER[0];
    const activeSet = activeNpcIds ? new Set(activeNpcIds) : null;
    const suspects = NPC_ROSTER.filter(c => c.id !== victim.id && (!activeSet || activeSet.has(c.id)));

    const motives = {};
    for (const char of NPC_ROSTER) {
      const template = MOTIVE_TYPES[Math.floor(Math.random() * MOTIVE_TYPES.length)];
      motives[char.id] = {
        motive: template.motive,
        secret: template.secret.replace('{victim}', victim.name)
      };
    }

    const alliances = [];
    const rivalries = [];
    for (let i = 0; i < suspects.length; i++) {
      for (let j = i + 1; j < suspects.length; j++) {
        const roll = Math.random();
        if (roll < 0.14) {
          alliances.push({ char1: suspects[i].name, char2: suspects[j].name });
        } else if (roll > 0.86) {
          rivalries.push({ char1: suspects[i].name, char2: suspects[j].name });
        }
      }
    }

    return { motives, alliances, rivalries };
  }

  /**
   * Updates which suspect NPCs are active in the current session.
   * @param {string[]} activeNpcIds
   */
  static async setActiveNpcIds(activeNpcIds) {
    if (!game.user.isGM) return;
    await this._enqueue(async () => {
      const cleanIds = Array.from(new Set(activeNpcIds)).filter(id => id !== 'lord-hintz');
      const gmState = await this.getGMState();
      gmState.activeNpcIds = cleanIds;
      await this.saveGMState(gmState);

      const publicState = this.getPublicState();
      publicState.activeSuspectNames = NPC_ROSTER.filter(n => cleanIds.includes(n.id)).map(n => n.name);
      await this.savePublicState(publicState);
    });
  }

  /**
   * Starts a fresh emergent mystery round with rolled motives & clean room-weapon manifest.
   * @param {Object} [options]
   * @param {string[]|null} [options.activeNpcIds=null]
   * @param {boolean} [options.preserveCustomItems=true]
   */
  static async startMystery({ activeNpcIds = null, preserveCustomItems = true } = {}) {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      const currentGM = await this.getGMState();
      const chosenActive = activeNpcIds
        ? Array.from(new Set(activeNpcIds)).filter(id => id !== 'lord-hintz')
        : (currentGM.activeNpcIds?.length ? currentGM.activeNpcIds : NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id));

      const { motives, alliances, rivalries } = this.rollMotivesAndRelationships(chosenActive);

      // Reset item statuses back to available (preserving custom item names if requested)
      let nextItems = preserveCustomItems && currentGM.roomItems ? foundry.utils.deepClone(currentGM.roomItems) : this.buildDefaultRoomItems();
      for (const [roomName, items] of Object.entries(nextItems)) {
        nextItems[roomName] = (items || [])
          .filter(it => it.status !== 'hidden_murder_weapon')
          .map(it => ({ ...it, status: 'available', originRoom: roomName }));
      }
      // Ensure every weapon-eligible room is represented
      const defaults = this.buildDefaultRoomItems();
      for (const [roomName, defItems] of Object.entries(defaults)) {
        if (!nextItems[roomName]) nextItems[roomName] = defItems;
      }

      await this.saveGMState({
        phase: HINTZ_MANOR.PHASES.PRE_MURDER,
        activeNpcIds: chosenActive,
        motives,
        alliances,
        rivalries,
        roomItems: nextItems,
        soloVisits: [],
        turnLogs: [],
        solution: null
      });

      await this.savePublicState({
        status: HINTZ_MANOR.PUBLIC_STATUS.IN_PROGRESS,
        rooms: this.getWeaponEligibleRoomNames(),
        activeSuspectNames: NPC_ROSTER.filter(n => chosenActive.includes(n.id)).map(n => n.name),
        availableWeaponNames: this.collectDistinctWeaponNames(nextItems),
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      });
    });

    // Evaluate initial placements in case tokens already stand alone in rooms
    await this.evaluateTurnEvents();
  }

  /**
   * Reshuffles motives & relationships while preserving solo visits and turn logs.
   */
  static async reshuffleMotives() {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const rolled = this.rollMotivesAndRelationships(gmState.activeNpcIds);
      gmState.motives = rolled.motives;
      gmState.alliances = rolled.alliances;
      gmState.rivalries = rolled.rivalries;
      await this.saveGMState(gmState);
    });
  }

  /**
   * Resets the mystery back to SETUP mode.
   */
  static async resetMystery() {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const freshItems = this.buildDefaultRoomItems();
      await this.saveGMState({
        phase: HINTZ_MANOR.PHASES.SETUP,
        activeNpcIds: gmState.activeNpcIds || NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id),
        motives: null,
        alliances: [],
        rivalries: [],
        roomItems: freshItems,
        soloVisits: [],
        turnLogs: [],
        solution: null
      });

      const activeSet = new Set(gmState.activeNpcIds || []);
      await this.savePublicState({
        status: HINTZ_MANOR.PUBLIC_STATUS.SETUP,
        rooms: this.getWeaponEligibleRoomNames(),
        activeSuspectNames: activeSet.size
          ? NPC_ROSTER.filter(n => activeSet.has(n.id)).map(n => n.name)
          : NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.name),
        availableWeaponNames: this.collectDistinctWeaponNames(freshItems),
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      });
    });
  }

  // --- SCAVENGER HUNT & EDITABLE ROOM WEAPONS ---

  static async #syncPublicWeapons(gmState) {
    const publicState = this.getPublicState();
    publicState.availableWeaponNames = this.collectDistinctWeaponNames(gmState.roomItems);
    await this.savePublicState(publicState);
  }

  static async toggleItemLooted(roomName, itemId) {
    if (!game.user.isGM) return;
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const item = (gmState.roomItems?.[roomName] || []).find(i => i.id === itemId);
      if (!item) return;

      if (item.status === 'taken_for_murder') {
        ui.notifications.warn(`${HINTZ_MANOR.TITLE}: "${item.name}" in ${roomName} was already taken by the killer for the murder!`);
        return;
      }
      if (item.status === 'hidden_murder_weapon') {
        ui.notifications.info(`${HINTZ_MANOR.TITLE}: Players discovered the hidden murder weapon (${item.name}) in ${roomName}!`);
        return;
      }

      item.status = item.status === 'looted_by_player' ? 'available' : 'looted_by_player';
      await this.saveGMState(gmState);
    });
  }

  static async addRoomItem(roomName, itemName) {
    if (!game.user.isGM || !roomName || !itemName?.trim()) return;
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      gmState.roomItems = gmState.roomItems || this.buildDefaultRoomItems();
      gmState.roomItems[roomName] = gmState.roomItems[roomName] || [];
      gmState.roomItems[roomName].push({
        id: foundry.utils.randomID(),
        name: itemName.trim(),
        status: 'available',
        originRoom: roomName
      });
      await this.saveGMState(gmState);
      await this.#syncPublicWeapons(gmState);
    });
  }

  static async renameRoomItem(roomName, itemId, newName) {
    if (!game.user.isGM || !roomName || !itemId || !newName?.trim()) return;
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const item = (gmState.roomItems?.[roomName] || []).find(i => i.id === itemId);
      if (!item) return;
      if (item.status === 'taken_for_murder' || item.status === 'hidden_murder_weapon') {
        ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Cannot rename an item already locked into the murder solution.`);
        return;
      }
      item.name = newName.trim();
      await this.saveGMState(gmState);
      await this.#syncPublicWeapons(gmState);
    });
  }

  static async removeRoomItem(roomName, itemId) {
    if (!game.user.isGM || !roomName || !itemId) return;
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const list = gmState.roomItems?.[roomName] || [];
      const item = list.find(i => i.id === itemId);
      if (!item) return;
      if (item.status === 'taken_for_murder' || item.status === 'hidden_murder_weapon') {
        ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Cannot delete an item locked into the murder solution.`);
        return;
      }
      gmState.roomItems[roomName] = list.filter(i => i.id !== itemId);
      await this.saveGMState(gmState);
      await this.#syncPublicWeapons(gmState);
    });
  }

  // --- ROOM, FLOOR & MULTI-LEVEL SIGHTLINE RESOLUTION ---

  /**
   * Determines which named Manor Space a token or coordinate occupies.
   * Ignores utility "... Floor Surface" regions and resolves weapon-eligible rooms before transit halls.
   * @param {TokenDocument|Token|{x:number,y:number,elevation?:number}} target
   * @returns {string}
   */
  static getRoomAt(target) {
    if (!canvas?.ready || !target) return 'Unknown';

    const doc = target.document || target;
    const gridSize = canvas.grid?.size || 100;
    const elevation = doc.elevation ?? 0;

    const point = target.center
      ? { x: target.center.x, y: target.center.y, elevation }
      : {
          x: (doc.x ?? 0) + (doc.width ? (doc.width * gridSize) / 2 : 0),
          y: (doc.y ?? 0) + (doc.height ? (doc.height * gridSize) / 2 : 0),
          elevation
        };

    const isSurfaceRegion = (name) => !name || name.toLowerCase().startsWith('unnamed') || name.endsWith('Floor Surface');
    const isEligible = (name) => Boolean(MANOR_SPACES.find(s => s.name === name)?.weaponEligible);

    // 1. Check V14 native TokenDocument.regions first (prioritizing weapon-eligible rooms)
    if (doc.regions?.size) {
      const names = [];
      for (const region of doc.regions) {
        const name = region.name?.trim();
        if (!isSurfaceRegion(name)) names.push(name);
      }
      const preferred = names.find(isEligible) || names[0];
      if (preferred) return preferred;
    }

    // 2. Test Scene Regions filtered to matching floor elevation
    if (canvas.regions?.placeables) {
      const hits = [];
      for (const region of canvas.regions.placeables) {
        const regionName = (region.document?.name || region.name || '').trim();
        if (isSurfaceRegion(regionName)) continue;

        const rDoc = region.document;
        if (rDoc?.elevation && typeof rDoc.elevation.bottom === 'number' && typeof rDoc.elevation.top === 'number') {
          if (elevation < rDoc.elevation.bottom || elevation >= rDoc.elevation.top) continue;
        }

        let inside = false;
        try {
          inside = region.testPoint(point);
        } catch {
          inside = region.testPoint({ x: point.x, y: point.y });
        }
        if (inside) hits.push(regionName);
      }
      if (hits.length > 0) {
        return hits.find(isEligible) || hits[0];
      }
    }

    // 3. Coordinate fallback using MANOR_SPACES + scene padding offset
    const { ox, oy } = Importer.getSceneOriginOffset(canvas.scene);
    const localX = point.x - ox;
    const localY = point.y - oy;
    const matchingFloor = MANOR_FLOORS.find(f => elevation >= f.bottom && elevation < f.top)?.key;

    const spaceHits = [];
    for (const space of MANOR_SPACES) {
      if (matchingFloor && space.floorKey !== matchingFloor) continue;
      for (const s of space.shapes) {
        if (localX >= s.x && localX < s.x + s.width && localY >= s.y && localY < s.y + s.height) {
          spaceHits.push(space.name);
          break;
        }
      }
    }
    if (spaceHits.length > 0) {
      return spaceHits.find(isEligible) || spaceHits[0];
    }

    return 'Corridor';
  }

  /**
   * Lists all active non-dead tokens currently occupying a specific named room.
   * @param {string} roomName
   * @param {string|null} [excludeTokenId=null]
   * @returns {Token[]}
   */
  static getTokensInRoom(roomName, excludeTokenId = null) {
    if (!canvas?.ready || !roomName) return [];
    return canvas.tokens.placeables.filter(t => {
      if (excludeTokenId && t.id === excludeTokenId) return false;
      if (t.document.hidden) return false;
      return this.getRoomAt(t) === roomName;
    });
  }

  /**
   * Checks whether a wall segment on the scene blocks sight along p1 -> p2 at a given elevation.
   */
  static #isBlockedByWallsAtElevation(p1, p2, targetElev) {
    if (!canvas?.walls?.placeables) return false;
    const intersects = foundry?.utils?.lineSegmentIntersects;
    if (!intersects) return false;

    for (const wall of canvas.walls.placeables) {
      const wDoc = wall.document;
      if (!wDoc || wDoc.sight === 0) continue; // windows & invisible parapets allow unconstrained sight
      if (wDoc.door && wDoc.ds === (CONST?.WALL_DOOR_STATES?.OPEN ?? 1)) continue;

      if (wDoc.elevation && typeof wDoc.elevation.bottom === 'number' && typeof wDoc.elevation.top === 'number') {
        if (targetElev < wDoc.elevation.bottom || targetElev >= wDoc.elevation.top) continue;
      }

      const [x1, y1, x2, y2] = wDoc.c;
      if (intersects(p1, p2, { x: x1, y: y1 }, { x: x2, y: y2 })) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes all visible tokens seen by sourceTokenOrDoc, handling same-floor walls, doors,
   * windows, 1F terrain foliage, Library 2F<->1F mezzanine, Landing<->Central Hall atrium,
   * and 2F/Roof looking down into the Garden (blocked SE of the trees by canopy walls).
   * @param {TokenDocument|Token} sourceTokenOrDoc
   * @returns {Token[]}
   */
  static getVisibleTokensFor(sourceTokenOrDoc) {
    if (!canvas?.ready || !sourceTokenOrDoc) return [];

    const sourceToken = sourceTokenOrDoc.object || canvas.tokens.get(sourceTokenOrDoc.id) || sourceTokenOrDoc;
    const sourceDoc = sourceToken.document || sourceTokenOrDoc;
    const gridSize = canvas.grid?.size || 100;
    const sourceCenter = sourceToken.center || {
      x: sourceDoc.x + ((sourceDoc.width || 1) * gridSize) / 2,
      y: sourceDoc.y + ((sourceDoc.height || 1) * gridSize) / 2
    };
    const sourceElev = sourceDoc.elevation ?? 0;
    const sourceRoom = this.getRoomAt(sourceToken);
    const visible = [];

    for (const other of canvas.tokens.placeables) {
      if (other.id === sourceDoc.id || other.document.hidden) continue;

      const targetCenter = other.center;
      const otherElev = other.document.elevation ?? 0;
      const otherRoom = this.getRoomAt(other);

      // Same floor sightline check
      if (Math.abs(otherElev - sourceElev) < 10) {
        const blocked = this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, sourceElev);
        if (!blocked) visible.push(other);
        continue;
      }

      // Cross-level sightline rules matching the Manor architectural openings:
      // 1. Library 2F <-> Library 1F (spiral staircase mezzanine opening)
      if ((sourceRoom === 'Library 2F' && otherRoom === 'Library 1F') || (sourceRoom === 'Library 1F' && otherRoom === 'Library 2F')) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, Math.max(sourceElev, otherElev))) {
          visible.push(other);
        }
        continue;
      }

      // 2. Landing (2F) <-> Central Hall 1F (open central atrium)
      if ((sourceRoom === 'Landing' && otherRoom === 'Central Hall 1F') || (sourceRoom === 'Central Hall 1F' && otherRoom === 'Landing')) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, 10)) {
          visible.push(other);
        }
        continue;
      }

      // 3. Upper floors (2F at elev 10, Roof at elev 20) looking down into 1F Garden (elev 0)
      if (sourceElev >= 10 && otherRoom === 'Garden') {
        // Blocked by upper-floor solid interior/exterior walls AND elevated canopy segments
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, sourceElev)) {
          visible.push(other);
        }
        continue;
      }

      // 4. 1F Garden looking up onto Roof (elev 20)
      if (sourceRoom === 'Garden' && otherElev >= 20) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, otherElev)) {
          visible.push(other);
        }
      }
    }

    return visible;
  }

  /**
   * Resolves a placeable Token matching an NPC roster ID or name.
   * @param {string|null} npcId
   * @param {string|null} [npcName=null]
   * @returns {Token|undefined}
   */
  static findTokenForNPC(npcId, npcName = null) {
    if (!canvas?.tokens?.placeables) return undefined;
    return canvas.tokens.placeables.find(
      t =>
        (npcId && t.actor?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) === npcId) ||
        (npcName && t.name === npcName) ||
        (npcId && t.id === npcId)
    );
  }

  /**
   * Resolves an NPC roster ID for any TokenDocument or Token.
   * @param {TokenDocument|Token} tokenOrDoc
   * @returns {string|null}
   */
  static getNpcIdForToken(tokenOrDoc) {
    const doc = tokenOrDoc?.document || tokenOrDoc;
    if (!doc) return null;
    return (
      doc.actor?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
      NPC_ROSTER.find(n => n.name === doc.name)?.id ||
      null
    );
  }

  /**
   * Builds bidirectional room adjacency map across all spaces.
   * @param {string[]} [rooms]
   * @returns {Map<string, Set<string>>}
   */
  static buildAdjacencyMap(rooms = MANOR_SPACES.map(s => s.name)) {
    const map = new Map();
    const hub = rooms.includes('Central Hall 1F') ? 'Central Hall 1F' : rooms[0];

    for (const r of rooms) map.set(r, new Set());
    for (const [room, neighbors] of Object.entries(ROOM_GRAPH)) {
      if (!map.has(room)) map.set(room, new Set());
      for (const n of neighbors) {
        if (!map.has(n)) map.set(n, new Set());
        map.get(room).add(n);
        map.get(n).add(room);
      }
    }

    for (const r of rooms) {
      if (map.get(r).size === 0 && hub && r !== hub) {
        map.get(r).add(hub);
        map.get(hub).add(r);
      }
    }

    return map;
  }

  /**
   * Returns the immediate next room on the shortest path between startRoom and goalRoom.
   */
  static bfsNextStep(startRoom, goalRoom, rooms = MANOR_SPACES.map(s => s.name)) {
    if (!startRoom || !goalRoom || startRoom === goalRoom) return null;
    const adj = this.buildAdjacencyMap(rooms);
    if (!adj.has(startRoom)) return adj.has(goalRoom) ? goalRoom : null;

    const queue = [[startRoom]];
    const visited = new Set([startRoom]);
    while (queue.length > 0) {
      const path = queue.shift();
      const tail = path[path.length - 1];
      if (tail === goalRoom) return path[1] || goalRoom;
      for (const neighbor of adj.get(tail) || []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push([...path, neighbor]);
        }
      }
    }
    return null;
  }

  // --- TURN SNAPSHOTS, EMERGENT MURDER & WEAPON HIDING ---

  /**
   * Records a turn or movement snapshot and updates redacted player witness logs.
   * @param {Combatant|TokenDocument} entity
   * @returns {Promise<Object|null>}
   */
  static async recordTurnSnapshot(entity) {
    if (!game.user.isGM || !canvas?.ready) return null;

    return this._enqueue(async () => {
      const tokenDoc = entity?.token || entity;
      if (!tokenDoc) return null;

      const currentRoom = this.getRoomAt(tokenDoc);
      const round = game.combat?.round || 1;
      const turn = game.combat?.turn || 0;
      const visibleTokens = this.getVisibleTokensFor(tokenDoc);
      const coOccupants = this.getTokensInRoom(currentRoom, tokenDoc.id);
      const isNPC = !tokenDoc.actor?.hasPlayerOwner;

      const logEntry = {
        id: foundry.utils.randomID(),
        timestamp: Date.now(),
        round,
        turn,
        tokenId: tokenDoc.id,
        actorName: tokenDoc.name || 'Unknown',
        room: currentRoom,
        visibleTokenNames: visibleTokens.map(t => t.name),
        coOccupantNames: coOccupants.map(t => t.name),
        isNPC
      };

      const gmState = await this.getGMState();
      const logs = gmState.turnLogs || [];
      logs.push(logEntry);
      if (logs.length > 200) logs.splice(0, logs.length - 200);
      gmState.turnLogs = logs;
      await this.saveGMState(gmState);

      const witnessedByPlayer =
        !isNPC ||
        visibleTokens.some(t => t.actor?.hasPlayerOwner) ||
        coOccupants.some(t => t.actor?.hasPlayerOwner);

      if (witnessedByPlayer) {
        const publicState = this.getPublicState();
        const witnessLogs = publicState.playerWitnessLogs || [];
        witnessLogs.push({
          round,
          actorName: logEntry.actorName,
          room: currentRoom,
          witnesses: logEntry.visibleTokenNames.join(', ') || 'None in sight'
        });
        if (witnessLogs.length > 100) witnessLogs.splice(0, witnessLogs.length - 100);
        publicState.playerWitnessLogs = witnessLogs;
        await this.savePublicState(publicState);
      }

      return logEntry;
    });
  }

  /**
   * Core emergent Clue evaluator:
   * 1. Records solo unseen visits in weapon-eligible rooms for all active NPCs.
   * 2. In PRE_MURDER, checks if exactly 1 active NPC is alone & unseen with Hintz AND no third party
   *    occupies any immediately adjoining space ("peeking out doorway") AND the NPC previously visited
   *    an un-looted weapon room alone. If so, commits the murder retroactively selecting a candidate weapon!
   * 3. In WEAPON_HIDING, checks when the killer is alone & unseen in another weapon-eligible room to hide the weapon.
   * 4. Checks if any third party discovers Hintz's body.
   */
  static async evaluateTurnEvents() {
    if (!game.user.isGM || !canvas?.ready) return null;

    return this._enqueue(async () => {
      const gmState = await this.getGMState();
      const phase = gmState.phase;
      if (phase === HINTZ_MANOR.PHASES.SETUP || phase === HINTZ_MANOR.PHASES.SOLVED) return null;

      const round = game.combat?.round || 1;
      const activeSet = new Set(gmState.activeNpcIds || []);
      const spaceLookup = new Map(MANOR_SPACES.map(s => [s.name, s]));
      const adjMap = this.buildAdjacencyMap();

      // 1. Track solo unseen visits in weapon-eligible rooms for active non-Hintz NPCs
      gmState.soloVisits = gmState.soloVisits || [];
      for (const token of canvas.tokens.placeables) {
        if (token.document.hidden || token.actor?.hasPlayerOwner) continue;
        const npcId = this.getNpcIdForToken(token);
        if (!npcId || npcId === 'lord-hintz') continue;
        if (activeSet.size > 0 && !activeSet.has(npcId)) continue;

        const room = this.getRoomAt(token);
        if (!spaceLookup.get(room)?.weaponEligible) continue;

        const coOccupants = this.getTokensInRoom(room, token.id);
        if (coOccupants.length > 0) continue;

        const seen = this.getVisibleTokensFor(token);
        if (seen.length > 0) continue;

        const alreadyLogged = gmState.soloVisits.some(
          v => v.npcId === npcId && v.room === room && v.round === round
        );
        if (!alreadyLogged) {
          gmState.soloVisits.push({
            npcId,
            npcName: token.name,
            room,
            round,
            timestamp: Date.now()
          });
        }
      }

      // 2. PRE_MURDER: Evaluate emergent murder opportunity
      if (phase === HINTZ_MANOR.PHASES.PRE_MURDER) {
        const hintzToken = this.findTokenForNPC('lord-hintz', 'Lord Reginald Hintz');
        if (hintzToken && !hintzToken.document.hidden) {
          const hintzRoom = this.getRoomAt(hintzToken);
          if (hintzRoom !== 'Corridor' && hintzRoom !== 'Unknown') {
            const roomOccupants = this.getTokensInRoom(hintzRoom, hintzToken.id).filter(
              t => !t.actor?.hasPlayerOwner
            );
            const allInRoom = this.getTokensInRoom(hintzRoom, hintzToken.id);

            // Must be exactly 1 non-player active NPC alone in the room with Hintz (no other PCs or NPCs)
            if (allInRoom.length === 1 && roomOccupants.length === 1) {
              const candidateToken = roomOccupants[0];
              const candidateId = this.getNpcIdForToken(candidateToken);
              const isEligibleNpc = candidateId && candidateId !== 'lord-hintz' && (activeSet.size === 0 || activeSet.has(candidateId));

              if (isEligibleNpc) {
                // Sightline check: 0 third-party witnesses see candidate or Hintz
                const sightWitnesses = new Set([
                  ...this.getVisibleTokensFor(candidateToken).map(t => t.id),
                  ...this.getVisibleTokensFor(hintzToken).map(t => t.id)
                ]);
                sightWitnesses.delete(candidateToken.id);
                sightWitnesses.delete(hintzToken.id);

                // Adjoining doorway ("peek out doorway") check: no third-party living token in immediately adjoining spaces
                const adjoiningSpaces = adjMap.get(hintzRoom) || new Set();
                const nearbyTokens = canvas.tokens.placeables.filter(t => {
                  if (t.id === candidateToken.id || t.id === hintzToken.id || t.document.hidden) return false;
                  return adjoiningSpaces.has(this.getRoomAt(t));
                });

                if (sightWitnesses.size === 0 && nearbyTokens.length === 0) {
                  // Retroactive weapon lookup: rooms this NPC visited solo BEFORE this opportunity
                  const priorRooms = new Set(
                    gmState.soloVisits
                      .filter(v => v.npcId === candidateId && (v.round < round || v.room !== hintzRoom))
                      .map(v => v.room)
                  );

                  const candidateWeapons = [];
                  for (const rName of priorRooms) {
                    for (const item of gmState.roomItems?.[rName] || []) {
                      if (item.status === 'available') {
                        candidateWeapons.push({ room: rName, item });
                      }
                    }
                  }

                  if (candidateWeapons.length > 0) {
                    // Pick random weapon & origin room from candidate pool and execute the murder!
                    const chosen = candidateWeapons[Math.floor(Math.random() * candidateWeapons.length)];
                    chosen.item.status = 'taken_for_murder';

                    const motiveInfo = gmState.motives?.[candidateId] || { motive: 'Hidden Grudge', secret: '' };
                    const solution = {
                      killerId: candidateId,
                      killerName: candidateToken.name,
                      victimId: 'lord-hintz',
                      victimName: hintzToken.name,
                      weapon: chosen.item.name,
                      originRoom: chosen.room,
                      murderRoom: hintzRoom,
                      murderRound: round,
                      hiddenRoom: null,
                      hiddenRound: null,
                      bodyDiscovered: false,
                      motive: motiveInfo.motive
                    };

                    gmState.phase = HINTZ_MANOR.PHASES.WEAPON_HIDING;
                    gmState.solution = solution;
                    await this.saveGMState(gmState);

                    try {
                      await hintzToken.actor?.toggleStatusEffect('dead', { active: true, overlay: true });
                    } catch (err) {
                      console.warn(`${HINTZ_MANOR.TITLE} | Could not toggle dead overlay:`, err);
                    }

                    const gmIds = game.users.filter(u => u.isGM).map(u => u.id);
                    await ChatMessage.create({
                      whisper: gmIds,
                      speaker: { alias: `${HINTZ_MANOR.TITLE} (GM Secret)` },
                      content: `<div class="hm-chat-alert"><strong><i class="fa-solid fa-mask"></i> [GM SECRET] Emergent Murder Committed!</strong><br/><strong>Killer:</strong> ${solution.killerName} (<em>${solution.motive}</em>)<br/><strong>Weapon:</strong> ${solution.weapon} (retroactively taken from <strong>${solution.originRoom}</strong>)<br/><strong>Crime Scene:</strong> ${solution.murderRoom} (Round ${round})<br/><em>Next turn, ${solution.killerName} will move to hide the ${solution.weapon} in the next room where they are alone.</em></div>`
                    });

                    return solution;
                  }
                }
              }
            }
          }
        }
      }

      // 3. WEAPON_HIDING: Killer hides the murder weapon in the next weapon-eligible room where they are alone
      if (gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING && gmState.solution && !gmState.solution.hiddenRoom) {
        const sol = gmState.solution;
        if (round > sol.murderRound || this.getRoomAt(this.findTokenForNPC(sol.killerId, sol.killerName)) !== sol.murderRoom) {
          const killerToken = this.findTokenForNPC(sol.killerId, sol.killerName);
          if (killerToken && !killerToken.document.hidden) {
            const room = this.getRoomAt(killerToken);
            if (room !== sol.murderRoom && spaceLookup.get(room)?.weaponEligible) {
              const coOcc = this.getTokensInRoom(room, killerToken.id);
              const seen = this.getVisibleTokensFor(killerToken);
              if (coOcc.length === 0 && seen.length === 0) {
                sol.hiddenRoom = room;
                sol.hiddenRound = round;
                gmState.roomItems[room] = gmState.roomItems[room] || [];
                gmState.roomItems[room].push({
                  id: foundry.utils.randomID(),
                  name: sol.weapon,
                  status: 'hidden_murder_weapon',
                  originRoom: sol.originRoom
                });

                const gmIds = game.users.filter(u => u.isGM).map(u => u.id);
                await ChatMessage.create({
                  whisper: gmIds,
                  speaker: { alias: `${HINTZ_MANOR.TITLE} (GM Secret)` },
                  content: `<div class="hm-chat-alibi"><strong><i class="fa-solid fa-box-archive"></i> [GM SECRET] Murder Weapon Hidden!</strong><br/><strong>${sol.killerName}</strong> hid the <strong>${sol.weapon}</strong> (from <em>${sol.originRoom}</em>) inside <strong>${room}</strong> on Round ${round}.</div>`
                });
              }
            }
          }
        }
      }

      // 4. Body discovery check if murder occurred and body isn't announced yet
      if (gmState.solution && !gmState.solution.bodyDiscovered) {
        const sol = gmState.solution;
        const hintzToken = this.findTokenForNPC('lord-hintz', 'Lord Reginald Hintz');
        if (hintzToken) {
          const witnesses = this.getVisibleTokensFor(hintzToken).filter(t => {
            const tid = this.getNpcIdForToken(t);
            if (tid === sol.killerId && round <= sol.murderRound) return false;
            return true;
          });
          const coOcc = this.getTokensInRoom(sol.murderRoom, hintzToken.id).filter(t => {
            const tid = this.getNpcIdForToken(t);
            return tid !== sol.killerId || round > sol.murderRound;
          });

          if (witnesses.length > 0 || coOcc.length > 0) {
            await this.#announceBodyDiscoveredInternal(gmState);
            return gmState.solution;
          }
        }
      }

      await this.saveGMState(gmState);
      return null;
    });
  }

  /**
   * Manually or automatically reveals the body discovery to all players in Chat and publicState.
   */
  static async announceBodyDiscovered() {
    if (!game.user.isGM) return;
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      if (!gmState.solution || gmState.solution.bodyDiscovered) return;
      await this.#announceBodyDiscoveredInternal(gmState);
    });
  }

  static async #announceBodyDiscoveredInternal(gmState) {
    const sol = gmState.solution;
    sol.bodyDiscovered = true;
    gmState.phase = HINTZ_MANOR.PHASES.BODY_DISCOVERED;
    await this.saveGMState(gmState);

    const publicState = this.getPublicState();
    publicState.status = HINTZ_MANOR.PUBLIC_STATUS.CRIME_COMMITTED;
    publicState.crimeSceneRoom = sol.murderRoom;
    publicState.crimeRound = sol.murderRound;
    await this.savePublicState(publicState);

    await ChatMessage.create({
      speaker: { alias: HINTZ_MANOR.TITLE },
      content: `<div class="hm-chat-alert"><h3><i class="fa-solid fa-skull"></i> Body Discovered in the ${sol.murderRoom}!</h3><p><strong>${sol.victimName}</strong> has been found slain in the <strong>${sol.murderRoom}</strong> (occurred Round ${sol.murderRound})!</p><p>Trace NPC movements, search rooms for missing or hidden items, and submit your formal accusation via your <em>Detective Notebook</em>.</p></div>`
    });
  }

  // --- CASCADING NPC MOVEMENT PLANNING ---

  /**
   * Plans and optionally executes the next room movement for an active NPC token.
   * During WEAPON_HIDING, vectors the killer toward the nearest empty weapon-eligible room.
   * @param {TokenDocument} tokenDoc
   * @param {Object} gmState
   * @returns {Promise<{suggestedRoom: string, pathReason: string, moved: boolean}>}
   */
  static async planNPCMovement(tokenDoc, gmState) {
    const npcId = this.getNpcIdForToken(tokenDoc);

    // Dead victim never moves
    if (npcId === 'lord-hintz' && gmState.solution) {
      return { suggestedRoom: this.getRoomAt(tokenDoc), pathReason: 'Victim slain', moved: false };
    }

    const allRooms = MANOR_SPACES.map(s => s.name);
    const currentRoom = this.getRoomAt(tokenDoc);
    const adj = this.buildAdjacencyMap(allRooms);
    const neighbors = Array.from(adj.get(currentRoom) || []);
    const reachable = neighbors.length > 0 ? neighbors : allRooms.filter(r => r !== currentRoom);

    const coTravelProb = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.CO_TRAVEL_PROBABILITY) ?? 0.5;
    const noveltyWeight = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.NOVELTY_WEIGHT) ?? 0.7;
    const autoMove = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE) ?? false;

    const turnLogs = gmState.turnLogs || [];
    const currentRound = game.combat?.round || 1;
    let suggestedRoom = currentRoom;
    let pathReason = 'Lingered in space';

    // Priority 1: Killer seeking an empty room to hide the murder weapon!
    const sol = gmState.solution;
    if (gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING && sol && !sol.hiddenRoom && npcId === sol.killerId) {
      const emptyTargets = MANOR_SPACES.filter(
        s => s.weaponEligible && s.name !== sol.murderRoom && this.getTokensInRoom(s.name).length === 0
      );
      if (emptyTargets.length > 0) {
        // Pick an empty adjacent room first if available, else nearest BFS step
        const adjEmpty = emptyTargets.find(s => reachable.includes(s.name));
        if (adjEmpty) {
          suggestedRoom = adjEmpty.name;
          pathReason = `Seeking isolated room (${suggestedRoom}) to hide ${sol.weapon}`;
        } else {
          const step = this.bfsNextStep(currentRoom, emptyTargets[0].name, allRooms);
          if (step) {
            suggestedRoom = step;
            pathReason = `Heading toward ${emptyTargets[0].name} to hide ${sol.weapon}`;
          }
        }
      }
    }

    // Priority 2: Co-Travel — follow someone who shared currentRoom recently and stepped to an adjacent space
    if (suggestedRoom === currentRoom) {
      const recentPartners = new Map();
      for (let i = turnLogs.length - 1; i >= 0; i--) {
        const log = turnLogs[i];
        if (log.round < currentRound - 1) break;
        if (log.tokenId === tokenDoc.id) continue;
        if (!recentPartners.has(log.tokenId)) {
          recentPartners.set(log.tokenId, { latestRoom: log.room, name: log.actorName, sharedPrev: false });
        }
        if (log.room === currentRoom) recentPartners.get(log.tokenId).sharedPrev = true;
      }

      const coCandidates = Array.from(recentPartners.values()).filter(
        p => p.sharedPrev && p.latestRoom !== currentRoom && reachable.includes(p.latestRoom)
      );

      if (coCandidates.length > 0 && Math.random() < coTravelProb) {
        const partner = coCandidates[Math.floor(Math.random() * coCandidates.length)];
        suggestedRoom = partner.latestRoom;
        pathReason = `Co-traveling with ${partner.name}`;
      }
    }

    // Priority 3: Novelty-weighted exploration
    if (suggestedRoom === currentRoom && reachable.length > 0) {
      const visited = new Set(
        turnLogs.filter(l => l.tokenId === tokenDoc.id || l.actorName === tokenDoc.name).map(l => l.room)
      );
      const candidates = [...reachable, currentRoom];
      const weighted = candidates.map(room => {
        let w = 1.0;
        if (!visited.has(room)) w += noveltyWeight * 2.0;
        else if (room === currentRoom) w = 0.25;
        return { room, weight: w };
      });
      const total = weighted.reduce((s, x) => s + x.weight, 0);
      let roll = Math.random() * total;
      for (const item of weighted) {
        roll -= item.weight;
        if (roll <= 0) {
          suggestedRoom = item.room;
          break;
        }
      }
      pathReason = visited.has(suggestedRoom) ? `Moved to ${suggestedRoom}` : `Exploring unvisited ${suggestedRoom}`;
    }

    let moved = false;
    if (autoMove && suggestedRoom && suggestedRoom !== currentRoom) {
      moved = await this.moveTokenToRoom(tokenDoc, suggestedRoom);
    }

    return { suggestedRoom, pathReason, moved };
  }

  /**
   * Moves a token into a grid-snapped point inside target roomName, updating elevation & level for multi-floor travel.
   * @param {TokenDocument} tokenDoc
   * @param {string} roomName
   * @returns {Promise<boolean>}
   */
  static async moveTokenToRoom(tokenDoc, roomName) {
    const space = MANOR_SPACES.find(s => s.name === roomName);
    const { ox, oy } = Importer.getSceneOriginOffset(canvas.scene);
    const region = canvas.scene?.regions?.find(r => r.name === roomName);
    const shape = region?.shapes?.find?.(s => s.type === 'rectangle') || region?.shapes?.[0];

    const bounds = shape && typeof shape.x === 'number'
      ? { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
      : space?.shapes?.[0]
        ? { x: space.shapes[0].x + ox, y: space.shapes[0].y + oy, width: space.shapes[0].width, height: space.shapes[0].height }
        : null;

    if (!bounds) return false;

    const gridSize = canvas.grid?.size || 100;
    const targetX = Math.round((bounds.x + bounds.width / 2 - gridSize / 2) / gridSize) * gridSize;
    const targetY = Math.round((bounds.y + bounds.height / 2 - gridSize / 2) / gridSize) * gridSize;

    const updateData = { x: targetX, y: targetY };
    if (space) {
      updateData.elevation = space.elevation;
      const floorSpec = MANOR_FLOORS.find(f => f.key === space.floorKey);
      const levelDoc = Array.from(canvas.scene?.levels || []).find(
        l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === space.floorKey || l.name === floorSpec?.name
      );
      const tokenFields = foundry.documents?.BaseToken?.schema?.fields || {};
      if ('level' in tokenFields && levelDoc) {
        updateData.level = levelDoc.id;
      }
    }

    await tokenDoc.update(updateData);
    return true;
  }

  // --- FORMAL ACCUSATIONS & NOTEBOOK ---

  /**
   * Posts a player's 4-part formal accusation (Suspect, Weapon, Origin Room, Murder Room) to Chat.
   */
  static async submitAccusation({ suspect, weapon, originRoom, murderRoom }) {
    const publicState = this.getPublicState();
    if (publicState.status !== HINTZ_MANOR.PUBLIC_STATUS.CRIME_COMMITTED) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Accusations can only be submitted after the murder has been discovered!`);
      return;
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker(),
      content: `<div class="hm-chat-accusation"><strong>Formal Accusation by ${game.user.name}:</strong><br/><em>${suspect}</em> killed Lord Hintz in the <em>${murderRoom}</em> using the <em>${weapon}</em> taken from the <em>${originRoom}</em>!</div>`,
      flags: {
        [HINTZ_MANOR.ID]: {
          [HINTZ_MANOR.FLAGS.ACCUSATION]: {
            suspect,
            weapon,
            originRoom,
            murderRoom,
            userName: game.user.name
          }
        }
      }
    });
  }

  /**
   * Active GM evaluates accusation messages against the locked emergent solution.
   */
  static async handleAccusationMessage(message) {
    if (!game.users?.activeGM?.isSelf) return;
    const claim = message.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.ACCUSATION);
    if (!claim) return;

    await this._enqueue(async () => {
      const publicState = this.getPublicState();
      if (publicState.status !== HINTZ_MANOR.PUBLIC_STATUS.CRIME_COMMITTED) return;

      const gmState = await this.getGMState();
      const sol = gmState.solution;
      if (!sol) return;

      const isCorrect =
        claim.suspect === sol.killerName &&
        claim.weapon === sol.weapon &&
        claim.originRoom === sol.originRoom &&
        claim.murderRoom === sol.murderRoom;

      if (isCorrect) {
        const hiddenNote = sol.hiddenRoom ? ` (later hidden in ${sol.hiddenRoom})` : '';
        const summary = `${sol.killerName} murdered ${sol.victimName} in the ${sol.murderRoom} with the ${sol.weapon} from the ${sol.originRoom}${hiddenNote}.`;
        gmState.phase = HINTZ_MANOR.PHASES.SOLVED;
        await this.saveGMState(gmState);

        publicState.status = HINTZ_MANOR.PUBLIC_STATUS.SOLVED;
        publicState.solvedBy = claim.userName;
        publicState.solutionSummary = summary;
        await this.savePublicState(publicState);

        await ChatMessage.create({
          speaker: { alias: HINTZ_MANOR.TITLE },
          content: `<div class="hm-chat-verdict success"><h3><i class="fa-solid fa-gavel"></i> Mystery Solved!</h3><p><strong>${claim.userName}</strong> cracked the case!</p><p>${summary}</p></div>`
        });
      } else {
        await ChatMessage.create({
          speaker: { alias: HINTZ_MANOR.TITLE },
          content: `<div class="hm-chat-verdict failure"><strong>Accusation Refuted:</strong> ${claim.userName}'s accusation (${claim.suspect} / ${claim.weapon} from ${claim.originRoom} / in ${claim.murderRoom}) does not match all facts of the case.</div>`
        });
      }
    });
  }

  static getPlayerNotebook() {
    const saved = game.user?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NOTEBOOK);
    return foundry.utils.deepClone(
      saved || { eliminatedSuspects: [], eliminatedWeapons: [], eliminatedRooms: [], notes: '' }
    );
  }

  static async savePlayerNotebook(data) {
    await game.user?.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NOTEBOOK, data);
  }
}
