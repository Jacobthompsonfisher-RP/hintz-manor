import { DEFAULT_ROOMS, HINTZ_MANOR, MOTIVE_TYPES, NPC_ROSTER, ROOM_GRAPH, WEAPONS } from './data.js';

/**
 * Engine manages world state (public vs GM-only secret JournalEntry), room resolution,
 * sightline raycasting, cascading NPC movement planning, crime triggers, and accusations.
 */
export class Engine {
  static _queue = Promise.resolve();

  /**
   * Serializes async state mutations so concurrent token/turn hooks never overwrite each other.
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
      hint: 'If enabled, NPC tokens automatically move to their planned adjacent room on their combat turn.',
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
        status: HINTZ_MANOR.STATUS.SETUP,
        rooms: [],
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      }
    });
  }

  /**
   * Reads spoiler-free public mystery state visible to all players.
   * @returns {Object}
   */
  static getPublicState() {
    return foundry.utils.deepClone(
      game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PUBLIC_STATE) || {
        status: HINTZ_MANOR.STATUS.SETUP,
        rooms: [],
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
   * Finds or creates the GM-only hidden JournalEntry storing secret killer, motives, and full turn logs.
   * Non-GM clients have NONE ownership and cannot read this document.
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
              killerId: null,
              killerName: null,
              victimId: null,
              victimName: null,
              requiredWeapon: null,
              roomWeaponLocations: {},
              motives: null,
              alliances: [],
              rivalries: [],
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
      killerId: null,
      killerName: null,
      victimId: null,
      victimName: null,
      requiredWeapon: null,
      roomWeaponLocations: {},
      motives: null,
      alliances: [],
      rivalries: [],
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
   * Generates a randomized or customized mystery scenario (killer, victim, weapon, motives, relationships).
   * @param {Object} [overrides]
   * @returns {Object}
   */
  static generateScenario(overrides = {}) {
    const victim = NPC_ROSTER.find(c => c.id === overrides.victimId) || NPC_ROSTER[0];
    const suspects = NPC_ROSTER.filter(c => c.id !== victim.id);

    const killer =
      suspects.find(c => c.id === overrides.killerId) ||
      suspects[Math.floor(Math.random() * suspects.length)];

    const requiredWeapon =
      overrides.requiredWeapon && WEAPONS.includes(overrides.requiredWeapon)
        ? overrides.requiredWeapon
        : WEAPONS[Math.floor(Math.random() * WEAPONS.length)];

    const rooms = this.getAllRooms();
    const weaponRoom =
      overrides.weaponRoom && rooms.includes(overrides.weaponRoom)
        ? overrides.weaponRoom
        : rooms[Math.floor(Math.random() * rooms.length)];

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

    return {
      killerId: killer.id,
      killerName: killer.name,
      victimId: victim.id,
      victimName: victim.name,
      requiredWeapon,
      roomWeaponLocations: { [requiredWeapon]: weaponRoom },
      motives,
      alliances,
      rivalries
    };
  }

  /**
   * Starts or resets a mystery round with either randomized or manually selected culprit/victim/weapon.
   * @param {Object} [overrides]
   */
  static async startMystery(overrides = {}) {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      const currentGM = await this.getGMState();
      const scenario = this.generateScenario(overrides);
      const rooms = this.getAllRooms();

      // Clear any previous acquired tool flags & dead overlays on placed tokens
      if (canvas?.tokens?.placeables) {
        for (const token of canvas.tokens.placeables) {
          if (token.document.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS)) {
            await token.document.unsetFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS);
          }
        }
      }

      await this.saveGMState({
        ...currentGM,
        ...scenario,
        turnLogs: [],
        solution: null
      });

      await this.savePublicState({
        status: HINTZ_MANOR.STATUS.IN_PROGRESS,
        rooms,
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      });
    });
  }

  /**
   * Reshuffles motives and relationships without wiping an active investigation's turn logs,
   * or generates fresh culprit/weapon if still in SETUP.
   */
  static async reshuffleMotives() {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      const publicState = this.getPublicState();
      const isSetup = publicState.status === HINTZ_MANOR.STATUS.SETUP;

      const scenario = this.generateScenario(
        isSetup
          ? {}
          : {
              killerId: gmState.killerId,
              victimId: gmState.victimId,
              requiredWeapon: gmState.requiredWeapon,
              weaponRoom: gmState.roomWeaponLocations?.[gmState.requiredWeapon]
            }
      );

      await this.saveGMState({
        ...gmState,
        ...scenario
      });
    });
  }

  /**
   * Resets mystery back to SETUP mode.
   */
  static async resetMystery() {
    if (!game.user.isGM) return;

    await this._enqueue(async () => {
      if (canvas?.tokens?.placeables) {
        for (const token of canvas.tokens.placeables) {
          if (token.document.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS)) {
            await token.document.unsetFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS);
          }
        }
      }

      await this.saveGMState({
        killerId: null,
        killerName: null,
        victimId: null,
        victimName: null,
        requiredWeapon: null,
        roomWeaponLocations: {},
        motives: null,
        alliances: [],
        rivalries: [],
        turnLogs: [],
        solution: null
      });

      await this.savePublicState({
        status: HINTZ_MANOR.STATUS.SETUP,
        rooms: this.getAllRooms(),
        crimeSceneRoom: null,
        crimeRound: null,
        solvedBy: null,
        solutionSummary: null,
        playerWitnessLogs: []
      });
    });
  }

  /**
   * Identifies which named room a token or coordinate occupies.
   * Uses V14 native tokenDoc.regions first, then Region.testPoint() with true token center, then Drawings.
   * @param {TokenDocument|Token|{x:number,y:number,elevation?:number}} target
   * @returns {string}
   */
  static getRoomAt(target) {
    if (!canvas?.ready || !target) return 'Unknown';

    const doc = target.document || target;

    // 1. V14 native TokenDocument.regions Set<RegionDocument>
    if (doc.regions?.size) {
      for (const region of doc.regions) {
        const name = region.name?.trim();
        if (name && !name.toLowerCase().startsWith('unnamed')) {
          return name;
        }
      }
    }

    // 2. Compute true token center point (avoid top-left corner bias)
    const gridSize = canvas.grid?.size || 100;
    const widthPx = (doc.width || 1) * gridSize;
    const heightPx = (doc.height || 1) * gridSize;
    const point = target.center
      ? { x: target.center.x, y: target.center.y, elevation: doc.elevation ?? 0 }
      : {
          x: (doc.x ?? 0) + (doc.width ? widthPx / 2 : 0),
          y: (doc.y ?? 0) + (doc.height ? heightPx / 2 : 0),
          elevation: doc.elevation ?? 0
        };

    // 3. Test Scene Regions explicitly
    if (canvas.regions?.placeables) {
      for (const region of canvas.regions.placeables) {
        const regionName = (region.document?.name || region.name || '').trim();
        if (!regionName || regionName.toLowerCase().startsWith('unnamed')) continue;

        let inside = false;
        try {
          inside = region.testPoint(point);
        } catch {
          inside = region.testPoint({ x: point.x, y: point.y });
        }
        if (inside) return regionName;
      }
    }

    // 4. Fallback: named Drawing rectangles
    if (canvas.drawings?.placeables) {
      for (const drawing of canvas.drawings.placeables) {
        const text = drawing.document?.text?.trim();
        if (!text) continue;
        const b = drawing.bounds;
        if (point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height) {
          return text;
        }
      }
    }

    return 'Corridor';
  }

  /**
   * Retrieves all defined Room names on a scene, falling back to DEFAULT_ROOMS.
   * @param {Scene} [scene=canvas?.scene]
   * @returns {string[]}
   */
  static getAllRooms(scene = canvas?.scene) {
    const rooms = new Set();

    if (scene?.regions) {
      for (const region of scene.regions) {
        const name = region.name?.trim();
        if (name && !name.toLowerCase().startsWith('unnamed')) {
          rooms.add(name);
        }
      }
    }

    if (scene?.drawings) {
      for (const drawing of scene.drawings) {
        const text = drawing.text?.trim();
        if (text) rooms.add(text);
      }
    }

    if (rooms.size === 0) {
      return DEFAULT_ROOMS.map(r => r.name);
    }

    return Array.from(rooms);
  }

  /**
   * Resolves a placeable Token on the active canvas matching an NPC roster ID or name.
   * @param {string|null} npcId
   * @param {string|null} npcName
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
   * Tests line-of-sight from source token to other same-floor visible tokens using V14 polygonBackends.
   * @param {TokenDocument|Token} sourceTokenOrDoc
   * @returns {Token[]}
   */
  static getVisibleTokensFor(sourceTokenOrDoc) {
    if (!canvas?.ready || !sourceTokenOrDoc) return [];

    const sourceToken = sourceTokenOrDoc.object || canvas.tokens.get(sourceTokenOrDoc.id) || sourceTokenOrDoc;
    const sourceDoc = sourceToken.document || sourceTokenOrDoc;
    const sourceCenter = sourceToken.center || {
      x: sourceDoc.x + ((sourceDoc.width || 1) * (canvas.grid?.size || 100)) / 2,
      y: sourceDoc.y + ((sourceDoc.height || 1) * (canvas.grid?.size || 100)) / 2
    };
    const sourceElev = sourceDoc.elevation ?? 0;
    const sourceLevel = sourceDoc.level ?? null;

    const sightBackend = CONFIG.Canvas?.polygonBackends?.sight;
    const visible = [];

    for (const other of canvas.tokens.placeables) {
      if (other.id === sourceDoc.id || other.document.hidden) continue;

      const otherElev = other.document.elevation ?? 0;
      const otherLevel = other.document.level ?? null;
      if (sourceLevel && otherLevel && sourceLevel !== otherLevel) continue;
      if (Math.abs(otherElev - sourceElev) >= 10) continue;

      const targetCenter = other.center;
      let isBlocked = false;

      if (sightBackend?.testCollision) {
        isBlocked = sightBackend.testCollision(sourceCenter, targetCenter, { type: 'sight', mode: 'any' });
      } else if (canvas.walls?.checkCollision) {
        const ray = new foundry.canvas.geometry.Ray(sourceCenter, targetCenter);
        isBlocked = canvas.walls.checkCollision(ray, { type: 'sight', mode: 'any' });
      }

      if (!isBlocked) visible.push(other);
    }

    return visible;
  }

  /**
   * Lists all active tokens occupying a given room.
   * @param {string} roomName
   * @param {string|null} [excludeTokenId=null]
   * @returns {Token[]}
   */
  static getTokensInRoom(roomName, excludeTokenId = null) {
    if (!canvas?.ready || !roomName) return [];
    return canvas.tokens.placeables.filter(t => {
      if (excludeTokenId && t.id === excludeTokenId) return false;
      return this.getRoomAt(t) === roomName;
    });
  }

  /**
   * Builds room adjacency map including any custom scene rooms linked to the central Hall.
   * @param {string[]} rooms
   * @returns {Map<string, Set<string>>}
   */
  static buildAdjacencyMap(rooms) {
    const map = new Map();
    const hub = rooms.includes('Hall') ? 'Hall' : rooms[0];

    for (const r of rooms) {
      map.set(r, new Set());
    }

    for (const [room, neighbors] of Object.entries(ROOM_GRAPH)) {
      if (!map.has(room)) continue;
      for (const n of neighbors) {
        if (map.has(n)) {
          map.get(room).add(n);
          map.get(n).add(room);
        }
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
   * Computes the immediate next room on the shortest path from startRoom to goalRoom.
   * @param {string} startRoom
   * @param {string} goalRoom
   * @param {string[]} rooms
   * @returns {string|null}
   */
  static bfsNextStep(startRoom, goalRoom, rooms) {
    if (!startRoom || !goalRoom || startRoom === goalRoom) return null;

    const adj = this.buildAdjacencyMap(rooms);
    if (!adj.has(startRoom)) return adj.get(rooms[0]) ? rooms[0] : null;

    const queue = [[startRoom]];
    const visited = new Set([startRoom]);

    while (queue.length > 0) {
      const path = queue.shift();
      const tail = path[path.length - 1];
      if (tail === goalRoom) {
        return path[1] || goalRoom;
      }

      for (const neighbor of adj.get(tail) || []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push([...path, neighbor]);
        }
      }
    }

    return null;
  }

  /**
   * Plans and optionally executes the next room movement for an NPC token.
   * @param {TokenDocument} tokenDoc
   * @param {Object} gmState
   * @returns {Promise<{suggestedRoom: string, pathReason: string, moved: boolean}>}
   */
  static async planNPCMovement(tokenDoc, gmState) {
    const allRooms = this.getAllRooms();
    const currentRoom = this.getRoomAt(tokenDoc);
    const adj = this.buildAdjacencyMap(allRooms);
    const neighbors = Array.from(adj.get(currentRoom) || []);
    const reachable = neighbors.length > 0 ? neighbors : allRooms.filter(r => r !== currentRoom);

    const npcId =
      tokenDoc.actor?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID) ||
      NPC_ROSTER.find(n => n.name === tokenDoc.name)?.id ||
      null;

    const coTravelProb = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.CO_TRAVEL_PROBABILITY) ?? 0.5;
    const noveltyWeight = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.NOVELTY_WEIGHT) ?? 0.7;
    const autoMove = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE) ?? false;

    const turnLogs = gmState.turnLogs || [];
    const currentRound = game.combat?.round || 1;

    let suggestedRoom = currentRoom;
    let pathReason = 'Lingered in room';

    // Rule 1: Co-Travel — follow someone who shared this room recently and stepped into an adjacent room
    const recentPartners = new Map();
    for (let i = turnLogs.length - 1; i >= 0; i--) {
      const log = turnLogs[i];
      if (log.round < currentRound - 1) break;
      if (log.tokenId === tokenDoc.id) continue;

      if (!recentPartners.has(log.tokenId)) {
        recentPartners.set(log.tokenId, { latestRoom: log.room, name: log.actorName, sharedPrev: false });
      }
      if (log.room === currentRoom) {
        recentPartners.get(log.tokenId).sharedPrev = true;
      }
    }

    const coTravelCandidates = Array.from(recentPartners.values()).filter(
      p => p.sharedPrev && p.latestRoom !== currentRoom && reachable.includes(p.latestRoom)
    );

    if (coTravelCandidates.length > 0 && Math.random() < coTravelProb) {
      const partner = coTravelCandidates[Math.floor(Math.random() * coTravelCandidates.length)];
      suggestedRoom = partner.latestRoom;
      pathReason = `Co-traveling with ${partner.name}`;
    } else if (npcId && npcId === gmState.killerId && gmState.requiredWeapon) {
      // Rule 2: Killer-only agenda vectoring (tool first, then victim)
      const acquired = tokenDoc.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS) || [];
      const weaponRoom = gmState.roomWeaponLocations?.[gmState.requiredWeapon];

      if (!acquired.includes(gmState.requiredWeapon) && weaponRoom && weaponRoom !== currentRoom) {
        const nextStep = this.bfsNextStep(currentRoom, weaponRoom, allRooms);
        if (nextStep) {
          suggestedRoom = nextStep;
          pathReason = `Heading toward ${weaponRoom} (agenda)`;
        }
      } else {
        const victimToken = this.findTokenForNPC(gmState.victimId, gmState.victimName);
        const victimRoom = victimToken ? this.getRoomAt(victimToken) : null;
        if (victimRoom && victimRoom !== 'Corridor' && victimRoom !== currentRoom && Math.random() < 0.6) {
          const nextStep = this.bfsNextStep(currentRoom, victimRoom, allRooms) || reachable[0];
          if (nextStep) {
            suggestedRoom = nextStep;
            pathReason = `Seeking isolated opportunity near ${victimRoom}`;
          }
        }
      }
    }

    // Rule 3: Novelty-weighted neighbor selection if no rule already chose a destination
    if (suggestedRoom === currentRoom && reachable.length > 0) {
      const visitedRooms = new Set(
        turnLogs.filter(l => l.tokenId === tokenDoc.id || l.actorName === tokenDoc.name).map(l => l.room)
      );
      const candidates = [...reachable, currentRoom];
      const weighted = candidates.map(room => {
        let w = 1.0;
        if (!visitedRooms.has(room)) w += noveltyWeight * 2.0;
        else if (room === currentRoom) w = 0.25;
        return { room, weight: w };
      });

      const total = weighted.reduce((s, item) => s + item.weight, 0);
      let roll = Math.random() * total;
      for (const item of weighted) {
        roll -= item.weight;
        if (roll <= 0) {
          suggestedRoom = item.room;
          break;
        }
      }
      pathReason = visitedRooms.has(suggestedRoom)
        ? `Moved to ${suggestedRoom}`
        : `Exploring unvisited ${suggestedRoom}`;
    }

    let moved = false;
    if (autoMove && suggestedRoom && suggestedRoom !== currentRoom) {
      moved = await this.moveTokenToRoom(tokenDoc, suggestedRoom);
    }

    return { suggestedRoom, pathReason, moved };
  }

  /**
   * Moves a token into a grid-snapped unoccupied position inside the target room Region.
   * @param {TokenDocument} tokenDoc
   * @param {string} roomName
   * @returns {Promise<boolean>}
   */
  static async moveTokenToRoom(tokenDoc, roomName) {
    const region = canvas.scene?.regions?.find(r => r.name === roomName);
    const shape = region?.shapes?.find?.(s => s.type === 'rectangle') || region?.shapes?.[0];
    const fallback = DEFAULT_ROOMS.find(r => r.name === roomName);

    const bounds = shape && typeof shape.x === 'number'
      ? { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
      : fallback;

    if (!bounds) return false;

    const gridSize = canvas.grid?.size || 100;
    const jitterX = (Math.floor(Math.random() * 3) - 1) * gridSize;
    const jitterY = (Math.floor(Math.random() * 3) - 1) * gridSize;
    const targetX = Math.round((bounds.x + bounds.width / 2 + jitterX) / gridSize) * gridSize;
    const targetY = Math.round((bounds.y + bounds.height / 2 + jitterY) / gridSize) * gridSize;

    await tokenDoc.update({ x: targetX, y: targetY });
    return true;
  }

  /**
   * Records a turn or movement snapshot to the GM log and updates redacted player witness logs.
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

      // Only add to public witness log if at least one PC witnessed the token or it is a PC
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
   * Evaluates whether the secret killer acquires the weapon or commits the murder in isolation.
   * @returns {Promise<Object|null>}
   */
  static async evaluateCrimeOpportunity() {
    if (!game.user.isGM || !canvas?.ready) return null;

    return this._enqueue(async () => {
      const publicState = this.getPublicState();
      if (publicState.status !== HINTZ_MANOR.STATUS.IN_PROGRESS) return null;

      const gmState = await this.getGMState();
      const { killerId, killerName, victimId, victimName, requiredWeapon, roomWeaponLocations } = gmState;
      if (!killerId || !victimId) return null;

      const killerToken = this.findTokenForNPC(killerId, killerName);
      const victimToken = this.findTokenForNPC(victimId, victimName);
      if (!killerToken || !victimToken) return null;

      const killerRoom = this.getRoomAt(killerToken);
      const victimRoom = this.getRoomAt(victimToken);

      // 1. Check silent weapon pickup in the hidden weapon room
      const acquired = [...(killerToken.document.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS) || [])];
      if (requiredWeapon && !acquired.includes(requiredWeapon)) {
        if (roomWeaponLocations?.[requiredWeapon] === killerRoom) {
          acquired.push(requiredWeapon);
          await killerToken.document.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS, acquired);
          ui.notifications.info(`${HINTZ_MANOR.TITLE}: ${killerToken.name} secretly acquired the ${requiredWeapon} in the ${killerRoom}.`);
        } else {
          return null;
        }
      }

      // 2. Same named room check
      if (killerRoom !== victimRoom || killerRoom === 'Corridor' || killerRoom === 'Unknown') {
        return null;
      }

      // 3. Zero third-party witnesses check (neither killer nor victim can be seen by anyone else)
      const witnesses = new Set([
        ...this.getVisibleTokensFor(killerToken).map(t => t.id),
        ...this.getVisibleTokensFor(victimToken).map(t => t.id)
      ]);
      witnesses.delete(killerToken.id);
      witnesses.delete(victimToken.id);

      if (witnesses.size > 0) return null;

      // 4. Trigger crime & lock solution!
      const round = game.combat?.round || 1;
      const solution = {
        killerId,
        killerName: killerToken.name,
        victimId,
        victimName: victimToken.name,
        weapon: requiredWeapon,
        room: killerRoom,
        round,
        timestamp: Date.now()
      };

      gmState.solution = solution;
      await this.saveGMState(gmState);

      publicState.status = HINTZ_MANOR.STATUS.CRIME_COMMITTED;
      publicState.crimeSceneRoom = killerRoom;
      publicState.crimeRound = round;
      await this.savePublicState(publicState);

      try {
        await victimToken.actor?.toggleStatusEffect('dead', { active: true, overlay: true });
      } catch (err) {
        console.warn(`${HINTZ_MANOR.TITLE} | Could not toggle dead status on victim:`, err);
      }

      await ChatMessage.create({
        speaker: { alias: HINTZ_MANOR.TITLE },
        content: `<div class="hm-chat-alert"><h3><i class="fa-solid fa-skull"></i> A Murder Has Occurred!</h3><p>A cry echoes from the <strong>${killerRoom}</strong>! <strong>${victimToken.name}</strong> has been found slain in Round ${round}.</p><p>Consult your <em>Detective Notebook</em> and submit a formal accusation once you have deduced the culprit, weapon, and room.</p></div>`
      });

      return solution;
    });
  }

  /**
   * Posts a player's formal accusation to chat for GM adjudication.
   * @param {{suspect: string, weapon: string, room: string}} claim
   */
  static async submitAccusation({ suspect, weapon, room }) {
    const publicState = this.getPublicState();
    if (publicState.status !== HINTZ_MANOR.STATUS.CRIME_COMMITTED) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Accusations can only be made after a crime has been discovered!`);
      return;
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker(),
      content: `<div class="hm-chat-accusation"><strong>Formal Accusation by ${game.user.name}:</strong><br/><em>${suspect}</em> in the <em>${room}</em> with the <em>${weapon}</em>!</div>`,
      flags: {
        [HINTZ_MANOR.ID]: {
          [HINTZ_MANOR.FLAGS.ACCUSATION]: {
            suspect,
            weapon,
            room,
            userName: game.user.name
          }
        }
      }
    });
  }

  /**
   * Active GM evaluates formal accusation chat messages against the locked solution.
   * @param {ChatMessage} message
   */
  static async handleAccusationMessage(message) {
    if (!game.users?.activeGM?.isSelf) return;
    const claim = message.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.ACCUSATION);
    if (!claim) return;

    await this._enqueue(async () => {
      const publicState = this.getPublicState();
      if (publicState.status !== HINTZ_MANOR.STATUS.CRIME_COMMITTED) return;

      const gmState = await this.getGMState();
      const sol = gmState.solution;
      if (!sol) return;

      const isCorrect =
        claim.suspect === sol.killerName &&
        claim.weapon === sol.weapon &&
        claim.room === sol.room;

      if (isCorrect) {
        const summary = `${sol.killerName} murdered ${sol.victimName} in the ${sol.room} with the ${sol.weapon}.`;
        publicState.status = HINTZ_MANOR.STATUS.SOLVED;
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
          content: `<div class="hm-chat-verdict failure"><strong>Accusation Refuted:</strong> ${claim.userName}'s theory (${claim.suspect} / ${claim.weapon} / ${claim.room}) does not match the evidence.</div>`
        });
      }
    });
  }

  /**
   * Retrieves the current user's personal notebook deduction state.
   * @returns {Object}
   */
  static getPlayerNotebook() {
    const saved = game.user?.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NOTEBOOK);
    return foundry.utils.deepClone(
      saved || { eliminatedSuspects: [], eliminatedWeapons: [], eliminatedRooms: [], notes: '' }
    );
  }

  /**
   * Saves the current user's personal notebook deduction state.
   * @param {Object} data
   */
  static async savePlayerNotebook(data) {
    await game.user?.setFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NOTEBOOK, data);
  }
}
