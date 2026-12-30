import {
  HINTZ_MANOR,
  LOW_TRAFFIC_SPACES,
  MANOR_FLOORS,
  MANOR_SPACES,
  MOTIVE_TYPES,
  NPC_ROSTER,
  PUBLIC_GATHERING_ROOMS,
  ROLE_ROOM_PREFERENCES,
  ROOM_GRAPH,
  STAIR_ZONES,
  TRANSIT_PASS_GRAPH,
  TRANSIT_SPACES
} from './data.js';
import { Importer } from './importer.js';

/**
 * Engine manages world state (spoiler-free publicState + hidden GM-only JournalEntry),
 * multi-level room/sightline resolution, solo visit tracking, emergent retroactive murder,
 * weapon hiding, scavenger hunt item availability, batch NPC round movement, and accusations.
 */
export class Engine {
  static _queue = Promise.resolve();
  static _suppressTokenHook = false;
  static _tempDoorLeases = new Map();

  /**
   * Ensures Foundry V13/V14's persistent GM Unconstrained Movement toggle ('U' / ghost tool)
   * is turned off when starting or resetting a mystery so walls constrain both Players and NPCs.
   */
  static async ensureConstrainedMovementMode() {
    try {
      if (game?.settings?.settings?.has?.('core.unconstrainedMovement')) {
        if (game.settings.get('core', 'unconstrainedMovement') === true) {
          await game.settings.set('core', 'unconstrainedMovement', false);
        }
      }
      const tool = globalThis.ui?.controls?.controls?.tokens?.tools?.unconstrainedMovement;
      if (tool && tool.active) {
        tool.active = false;
        globalThis.ui?.controls?.render?.();
      }
    } catch {
      // Ignore if core setting/tool shape differs
    }
  }

  /**
   * Awaits a promise with a strict upper bound so a paused Foundry Region behavior or inactive-level
   * animation promise can never permanently deadlock Engine._queue.
   * @param {Promise<any>|null|undefined} promise
   * @param {number} maxMs
   * @returns {Promise<any>}
   */
  static async #awaitWithTimeout(promise, maxMs = 3000) {
    if (!promise || typeof promise.then !== 'function') return undefined;
    let timer = null;
    try {
      return await Promise.race([
        promise,
        new Promise(resolve => {
          timer = setTimeout(() => resolve('__hm_timeout__'), maxMs);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Serializes async state mutations so concurrent token/turn updates never overwrite each other,
   * with a safety release ceiling so an external hook hang can never brick future rounds or resets.
   * @param {Function} fn
   * @returns {Promise<any>}
   */
  static _enqueue(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = this.#awaitWithTimeout(
      run.catch(() => {}),
      25000
    ).then(() => {});
    return run;
  }

  /**
   * Registers world settings for Hintz Manor.
   */
  static registerSettings() {
    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.CO_TRAVEL_PROBABILITY, {
      name: 'Neutral Co-Travel Probability',
      hint: 'Odds (0.0 to 1.0) that a neutral NPC follows someone who shared their room last round (allies use higher odds).',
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

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.HOST_GROUP_AFFINITY, {
      name: 'Lord Hintz Group Affinity',
      hint: 'How strongly Lord Hintz favors accompanying departing groups and entering rooms with 2+ people (0.0 = independent, 0.45 = default gregarious host, 1.0 = maximum crowd safety).',
      scope: 'world',
      config: true,
      type: Number,
      default: HINTZ_MANOR.DEFAULTS.HOST_GROUP_AFFINITY,
      range: { min: 0.0, max: 1.0, step: 0.05 }
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE, {
      name: 'Auto-Run NPC Manor Phase Each Round',
      hint: 'If enabled, all active NPCs automatically execute one movement round whenever Foundry Combat advances to a new round.',
      scope: 'world',
      config: true,
      type: Boolean,
      default: HINTZ_MANOR.DEFAULTS.AUTO_EXECUTE_NPC_MOVE
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PLAYER_NOTEBOOK_ENABLED, {
      name: 'Reveal Detective Notebook to Players',
      hint: 'When disabled, the Detective Notebook is hidden from non-GM players so the scavenger hunt does not reveal the murder mystery.',
      scope: 'world',
      config: true,
      type: Boolean,
      default: HINTZ_MANOR.DEFAULTS.PLAYER_NOTEBOOK_ENABLED
    });

    game.settings.register(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_COMMIT_MURDER, {
      name: 'Auto-Commit Murder Without Prompting GM',
      hint: 'When disabled (default), every emergent murder opportunity prompts the GM to confirm (and pick the weapon) or pass. Enable only for unattended simulations or automatic murder execution.',
      scope: 'world',
      config: true,
      type: Boolean,
      default: HINTZ_MANOR.DEFAULTS.AUTO_COMMIT_MURDER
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
   * Builds the default room-to-weapon manifest using each weapon-eligible Clue room's thematic defaultItems.
   * @returns {Object}
   */
  static buildDefaultRoomItems() {
    const manifest = {};
    for (const space of MANOR_SPACES) {
      if (!space.weaponEligible) continue;
      const itemNames = [...(space.defaultItems || [])];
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
   * Returns true if automated Manor Phase rounds should auto-commit murder without prompting the GM.
   * Defaults to false so the murder beat is always GM-controlled unless explicitly opted in.
   * @returns {boolean}
   */
  static isAutoCommitMurderEnabled() {
    try {
      return Boolean(
        game?.settings?.get?.(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_COMMIT_MURDER)
      );
    } catch {
      return Boolean(HINTZ_MANOR.DEFAULTS.AUTO_COMMIT_MURDER);
    }
  }

  /**
   * Returns true if the GM has unlocked the Detective Notebook for non-GM players.
   * @returns {boolean}
   */
  static isPlayerNotebookEnabled() {
    try {
      return Boolean(
        game?.settings?.get?.(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.PLAYER_NOTEBOOK_ENABLED)
      );
    } catch {
      return Boolean(HINTZ_MANOR.DEFAULTS.PLAYER_NOTEBOOK_ENABLED);
    }
  }

  /**
   * Returns true if the specified user is allowed to see and open the Detective Notebook.
   * GMs always have access; non-GM players only have access once enabled by the GM.
   * @param {User} [user=game?.user]
   * @returns {boolean}
   */
  static isNotebookVisibleToUser(user = game?.user) {
    if (user?.isGM) return true;
    return this.isPlayerNotebookEnabled();
  }

  /**
   * Enables or hides the Detective Notebook for all non-GM players (GM only).
   * @param {boolean} enabled
   */
  static async setPlayerNotebookEnabled(enabled) {
    if (!game?.user?.isGM) return;
    await game.settings.set(
      HINTZ_MANOR.ID,
      HINTZ_MANOR.SETTINGS.PLAYER_NOTEBOOK_ENABLED,
      Boolean(enabled)
    );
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
              trackingEvents: [],
              lastRoundRooms: {},
              manorRound: 0,
              lastExecutedCombatRound: null,
              pendingMurderOpportunity: null,
              dismissedMurderKey: null,
              solution: null
            }
          }
        }
      });
    }

    return journal || null;
  }

  /**
   * Returns the effective mystery round number (works with or without an active Foundry Combat).
   * @param {Object|null} [gmState=null]
   * @returns {number}
   */
  static getCurrentRound(gmState = null) {
    const combatRound = game?.combat?.started ? (game.combat.round || 1) : 0;
    return Math.max(combatRound, gmState?.manorRound || 1);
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
      trackingEvents: [],
      lastRoundRooms: {},
      manorRound: 0,
      lastExecutedCombatRound: null,
      pendingMurderOpportunity: null,
      dismissedMurderKey: null,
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
   * Resolves the active or named Hintz Manor Scene for automatic token synchronization.
   * @returns {Scene|null}
   */
  static #findManorScene() {
    const isManor = (s) => s && (s.getFlag?.(HINTZ_MANOR.ID, 'isManorScene') === true || s.name === HINTZ_MANOR.TITLE);
    if (isManor(canvas?.scene)) return canvas.scene;
    return game.scenes?.find?.(isManor) || null;
  }

  /**
   * Updates which suspect NPCs are active in the current session and syncs Manor scene tokens.
   * @param {string[]} activeNpcIds
   */
  static async setActiveNpcIds(activeNpcIds) {
    if (!game.user.isGM) return;
    let cleanIds = [];
    await this._enqueue(async () => {
      cleanIds = Array.from(new Set(activeNpcIds)).filter(id => id !== 'lord-hintz');
      const gmState = await this.getGMState();
      gmState.activeNpcIds = cleanIds;
      await this.saveGMState(gmState);

      const publicState = this.getPublicState();
      publicState.activeSuspectNames = NPC_ROSTER.filter(n => cleanIds.includes(n.id)).map(n => n.name);
      await this.savePublicState(publicState);
    });

    const manorScene = this.#findManorScene();
    if (manorScene) {
      await Importer.syncActiveCastTokens(manorScene, cleanIds, { notify: false });
    }
  }

  /**
   * Returns all embedded TokenDocuments across all 4 levels of the scene.
   * In Foundry V14 multi-level scenes, canvas.tokens.placeables only lists tokens on the active viewed level,
   * whereas scene.tokens always contains all tokens across Basement, 1F, 2F, and Roof.
   * @param {Scene} [scene=canvas?.scene]
   * @returns {TokenDocument[]}
   */
  static getSceneTokenDocs(scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    if (activeScene?.tokens) {
      return Array.from(activeScene.tokens).map(t => t?.document || t);
    }
    return (canvas?.tokens?.placeables || []).map(t => t?.document || t);
  }

  /**
   * Snapshots every non-hidden token's settled Manor Space for round-to-round co-travel tracking.
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Object<string, string>}
   */
  static #captureSceneTokenRooms(scene = canvas?.scene) {
    const rooms = {};
    for (const doc of this.getSceneTokenDocs(scene)) {
      if (!doc || doc.hidden) continue;
      rooms[doc.id] = this.getRoomAt(doc, scene);
    }
    return rooms;
  }

  /**
   * Starts a fresh emergent mystery round with rolled motives & clean room-weapon manifest.
   * @param {Object} [options]
   * @param {string[]|null} [options.activeNpcIds=null]
   * @param {boolean} [options.preserveCustomItems=true]
   */
  static async startMystery({ activeNpcIds = null, preserveCustomItems = true } = {}) {
    if (!game.user.isGM) return;

    await this.ensureConstrainedMovementMode();

    let syncedActiveIds = [];
    await this._enqueue(async () => {
      const currentGM = await this.getGMState();
      const chosenActive = activeNpcIds
        ? Array.from(new Set(activeNpcIds)).filter(id => id !== 'lord-hintz')
        : (currentGM.activeNpcIds?.length ? currentGM.activeNpcIds : NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id));
      syncedActiveIds = chosenActive;

      const { motives, alliances, rivalries } = this.rollMotivesAndRelationships(chosenActive);

      // Reset item statuses back to available (preserving custom item names only on weapon-eligible Clue rooms)
      const defaults = this.buildDefaultRoomItems();
      const weaponEligibleSet = new Set(this.getWeaponEligibleRoomNames());
      let nextItems = {};
      if (preserveCustomItems && currentGM.roomItems) {
        const cloned = foundry.utils.deepClone(currentGM.roomItems);
        for (const [roomName, items] of Object.entries(cloned)) {
          if (!weaponEligibleSet.has(roomName)) continue;
          nextItems[roomName] = (items || [])
            .filter(it => it.status !== 'hidden_murder_weapon' && it.name !== 'Candlestick')
            .map(it => ({ ...it, status: 'available', originRoom: roomName }));
          if (nextItems[roomName].length === 0 && defaults[roomName]) {
            nextItems[roomName] = defaults[roomName];
          }
        }
      }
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
        trackingEvents: [],
        lastRoundRooms: {},
        manorRound: 1,
        lastExecutedCombatRound: null,
        pendingMurderOpportunity: null,
        dismissedMurderKey: null,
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

    const manorScene = this.#findManorScene();
    if (manorScene) {
      await Importer.setCoatCheckBackDoorLocked(manorScene, true);
      await Importer.syncActiveCastTokens(manorScene, syncedActiveIds, { notify: false });
      await this._enqueue(async () => {
        const gmState = await this.getGMState();
        gmState.lastRoundRooms = this.#captureSceneTokenRooms(manorScene);
        this.#seedInitialTrackingEvents(gmState, manorScene);
        await this.saveGMState(gmState);
      });
    }

    // Evaluate initial placements cleanly without auto-committing murder
    await this.evaluateTurnEvents({ source: 'manual' });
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
   * Resets the mystery back to SETUP mode, locks the Coat Check back room, and returns all NPCs to Dining Room.
   */
  static async resetMystery() {
    if (!game.user.isGM) return;

    await this.ensureConstrainedMovementMode();

    let resetActiveIds = [];
    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      resetActiveIds = gmState.activeNpcIds || NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id);
      const freshItems = this.buildDefaultRoomItems();
      await this.saveGMState({
        phase: HINTZ_MANOR.PHASES.SETUP,
        activeNpcIds: resetActiveIds,
        motives: null,
        alliances: [],
        rivalries: [],
        roomItems: freshItems,
        soloVisits: [],
        turnLogs: [],
        trackingEvents: [],
        lastRoundRooms: {},
        manorRound: 0,
        lastExecutedCombatRound: null,
        pendingMurderOpportunity: null,
        dismissedMurderKey: null,
        solution: null
      });

      const activeSet = new Set(resetActiveIds);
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

      try {
        await this.setPlayerNotebookEnabled(false);
      } catch {
        // Ignore if setting not registered in headless mock
      }
    });

    Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);

    const manorScene = this.#findManorScene();
    if (manorScene) {
      this._suppressTokenHook = true;
      try {
        await Importer.restoreDefaultDoorStates(manorScene);
        await Importer.setCoatCheckBackDoorLocked(manorScene, true);
        await Importer.returnNPCTokensToStartingRooms(manorScene, resetActiveIds);
      } finally {
        this._suppressTokenHook = false;
      }
    }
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
   * Determines which named Manor Space a token or coordinate occupies across all 4 floors.
   * Ignores utility "... Floor Surface" regions and resolves weapon-eligible rooms before transit halls.
   * @param {TokenDocument|Token|{x:number,y:number,elevation?:number}} target
   * @param {Scene} [scene=canvas?.scene]
   * @returns {string}
   */
  static getRoomAt(target, scene = canvas?.scene) {
    const doc = target?.document || target;
    const activeScene = scene || doc?.parent || canvas?.scene;
    if (!target || (!activeScene && !canvas?.ready)) return 'Unknown';

    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const elevation = doc.elevation ?? 0;

    // Always prefer authoritative TokenDocument coordinates over PIXI sprite center,
    // which lags behind mid-animation during multi-waypoint or teleport moves.
    const hasDocCoords = typeof doc.x === 'number' && typeof doc.y === 'number';
    const point = hasDocCoords
      ? {
          x: doc.x + (doc.width ? (doc.width * gridSize) / 2 : 0),
          y: doc.y + (doc.height ? (doc.height * gridSize) / 2 : 0),
          elevation
        }
      : {
          x: target.center?.x ?? 0,
          y: target.center?.y ?? 0,
          elevation
        };

    const isUtilityRegion = (rDoc, name) =>
      !name ||
      name.toLowerCase().startsWith('unnamed') ||
      name.endsWith('Floor Surface') ||
      name.startsWith('Stairs:') ||
      rDoc?.getFlag?.(HINTZ_MANOR.ID, 'isStairZone') === true ||
      Boolean(rDoc?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.STAIR_ID)) ||
      Array.from(rDoc?.behaviors || []).some(
        b => b?.type === 'changeLevel' || b?.type === 'teleportToken' || b?.type === 'defineSurface'
      );
    const isDedicatedRoom = (name) => !TRANSIT_SPACES.includes(name);

    // 1. Test Scene Regions across all levels filtered to matching floor elevation
    const regionEntries = activeScene?.regions
      ? Array.from(activeScene.regions)
      : (canvas?.regions?.placeables || []);
    if (regionEntries.length > 0) {
      const hits = [];
      for (const region of regionEntries) {
        const rDoc = region?.document || region;
        const regionName = (rDoc?.name || region?.name || '').trim();
        if (isUtilityRegion(rDoc, regionName)) continue;

        if (rDoc?.elevation && typeof rDoc.elevation.bottom === 'number' && typeof rDoc.elevation.top === 'number') {
          if (elevation < rDoc.elevation.bottom || elevation >= rDoc.elevation.top) continue;
        }

        let inside = false;
        if (typeof region.testPoint === 'function') {
          try {
            inside = region.testPoint(point);
          } catch {
            inside = region.testPoint({ x: point.x, y: point.y });
          }
        } else {
          inside = Array.from(rDoc?.shapes || []).some(
            s =>
              typeof s.x === 'number' &&
              typeof s.width === 'number' &&
              point.x >= s.x &&
              point.x < s.x + s.width &&
              point.y >= s.y &&
              point.y < s.y + s.height
          );
        }
        if (inside) hits.push(regionName);
      }
      if (hits.length > 0) {
        return hits.find(isDedicatedRoom) || hits[0];
      }
    }

    // 2. Coordinate check against MANOR_SPACES + scene padding offset
    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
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
      return spaceHits.find(isDedicatedRoom) || spaceHits[0];
    }

    // 3. Fallback to V14 TokenDocument.regions matching floor elevation
    if (doc.regions?.size) {
      const names = [];
      for (const region of doc.regions) {
        const name = region.name?.trim();
        if (isUtilityRegion(region, name)) continue;
        if (region.elevation && typeof region.elevation.bottom === 'number' && typeof region.elevation.top === 'number') {
          if (elevation < region.elevation.bottom || elevation >= region.elevation.top) continue;
        }
        names.push(name);
      }
      const preferred = names.find(isDedicatedRoom) || names[0];
      if (preferred) return preferred;
    }

    return 'Corridor';
  }

  /**
   * Lists all active non-dead tokens currently occupying a specific named room across all 4 levels.
   * @param {string} roomName
   * @param {string|null} [excludeTokenId=null]
   * @param {Scene} [scene=canvas?.scene]
   * @returns {TokenDocument[]}
   */
  static getTokensInRoom(roomName, excludeTokenId = null, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    if (!roomName || (!activeScene && !canvas?.ready)) return [];
    return this.getSceneTokenDocs(activeScene).filter(doc => {
      if (excludeTokenId && doc.id === excludeTokenId) return false;
      if (doc.hidden) return false;
      return this.getRoomAt(doc, activeScene) === roomName;
    });
  }

  /**
   * Returns true if wall wDoc applies to targetElev (via finite elevation bounds or V14 Level assignment).
   * @param {Object} wDoc
   * @param {number} targetElev
   * @param {Scene} [scene=canvas?.scene]
   * @returns {boolean}
   */
  static isWallOnElevation(wDoc, targetElev, scene = canvas?.scene) {
    if (!wDoc) return false;
    const elev = wDoc.elevation;
    if (elev && Number.isFinite(elev.bottom) && Number.isFinite(elev.top)) {
      return targetElev >= elev.bottom && targetElev < elev.top;
    }

    const wallLevels = wDoc.levels instanceof Set
      ? Array.from(wDoc.levels)
      : Array.isArray(wDoc.levels)
        ? wDoc.levels
        : wDoc.level
          ? [wDoc.level]
          : [];
    if (wallLevels.length > 0 && scene?.levels) {
      const levelDocs = Array.from(scene.levels);
      return wallLevels.some(lid => {
        const lvl = levelDocs.find(l => l.id === lid);
        if (!lvl) return false;
        if (lvl.elevation && Number.isFinite(lvl.elevation.bottom) && Number.isFinite(lvl.elevation.top)) {
          return targetElev >= lvl.elevation.bottom && targetElev < lvl.elevation.top;
        }
        const fk = lvl.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY);
        const fSpec = MANOR_FLOORS.find(f => f.key === fk || f.name === lvl.name);
        return fSpec ? targetElev >= fSpec.bottom && targetElev < fSpec.top : false;
      });
    }

    return true;
  }

  /**
   * Checks whether a wall segment on the scene blocks sight along p1 -> p2 at a given elevation.
   */
  static #isBlockedByWallsAtElevation(p1, p2, targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const intersects = foundry?.utils?.lineSegmentIntersects;
    if (!intersects) return false;

    const wallDocs = activeScene?.walls
      ? Array.from(activeScene.walls).map(w => w?.document || w)
      : (canvas?.walls?.placeables || []).map(w => w?.document || w);
    if (wallDocs.length === 0) return false;

    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const gridDist = activeScene?.grid?.distance || 5;
    const limitedSense = CONST?.WALL_SENSE_TYPES?.LIMITED ?? 10;
    let limitedHits = 0;

    for (const wDoc of wallDocs) {
      if (!wDoc || wDoc.sight === 0) continue; // windows & invisible parapets allow unconstrained sight
      if (wDoc.door && wDoc.ds === (CONST?.WALL_DOOR_STATES?.OPEN ?? 1)) continue;
      if (!this.isWallOnElevation(wDoc, targetElev, activeScene)) continue;

      const [x1, y1, x2, y2] = wDoc.c || [];
      if (x1 === undefined) continue;

      // Support Foundry V14 PROXIMITY windows (sight === 30) when observer p1 is within threshold.sight
      if (wDoc.sight === 30) {
        const proxUnits = Number(wDoc.threshold?.sight) || 0;
        if (proxUnits > 0) {
          const proxPx = proxUnits * (gridSize / gridDist);
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((p1.x - x1) * dx + (p1.y - y1) * dy) / len2)) : 0;
          const nearX = x1 + t * dx;
          const nearY = y1 + t * dy;
          if (Math.hypot(p1.x - nearX, p1.y - nearY) <= proxPx) continue;
        }
      }

      if (intersects(p1, p2, { x: x1, y: y1 }, { x: x2, y: y2 })) {
        if (wDoc.sight === limitedSense) {
          limitedHits += 1;
          if (limitedHits >= 2) return true;
        } else {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Computes all visible tokens seen by sourceTokenOrDoc across all 4 levels, handling same-floor walls,
   * doors, windows, 1F terrain foliage, Library 2F<->1F mezzanine, Landing<->Central Hall atrium,
   * and 2F/Roof looking down into the Garden (blocked SE of the trees by canopy walls).
   * @param {TokenDocument|Token} sourceTokenOrDoc
   * @param {Scene} [scene=canvas?.scene]
   * @returns {TokenDocument[]}
   */
  static getVisibleTokensFor(sourceTokenOrDoc, scene = canvas?.scene) {
    const sourceDoc = sourceTokenOrDoc?.document || sourceTokenOrDoc;
    const activeScene = scene || sourceDoc?.parent || canvas?.scene;
    if (!sourceDoc || (!activeScene && !canvas?.ready)) return [];

    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const sourceCenter =
      typeof sourceDoc.x === 'number' && typeof sourceDoc.y === 'number'
        ? {
            x: sourceDoc.x + ((sourceDoc.width || 1) * gridSize) / 2,
            y: sourceDoc.y + ((sourceDoc.height || 1) * gridSize) / 2
          }
        : sourceTokenOrDoc.center || { x: 0, y: 0 };
    const sourceElev = sourceDoc.elevation ?? 0;
    const sourceRoom = this.getRoomAt(sourceDoc, activeScene);
    const visible = [];

    for (const oDoc of this.getSceneTokenDocs(activeScene)) {
      if (oDoc.id === sourceDoc.id || oDoc.hidden) continue;

      const targetCenter =
        typeof oDoc.x === 'number' && typeof oDoc.y === 'number'
          ? {
              x: oDoc.x + ((oDoc.width || 1) * gridSize) / 2,
              y: oDoc.y + ((oDoc.height || 1) * gridSize) / 2
            }
          : { x: 0, y: 0 };
      const otherElev = oDoc.elevation ?? 0;
      const otherRoom = this.getRoomAt(oDoc, activeScene);

      // Same floor sightline check
      if (Math.abs(otherElev - sourceElev) < 10) {
        const blocked = this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, sourceElev, activeScene);
        if (!blocked) visible.push(oDoc);
        continue;
      }

      // Cross-level sightline rules matching the Manor architectural openings:
      // 1. Library 2F <-> Library 1F (spiral staircase mezzanine opening)
      if ((sourceRoom === 'Library 2F' && otherRoom === 'Library 1F') || (sourceRoom === 'Library 1F' && otherRoom === 'Library 2F')) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, Math.max(sourceElev, otherElev), activeScene)) {
          visible.push(oDoc);
        }
        continue;
      }

      // 2. Landing (2F) <-> Central Hall 1F (open central atrium)
      if ((sourceRoom === 'Landing' && otherRoom === 'Central Hall 1F') || (sourceRoom === 'Central Hall 1F' && otherRoom === 'Landing')) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, 10, activeScene)) {
          visible.push(oDoc);
        }
        continue;
      }

      // 3. Upper floors (2F at elev 10, Roof at elev 20) looking down into 1F Garden (elev 0)
      if (sourceElev >= 10 && otherRoom === 'Garden') {
        // Blocked by upper-floor solid interior/exterior walls AND elevated canopy segments
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, sourceElev, activeScene)) {
          visible.push(oDoc);
        }
        continue;
      }

      // 4. 1F Garden looking up onto Roof (elev 20)
      if (sourceRoom === 'Garden' && otherElev >= 20) {
        if (!this.#isBlockedByWallsAtElevation(sourceCenter, targetCenter, otherElev, activeScene)) {
          visible.push(oDoc);
        }
      }
    }

    return visible;
  }

  /**
   * Resolves a TokenDocument matching an NPC roster ID or name across all 4 levels.
   * @param {string|null} npcId
   * @param {string|null} [npcName=null]
   * @param {Scene} [scene=canvas?.scene]
   * @returns {TokenDocument|undefined}
   */
  static findTokenForNPC(npcId, npcName = null, scene = canvas?.scene) {
    return this.getSceneTokenDocs(scene).find(
      doc =>
        (npcId && this.getNpcIdForToken(doc) === npcId) ||
        (npcName && doc.name === npcName) ||
        (npcId && doc.id === npcId)
    );
  }

  /**
   * Resolves an NPC roster ID for any TokenDocument or Token, checking token flags, actor flags,
   * game.actors lookup, exact name, and edited-name prefix matches.
   * @param {TokenDocument|Token} tokenOrDoc
   * @returns {string|null}
   */
  static getNpcIdForToken(tokenOrDoc) {
    const doc = tokenOrDoc?.document || tokenOrDoc;
    if (!doc) return null;
    const tokenFlag = doc.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID);
    if (tokenFlag) return tokenFlag;

    const directActorFlag = (tokenOrDoc?.actor || doc.actor)?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID);
    if (directActorFlag) return directActorFlag;

    const linkedActor = doc.actorId ? game?.actors?.get?.(doc.actorId) : null;
    const linkedActorFlag = linkedActor?.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.NPC_ID);
    if (linkedActorFlag) return linkedActorFlag;

    const exact = NPC_ROSTER.find(n => n.name === doc.name)?.id;
    if (exact) return exact;

    if (doc.name) {
      const lower = String(doc.name).toLowerCase();
      const prefix = NPC_ROSTER.find(n => lower.startsWith(n.name.toLowerCase()))?.id;
      if (prefix) return prefix;
    }
    return null;
  }

  /**
   * Returns true only when a token represents an actual player character (never a Hintz Manor NPC,
   * even if the GM customized its token tint, ownership, or actor permissions).
   * @param {TokenDocument|Token} tokenOrDoc
   * @returns {boolean}
   */
  static isPlayerToken(tokenOrDoc) {
    if (!tokenOrDoc) return false;
    if (this.getNpcIdForToken(tokenOrDoc)) return false;
    const doc = tokenOrDoc?.document || tokenOrDoc;
    const actor = tokenOrDoc?.actor || doc?.actor || game?.actors?.get?.(doc?.actorId);
    return Boolean(actor?.hasPlayerOwner);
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
   * Returns the shortest path array [startRoom, ..., goalRoom] using BFS, or null if unreachable.
   * @param {string} startRoom
   * @param {string} goalRoom
   * @param {string[]} [rooms]
   * @returns {string[]|null}
   */
  static bfsShortestPath(startRoom, goalRoom, rooms = MANOR_SPACES.map(s => s.name)) {
    if (!startRoom || !goalRoom) return null;
    if (startRoom === goalRoom) return [startRoom];
    const adj = this.buildAdjacencyMap(rooms);
    if (!adj.has(startRoom) || !adj.has(goalRoom)) return null;

    const queue = [[startRoom]];
    const visited = new Set([startRoom]);
    while (queue.length > 0) {
      const path = queue.shift();
      const tail = path[path.length - 1];
      if (tail === goalRoom) return path;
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
   * Returns the immediate next room on the shortest path between startRoom and goalRoom.
   */
  static bfsNextStep(startRoom, goalRoom, rooms = MANOR_SPACES.map(s => s.name)) {
    const path = this.bfsShortestPath(startRoom, goalRoom, rooms);
    return path && path.length > 1 ? path[1] : null;
  }

  // --- TURN SNAPSHOTS, BIDIRECTIONAL TRACKING, EMERGENT MURDER & WEAPON HIDING ---

  /**
   * Returns a stable tracking key for any token ('npcId' for roster NPCs, 'player:<tokenId>' for PCs).
   * @param {TokenDocument|Token} tokenOrDoc
   * @returns {string}
   */
  static getActorKeyForToken(tokenOrDoc) {
    const doc = tokenOrDoc?.document || tokenOrDoc;
    const npcId = this.getNpcIdForToken(doc);
    if (npcId) return npcId;
    if (this.isPlayerToken(doc)) return `player:${doc?.id || doc?.name || 'pc'}`;
    return `token:${doc?.id || doc?.name || 'unknown'}`;
  }

  /**
   * Resolves a token's UI display color from its roster entry or token tint.
   * @param {TokenDocument} doc
   * @returns {string|null}
   */
  static #resolveTokenDisplayColor(doc) {
    const npcId = this.getNpcIdForToken(doc);
    const npc = npcId ? NPC_ROSTER.find(n => n.id === npcId) : null;
    if (npc?.tokenColor) return npc.tokenColor;
    const tint = doc?.texture?.tint;
    if (typeof tint === 'string' && tint.toLowerCase() !== '#ffffff') return tint;
    return this.isPlayerToken(doc) ? '#51cf66' : null;
  }

  /**
   * Builds a compact witness/observed-actor descriptor.
   */
  static #buildWitnessDescriptor(observerDoc, observerRoom, how = 'sightline') {
    return {
      actorKey: this.getActorKeyForToken(observerDoc),
      tokenId: observerDoc.id,
      name: observerDoc.name || 'Unknown',
      room: observerRoom,
      how,
      isPlayer: this.isPlayerToken(observerDoc)
    };
  }

  /**
   * Merges descriptor objects uniquely by tokenId/actorKey.
   */
  static #mergeDescriptors(existing = [], additions = []) {
    const map = new Map();
    for (const item of existing || []) {
      const key = item.tokenId || item.actorKey || item.name;
      map.set(key, { ...item });
    }
    for (const item of additions || []) {
      const key = item.tokenId || item.actorKey || item.name;
      const prev = map.get(key);
      if (!prev || (prev.how !== 'co_occupant' && item.how === 'co_occupant')) {
        map.set(key, { ...item });
      }
    }
    return Array.from(map.values());
  }

  /**
   * Revokes same-round provisional solo weapon visits for any NPCs who became co-occupied or seen during that round.
   */
  static #revokeProvisionalSoloVisitsForWitnessed(gmState, round, witnessedDocs = []) {
    if (!gmState || !Array.isArray(witnessedDocs) || witnessedDocs.length === 0) return;
    const revokeKeys = new Set();
    for (const doc of witnessedDocs) {
      const npcId = this.getNpcIdForToken(doc);
      if (npcId && npcId !== 'lord-hintz') revokeKeys.add(npcId);
    }
    if (revokeKeys.size === 0) return;

    if (Array.isArray(gmState.soloVisits)) {
      gmState.soloVisits = gmState.soloVisits.filter(
        v => !(v.round === round && v.provisionalManual === true && revokeKeys.has(v.npcId))
      );
    }
    if (Array.isArray(gmState.trackingEvents)) {
      for (const ev of gmState.trackingEvents) {
        if (ev.round === round && revokeKeys.has(ev.actorKey) && ev.isSoloWeaponVisit) {
          ev.isSoloWeaponVisit = false;
        }
      }
    }
  }

  /**
   * Marks Round 1 starting locations and initial mutual sightings when startMystery begins.
   */
  static #seedInitialTrackingEvents(gmState, scene = canvas?.scene) {
    if (!gmState || !scene) return;
    const round = this.getCurrentRound(gmState);
    gmState.trackingEvents = gmState.trackingEvents || [];
    gmState.turnLogs = gmState.turnLogs || [];

    for (const doc of this.getSceneTokenDocs(scene)) {
      if (!doc || doc.hidden) continue;
      const room = this.getRoomAt(doc, scene);
      const coOccupants = this.getTokensInRoom(room, doc.id, scene);
      const coIds = new Set(coOccupants.map(t => t.id));
      const visibleTokens = this.getVisibleTokensFor(doc, scene);
      const observedMap = new Map();
      for (const t of coOccupants) {
        observedMap.set(t.id, this.#buildWitnessDescriptor(t, room, 'co_occupant'));
      }
      for (const t of visibleTokens) {
        if (!observedMap.has(t.id)) {
          observedMap.set(t.id, this.#buildWitnessDescriptor(t, this.getRoomAt(t, scene), 'sightline'));
        }
      }
      const witnesses = Array.from(observedMap.values());
      const isNPC = !this.isPlayerToken(doc);
      const event = {
        id: foundry.utils.randomID(),
        timestamp: Date.now(),
        round,
        source: isNPC ? 'setup' : 'player',
        actorKey: this.getActorKeyForToken(doc),
        tokenId: doc.id,
        actorName: doc.name || 'Unknown',
        tokenColor: this.#resolveTokenDisplayColor(doc),
        isNPC,
        action: 'started',
        fromRoom: null,
        viaHallway: null,
        toRoom: room,
        isSoloWeaponVisit: false,
        destWitnesses: witnesses,
        transitWitnesses: [],
        observedActors: witnesses
      };
      gmState.trackingEvents.push(event);
      gmState.turnLogs.push({
        id: event.id,
        timestamp: event.timestamp,
        round,
        turn: 0,
        tokenId: doc.id,
        actorName: event.actorName,
        room,
        viaHallway: null,
        moveReason: `Started Round ${round} in ${room}`,
        visibleTokenNames: witnesses.map(w => w.name),
        coOccupantNames: Array.from(coIds).map(id => coOccupants.find(t => t.id === id)?.name).filter(Boolean),
        isNPC
      });
    }
  }

  /**
   * Appends tracking event + legacy turnLog summary, capping both at 2,500 entries.
   */
  static #pushTrackingAndTurnLog(gmState, event, moveReason = '') {
    gmState.trackingEvents = gmState.trackingEvents || [];
    gmState.turnLogs = gmState.turnLogs || [];

    gmState.trackingEvents.push(event);
    if (gmState.trackingEvents.length > 2500) {
      gmState.trackingEvents.splice(0, gmState.trackingEvents.length - 2500);
    }

    gmState.turnLogs.push({
      id: event.id,
      timestamp: event.timestamp,
      round: event.round,
      turn: game?.combat?.turn || 0,
      tokenId: event.tokenId,
      actorName: event.actorName,
      room: event.toRoom,
      viaHallway: event.viaHallway,
      moveReason:
        moveReason ||
        (event.action === 'entered'
          ? `Entered ${event.toRoom}${event.fromRoom ? ` from ${event.fromRoom}` : ''}${event.source === 'gm_manual' ? ' (GM Manual)' : ''}`
          : `${event.action === 'started' ? 'Started' : 'Lingered'} in ${event.toRoom}`),
      visibleTokenNames: (event.observedActors || []).map(w => w.name),
      coOccupantNames: (event.destWitnesses || []).filter(w => w.how === 'co_occupant').map(w => w.name),
      isNPC: event.isNPC
    });
    if (gmState.turnLogs.length > 2500) {
      gmState.turnLogs.splice(0, gmState.turnLogs.length - 2500);
    }
  }

  /**
   * Records a turn or movement snapshot (with same-room nudge debouncing & bidirectional witness logging)
   * and updates redacted player witness logs.
   * @param {Combatant|TokenDocument} entity
   * @param {Object} [options]
   * @param {'auto'|'manual'} [options.source='manual']
   * @returns {Promise<Object|null>}
   */
  static async recordTurnSnapshot(entity, { source = 'manual' } = {}) {
    if (!game.user.isGM || !canvas?.ready) return null;

    return this._enqueue(async () => {
      const tokenDoc = entity?.token || entity;
      if (!tokenDoc || tokenDoc.hidden) return null;

      const gmState = await this.getGMState();
      const scene = tokenDoc.parent || canvas?.scene;
      const currentRoom = this.getRoomAt(tokenDoc, scene);
      gmState.lastRoundRooms = gmState.lastRoundRooms || {};
      const prevRoom = gmState.lastRoundRooms[tokenDoc.id] ?? null;
      gmState.lastRoundRooms[tokenDoc.id] = currentRoom;

      const isActivePhase =
        gmState.phase === HINTZ_MANOR.PHASES.PRE_MURDER ||
        gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING ||
        gmState.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED;
      if (!isActivePhase) {
        await this.saveGMState(gmState);
        return null;
      }

      const round = this.getCurrentRound(gmState);
      const coOccupants = this.getTokensInRoom(currentRoom, tokenDoc.id, scene);
      const coIds = new Set(coOccupants.map(t => t.id));
      const visibleTokens = this.getVisibleTokensFor(tokenDoc, scene);
      const isNPC = !this.isPlayerToken(tokenDoc);

      const observerMap = new Map();
      const allObserverDocs = [];
      for (const t of coOccupants) {
        observerMap.set(t.id, this.#buildWitnessDescriptor(t, currentRoom, 'co_occupant'));
        allObserverDocs.push(t);
      }
      for (const t of visibleTokens) {
        if (!observerMap.has(t.id)) {
          observerMap.set(t.id, this.#buildWitnessDescriptor(t, this.getRoomAt(t, scene), 'sightline'));
          allObserverDocs.push(t);
        }
      }
      const witnesses = Array.from(observerMap.values());

      if (allObserverDocs.length > 0) {
        this.#revokeProvisionalSoloVisitsForWitnessed(gmState, round, [tokenDoc, ...allObserverDocs]);
      }

      const eventSource = !isNPC ? 'player' : (source === 'auto' ? 'auto' : 'gm_manual');
      gmState.trackingEvents = gmState.trackingEvents || [];
      gmState.turnLogs = gmState.turnLogs || [];

      // Same-room grid nudge debounce: merge newly opened sightlines into the existing round event
      let latestSameRoom = null;
      if (prevRoom === currentRoom) {
        for (let i = gmState.trackingEvents.length - 1; i >= 0; i--) {
          const ev = gmState.trackingEvents[i];
          if (ev.tokenId === tokenDoc.id && ev.round === round && ev.toRoom === currentRoom) {
            latestSameRoom = ev;
            break;
          }
        }
      }

      let recordedEvent;
      if (latestSameRoom) {
        latestSameRoom.timestamp = Date.now();
        latestSameRoom.destWitnesses = this.#mergeDescriptors(latestSameRoom.destWitnesses, witnesses);
        latestSameRoom.observedActors = this.#mergeDescriptors(latestSameRoom.observedActors, witnesses);
        const matchingLog = gmState.turnLogs.find(l => l.id === latestSameRoom.id);
        if (matchingLog) {
          matchingLog.visibleTokenNames = latestSameRoom.observedActors.map(w => w.name);
          matchingLog.coOccupantNames = latestSameRoom.destWitnesses.filter(w => w.how === 'co_occupant').map(w => w.name);
        }
        recordedEvent = latestSameRoom;
      } else {
        const action = prevRoom && prevRoom !== currentRoom ? 'entered' : 'lingered';
        recordedEvent = {
          id: foundry.utils.randomID(),
          timestamp: Date.now(),
          round,
          source: eventSource,
          actorKey: this.getActorKeyForToken(tokenDoc),
          tokenId: tokenDoc.id,
          actorName: tokenDoc.name || 'Unknown',
          tokenColor: this.#resolveTokenDisplayColor(tokenDoc),
          isNPC,
          action,
          fromRoom: prevRoom,
          viaHallway: null,
          toRoom: currentRoom,
          isSoloWeaponVisit: false,
          destWitnesses: witnesses,
          transitWitnesses: [],
          observedActors: witnesses
        };
        this.#pushTrackingAndTurnLog(gmState, recordedEvent);
      }

      await this.saveGMState(gmState);

      const witnessedByPlayer =
        !isNPC ||
        coOccupants.some(t => this.isPlayerToken(t)) ||
        visibleTokens.some(t => this.isPlayerToken(t));

      if (witnessedByPlayer && !latestSameRoom) {
        const publicState = this.getPublicState();
        const witnessLogs = publicState.playerWitnessLogs || [];
        witnessLogs.push({
          round,
          actorName: recordedEvent.actorName,
          room: currentRoom,
          witnesses: witnesses.map(w => w.name).join(', ') || 'None in sight'
        });
        if (witnessLogs.length > 250) witnessLogs.splice(0, witnessLogs.length - 250);
        publicState.playerWitnessLogs = witnessLogs;
        await this.savePublicState(publicState);
      }

      return recordedEvent;
    });
  }

  /**
   * Advances the mystery round manually without running Foundry Combat or AI NPC movement.
   * Finalizes any prior-round provisional solo weapon visits and opens a clean new round for manual tracking.
   * @returns {Promise<{round: number}>}
   */
  static async advanceManualRound() {
    if (!game.user?.isGM) return { round: 0 };

    return this._enqueue(async () => {
      const gmState = await this.getGMState();
      const nextRound = this.getCurrentRound(gmState) + 1;
      gmState.manorRound = nextRound;

      for (const v of gmState.soloVisits || []) {
        if (v.provisionalManual) delete v.provisionalManual;
      }

      const manorScene = canvas?.scene || this.#findManorScene();
      if (manorScene) {
        gmState.lastRoundRooms = this.#captureSceneTokenRooms(manorScene);
      }

      await this.saveGMState(gmState);
      await this.#evaluateTurnEventsInternal(gmState, { source: 'manual' });
      return { round: nextRound };
    });
  }

  /**
   * Core emergent Clue evaluator:
   * - source: 'auto' (executeNPCRound) commits emergent murder automatically when conditions hold.
   * - source: 'manual' (manual GM/player drag or manual round) NEVER auto-commits murder; instead
   *   raises a non-modal GM Murder Opportunity prompt & banner with weapon choice.
   * @param {Object} [options]
   * @param {'auto'|'manual'} [options.source='manual']
   */
  static async evaluateTurnEvents({ source = 'manual' } = {}) {
    if (!game.user.isGM || !canvas?.ready) return null;

    return this._enqueue(async () => {
      const gmState = await this.getGMState();
      return await this.#evaluateTurnEventsInternal(gmState, { source });
    });
  }

  /**
   * Evaluates whether Lord Hintz is currently exposed to an eligible emergent murder opportunity.
   */
  static #detectMurderOpportunity(gmState, round, activeSet, spaceLookup, adjMap) {
    const hintzToken = this.findTokenForNPC('lord-hintz', 'Lord Reginald Hintz');
    const hintzDoc = hintzToken?.document || hintzToken;
    if (!hintzDoc || hintzDoc.hidden) return null;

    const hintzRoom = this.getRoomAt(hintzDoc);
    // Bathrooms, transit halls, Coat Check Back Room, and Corridor are never valid murder rooms
    if (!spaceLookup.get(hintzRoom)?.weaponEligible) return null;

    const roomOccupants = this.getTokensInRoom(hintzRoom, hintzDoc.id).filter(
      t => !this.isPlayerToken(t)
    );
    const allInRoom = this.getTokensInRoom(hintzRoom, hintzDoc.id);
    if (allInRoom.length !== 1 || roomOccupants.length !== 1) return null;

    const candidateToken = roomOccupants[0];
    const candidateId = this.getNpcIdForToken(candidateToken);
    const isEligibleNpc =
      candidateId &&
      candidateId !== 'lord-hintz' &&
      (activeSet.size === 0 || activeSet.has(candidateId));
    if (!isEligibleNpc) return null;

    const sightWitnesses = new Set([
      ...this.getVisibleTokensFor(candidateToken).map(t => t.id),
      ...this.getVisibleTokensFor(hintzDoc).map(t => t.id)
    ]);
    sightWitnesses.delete(candidateToken.id);
    sightWitnesses.delete(hintzDoc.id);
    if (sightWitnesses.size > 0) return null;

    const adjoiningSpaces = adjMap.get(hintzRoom) || new Set();
    const nearbyTokens = this.getSceneTokenDocs(canvas.scene).filter(t => {
      if (t.id === candidateToken.id || t.id === hintzDoc.id || t.hidden) return false;
      return adjoiningSpaces.has(this.getRoomAt(t));
    });
    if (nearbyTokens.length > 0) return null;

    const priorRooms = new Set(
      (gmState.soloVisits || [])
        .filter(v => v.npcId === candidateId && (v.round < round || v.room !== hintzRoom))
        .map(v => v.room)
    );

    const candidateWeapons = [];
    for (const rName of priorRooms) {
      for (const item of gmState.roomItems?.[rName] || []) {
        if (item.status === 'available') {
          candidateWeapons.push({ id: item.id, name: item.name, room: rName });
        }
      }
    }
    if (candidateWeapons.length === 0) return null;

    const motiveInfo = gmState.motives?.[candidateId] || { motive: 'Hidden Grudge', secret: '' };
    return {
      key: `${round}:${candidateId}:${hintzRoom}`,
      killerId: candidateId,
      killerName: candidateToken.name,
      victimId: 'lord-hintz',
      victimName: hintzDoc.name,
      murderRoom: hintzRoom,
      round,
      motive: motiveInfo.motive,
      motiveSecret: motiveInfo.secret || '',
      candidateWeapons
    };
  }

  /**
   * Commits a verified murder opportunity into gmState.solution and whispers the GM Secret alert.
   */
  static async #commitMurderSolution(gmState, opportunity, chosenWeaponSpec = null) {
    const pool = opportunity?.candidateWeapons || [];
    if (pool.length === 0) return null;

    const picked = chosenWeaponSpec || pool[Math.floor(Math.random() * pool.length)];
    const liveItem = (gmState.roomItems?.[picked.room] || []).find(
      it => it.id === picked.id && it.status === 'available'
    );
    if (!liveItem) return null;

    liveItem.status = 'taken_for_murder';

    const solution = {
      killerId: opportunity.killerId,
      killerName: opportunity.killerName,
      victimId: opportunity.victimId,
      victimName: opportunity.victimName,
      weapon: liveItem.name,
      originRoom: picked.room,
      murderRoom: opportunity.murderRoom,
      murderRound: opportunity.round,
      hiddenRoom: null,
      hiddenRound: null,
      bodyDiscovered: false,
      killerDetourUsed: false,
      motive: opportunity.motive || 'Hidden Grudge'
    };

    gmState.phase = HINTZ_MANOR.PHASES.WEAPON_HIDING;
    gmState.solution = solution;
    gmState.pendingMurderOpportunity = null;
    gmState.dismissedMurderKey = null;
    await this.saveGMState(gmState);

    Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);

    try {
      const hintzToken = this.findTokenForNPC('lord-hintz', 'Lord Reginald Hintz');
      const hintzDoc = hintzToken?.document || hintzToken;
      const hintzActor = hintzDoc?.actor || (hintzDoc?.actorId ? game.actors?.get?.(hintzDoc.actorId) : null);
      await hintzActor?.toggleStatusEffect?.('dead', { active: true, overlay: true });
    } catch (err) {
      console.warn(`${HINTZ_MANOR.TITLE} | Could not toggle dead overlay:`, err);
    }

    const gmIds = game.users.filter(u => u.isGM).map(u => u.id);
    await ChatMessage.create({
      whisper: gmIds,
      speaker: { alias: `${HINTZ_MANOR.TITLE} (GM Secret)` },
      content: `<div class="hm-chat-alert"><strong><i class="fa-solid fa-mask"></i> [GM SECRET] Emergent Murder Committed!</strong><br/><strong>Killer:</strong> ${solution.killerName} (<em>${solution.motive}</em>)<br/><strong>Weapon:</strong> ${solution.weapon} (retroactively taken from <strong>${solution.originRoom}</strong>)<br/><strong>Crime Scene:</strong> ${solution.murderRoom} (Round ${solution.murderRound})<br/><em>Next turn, ${solution.killerName} will seek an empty room or bathroom to hide the ${solution.weapon} when unseen.</em></div>`
    });

    return solution;
  }

  /**
   * GM confirmation for a pending manual-move Murder Opportunity. Re-validates live token isolation first.
   * @param {Object} [options]
   * @param {string} [options.itemId='random']
   * @returns {Promise<Object|null>}
   */
  static async confirmPendingMurder({ itemId = 'random' } = {}) {
    if (!game.user?.isGM) return null;

    return this._enqueue(async () => {
      const gmState = await this.getGMState();
      if (gmState.phase !== HINTZ_MANOR.PHASES.PRE_MURDER || gmState.solution) {
        gmState.pendingMurderOpportunity = null;
        await this.saveGMState(gmState);
        Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);
        return null;
      }

      const round = this.getCurrentRound(gmState);
      const activeSet = new Set(gmState.activeNpcIds || []);
      const spaceLookup = new Map(MANOR_SPACES.map(s => [s.name, s]));
      const adjMap = this.buildAdjacencyMap();
      const liveOpportunity = this.#detectMurderOpportunity(gmState, round, activeSet, spaceLookup, adjMap);

      if (!liveOpportunity) {
        gmState.pendingMurderOpportunity = null;
        await this.saveGMState(gmState);
        Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);
        ui.notifications?.warn?.(
          `${HINTZ_MANOR.TITLE}: Murder opportunity is no longer valid (a witness arrived or tokens moved).`
        );
        return null;
      }

      const chosen =
        itemId && itemId !== 'random'
          ? liveOpportunity.candidateWeapons.find(cw => cw.id === itemId) || null
          : null;
      return await this.#commitMurderSolution(gmState, liveOpportunity, chosen);
    });
  }

  /**
   * Dismisses the current manual Murder Opportunity notification without committing a murder.
   */
  static async dismissPendingMurder() {
    if (!game.user?.isGM) return;

    await this._enqueue(async () => {
      const gmState = await this.getGMState();
      if (gmState.pendingMurderOpportunity?.key) {
        gmState.dismissedMurderKey = gmState.pendingMurderOpportunity.key;
      }
      gmState.pendingMurderOpportunity = null;
      await this.saveGMState(gmState);
    });

    Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);
  }

  static async #evaluateTurnEventsInternal(gmState, { source = 'manual' } = {}) {
    const phase = gmState.phase;
    if (phase === HINTZ_MANOR.PHASES.SETUP || phase === HINTZ_MANOR.PHASES.SOLVED) return null;

    const round = this.getCurrentRound(gmState);
    const activeSet = new Set(gmState.activeNpcIds || []);
    const spaceLookup = new Map(MANOR_SPACES.map(s => [s.name, s]));
    const adjMap = this.buildAdjacencyMap();

    // 1. Track solo unseen visits in weapon-eligible Clue rooms (excludes Bathrooms & inaccessible areas)
    gmState.soloVisits = gmState.soloVisits || [];
    gmState.trackingEvents = gmState.trackingEvents || [];
    for (const doc of this.getSceneTokenDocs(canvas.scene)) {
      if (doc.hidden || this.isPlayerToken(doc)) continue;
      const npcId = this.getNpcIdForToken(doc);
      if (!npcId || npcId === 'lord-hintz') continue;
      if (activeSet.size > 0 && !activeSet.has(npcId)) continue;

      const room = this.getRoomAt(doc);
      if (!spaceLookup.get(room)?.weaponEligible) continue;

      const coOccupants = this.getTokensInRoom(room, doc.id);
      if (coOccupants.length > 0) continue;

      const seen = this.getVisibleTokensFor(doc);
      if (seen.length > 0) continue;

      const alreadyLogged = gmState.soloVisits.some(
        v => v.npcId === npcId && v.room === room && v.round === round
      );
      if (!alreadyLogged) {
        const entry = {
          npcId,
          npcName: doc.name,
          room,
          round,
          timestamp: Date.now()
        };
        if (source === 'manual') {
          entry.provisionalManual = true;
        }
        gmState.soloVisits.push(entry);

        for (let i = gmState.trackingEvents.length - 1; i >= 0; i--) {
          const ev = gmState.trackingEvents[i];
          if (ev.tokenId === doc.id && ev.round === round && ev.toRoom === room) {
            ev.isSoloWeaponVisit = true;
            break;
          }
        }
      }
    }

    // 2. PRE_MURDER: Evaluate emergent murder opportunity
    if (phase === HINTZ_MANOR.PHASES.PRE_MURDER) {
      const opportunity = this.#detectMurderOpportunity(gmState, round, activeSet, spaceLookup, adjMap);

      if (!opportunity) {
        if (gmState.pendingMurderOpportunity) {
          gmState.pendingMurderOpportunity = null;
          await this.saveGMState(gmState);
          Hooks?.callAll?.('hintzManorMurderOpportunityChanged', null);
        }
      } else if (source === 'auto' && this.isAutoCommitMurderEnabled()) {
        return await this.#commitMurderSolution(gmState, opportunity, null);
      } else {
        opportunity.triggerSource = source;
        const prevKey = gmState.pendingMurderOpportunity?.key;
        gmState.pendingMurderOpportunity = opportunity;
        await this.saveGMState(gmState);

        if (opportunity.key !== prevKey && gmState.dismissedMurderKey !== opportunity.key) {
          ui.notifications?.info?.(
            `🗡️ ${HINTZ_MANOR.TITLE}: Murder Opportunity! ${opportunity.killerName} is alone & unseen with ${opportunity.victimName} in ${opportunity.murderRoom}.`
          );
          Hooks?.callAll?.('hintzManorMurderOpportunity', opportunity);
        } else {
          Hooks?.callAll?.('hintzManorMurderOpportunityChanged', opportunity);
        }
        return null;
      }
    }

    // 3. WEAPON_HIDING (and post-discovery detour): Killer hides the weapon when alone & unseen
    // Note: hidingEligible includes Bathrooms as well as all 37 Clue rooms
    if (
      (gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING || gmState.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED) &&
      gmState.solution &&
      !gmState.solution.hiddenRoom
    ) {
      const sol = gmState.solution;
      const killerToken = this.findTokenForNPC(sol.killerId, sol.killerName);
      const killerDoc = killerToken?.document || killerToken;
      if (round > sol.murderRound || (killerDoc && this.getRoomAt(killerDoc) !== sol.murderRoom)) {
        if (killerDoc && !killerDoc.hidden) {
          const room = this.getRoomAt(killerDoc);
          const roomSpec = spaceLookup.get(room);
          if (room !== sol.murderRoom && roomSpec?.hidingEligible && !roomSpec.inaccessibleDuringPlay) {
            const coOcc = this.getTokensInRoom(room, killerDoc.id);
            const seen = this.getVisibleTokensFor(killerDoc);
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

    const notebookShown = this.isPlayerNotebookEnabled();
    const guidanceHtml = notebookShown
      ? `<p>Trace NPC movements, search rooms for missing or hidden items, and submit your formal accusation via your <em>Detective Notebook</em>.</p>`
      : `<p>Trace NPC movements, search rooms for missing or hidden items, and piece together who committed the crime, with what weapon, from which room, and where!</p>`;

    await ChatMessage.create({
      speaker: { alias: HINTZ_MANOR.TITLE },
      content: `<div class="hm-chat-alert"><h3><i class="fa-solid fa-skull"></i> Body Discovered in the ${sol.murderRoom}!</h3><p><strong>${sol.victimName}</strong> has been found slain in the <strong>${sol.murderRoom}</strong> (occurred Round ${sol.murderRound})!</p>${guidanceHtml}</div>`
    });

    if (!notebookShown) {
      const gmIds = (game.users || []).filter(u => u.isGM).map(u => u.id);
      if (gmIds.length > 0) {
        await ChatMessage.create({
          whisper: gmIds,
          speaker: { alias: `${HINTZ_MANOR.TITLE} (GM Tip)` },
          content: `<div class="hm-chat-alibi"><strong><i class="fa-solid fa-book-skull"></i> [GM Tip]</strong> The <em>Detective Notebook</em> is still hidden from players. Check <strong>Reveal Detective Notebook to Players</strong> in the GM Control Center whenever you are ready to unlock it.</div>`
        });
      }
    }
  }

  // --- BATCH MANOR PHASE & ROLE-AWARE NPC MOVEMENT PLANNING ---

  /**
   * Returns 'ally', 'rival', or null for two NPC names under the current Mystery Matrix.
   * @param {string} nameA
   * @param {string} nameB
   * @param {Object} gmState
   * @returns {'ally'|'rival'|null}
   */
  static getRelationship(nameA, nameB, gmState) {
    if (!nameA || !nameB || nameA === nameB || !gmState) return null;
    const matchPair = (list) => (list || []).some(
      p => (p.char1 === nameA && p.char2 === nameB) || (p.char1 === nameB && p.char2 === nameA)
    );
    if (matchPair(gmState.alliances)) return 'ally';
    if (matchPair(gmState.rivalries)) return 'rival';
    return null;
  }

  /**
   * Returns rectangle shapes on the active scene (Region shapes first, else MANOR_SPACES + padding offset).
   * @param {string} roomName
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Array<{x:number,y:number,width:number,height:number}>}
   */
  static getRoomShapesOnScene(roomName, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const regions = activeScene?.regions;
    const region = typeof regions?.find === 'function'
      ? regions.find(r => r.name === roomName)
      : Array.from(regions || []).find(r => r.name === roomName);

    if (region?.shapes?.length) {
      const rects = Array.from(region.shapes).filter(
        s => typeof s.x === 'number' && typeof s.width === 'number'
      );
      if (rects.length > 0) {
        return rects.map(s => ({ x: s.x, y: s.y, width: s.width, height: s.height }));
      }
    }

    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
    const space = MANOR_SPACES.find(s => s.name === roomName);
    return (space?.shapes || []).map(s => ({
      x: s.x + ox,
      y: s.y + oy,
      width: s.width,
      height: s.height
    }));
  }

  /**
   * Returns rectangle shapes valid for NPC standing placement (curated npcZones if defined, else scene shapes).
   * @param {string} roomName
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Array<{x:number,y:number,width:number,height:number}>}
   */
  static getNpcPlacementShapesOnScene(roomName, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const space = MANOR_SPACES.find(s => s.name === roomName);
    if (Array.isArray(space?.npcZones) && space.npcZones.length > 0) {
      const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
      return space.npcZones.map(s => ({
        x: s.x + ox,
        y: s.y + oy,
        width: s.width,
        height: s.height
      }));
    }
    return this.getRoomShapesOnScene(roomName, activeScene);
  }

  /**
   * Estimates Euclidean grid distance from a canvas point/elevation to the nearest edge of targetRoomName,
   * adding +2 squares per 10ft floor level change for stairs.
   * @param {{x:number,y:number}} fromPoint
   * @param {number} fromElev
   * @param {string} targetRoomName
   * @param {Scene} [scene=canvas?.scene]
   * @returns {number}
   */
  static estimateMoveSquares(fromPoint, fromElev, targetRoomName, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const shapes = this.getRoomShapesOnScene(targetRoomName, activeScene);
    const targetSpace = MANOR_SPACES.find(s => s.name === targetRoomName);
    const targetElev = targetSpace?.elevation ?? fromElev ?? 0;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;

    if (shapes.length === 0 || !fromPoint) return Infinity;
    let minDistPx = Infinity;
    for (const rect of shapes) {
      const cx = Math.max(rect.x, Math.min(fromPoint.x, rect.x + rect.width));
      const cy = Math.max(rect.y, Math.min(fromPoint.y, rect.y + rect.height));
      const d = Math.hypot(fromPoint.x - cx, fromPoint.y - cy);
      if (d < minDistPx) minDistPx = d;
    }
    const stairPenaltySquares = (Math.abs(targetElev - (fromElev ?? 0)) / 10) * 2;
    return minDistPx / gridSize + stairPenaltySquares;
  }

  /**
   * Returns true if an NPC is allowed to enter/target roomName via automated movement.
   * Coat Check Back Room is always inaccessible to NPC AI; Bathrooms are only entered during killer weapon-hiding.
   * @param {string} roomName
   * @param {Object} [options]
   * @param {boolean} [options.allowBathrooms=false]
   * @returns {boolean}
   */
  static isSpaceAccessibleToNPC(roomName, { allowBathrooms = false } = {}) {
    const space = MANOR_SPACES.find(s => s.name === roomName);
    if (!space || space.inaccessibleDuringPlay) return false;
    if (space.isBathroom && !allowBathrooms) return false;
    return true;
  }

  /**
   * Resolves the nearest valid Manor Space on the token's current floor elevation.
   * Prevents displaced or off-region tokens from falling back across all 4 floors.
   * @param {TokenDocument|Token} tokenDoc
   * @param {Scene} [scene=canvas?.scene]
   * @param {Object} [options]
   * @param {boolean} [options.allowBathrooms=false]
   * @returns {string}
   */
  static getNearestSpaceOnFloor(tokenDoc, scene = canvas?.scene, { allowBathrooms = false } = {}) {
    const doc = tokenDoc?.document || tokenDoc;
    const activeScene = scene || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const elev = doc?.elevation ?? 0;
    const cx = (doc?.x ?? 0) + ((doc?.width || 1) * gridSize) / 2;
    const cy = (doc?.y ?? 0) + ((doc?.height || 1) * gridSize) / 2;
    const floorKey = MANOR_FLOORS.find(f => elev >= f.bottom && elev < f.top)?.key;
    const candidates = (floorKey
      ? MANOR_SPACES.filter(s => s.floorKey === floorKey)
      : MANOR_SPACES
    ).filter(s => this.isSpaceAccessibleToNPC(s.name, { allowBathrooms }));

    let bestName = candidates[0]?.name || 'Central Hall 1F';
    let bestDist = Infinity;
    for (const space of candidates) {
      const shapes = this.getRoomShapesOnScene(space.name, activeScene);
      for (const rect of shapes) {
        const px = Math.max(rect.x, Math.min(cx, rect.x + rect.width));
        const py = Math.max(rect.y, Math.min(cy, rect.y + rect.height));
        const d = Math.hypot(cx - px, cy - py);
        if (d < bestDist) {
          bestDist = d;
          bestName = space.name;
        }
      }
    }
    return bestName;
  }

  /**
   * Computes valid single-round legal moves from a named room (1-hop ROOM_GRAPH + 2-hop TRANSIT_PASS_GRAPH),
   * excluding Bathrooms (unless allowBathrooms) and inaccessible spaces.
   * @param {string} roomName
   * @param {Map<string, Set<string>>} [adjMap]
   * @param {Object} [options]
   * @param {boolean} [options.allowBathrooms=false]
   * @returns {Array<{room: string, viaHallway: string|null}>}
   */
  static getLegalMovesFromRoom(roomName, adjMap = this.buildAdjacencyMap(), { allowBathrooms = false } = {}) {
    const direct = Array.from(adjMap.get(roomName) || []).filter(r =>
      this.isSpaceAccessibleToNPC(r, { allowBathrooms })
    );
    const options = direct.map(room => ({ room, viaHallway: null }));
    const seenRooms = new Set([roomName, ...direct]);

    for (const [hallway, passMap] of Object.entries(TRANSIT_PASS_GRAPH)) {
      if (!adjMap.get(roomName)?.has(hallway)) continue;
      if (!this.isSpaceAccessibleToNPC(hallway, { allowBathrooms })) continue;
      for (const hop2 of passMap[roomName] || []) {
        if (seenRooms.has(hop2)) continue;
        if (!adjMap.get(hallway)?.has(hop2)) continue;
        if (!this.isSpaceAccessibleToNPC(hop2, { allowBathrooms })) continue;
        seenRooms.add(hop2);
        options.push({ room: hop2, viaHallway: hallway });
      }
    }

    return options;
  }

  /**
   * Computes shortest path costs in legal movement rounds from every room to goalRoom via Dijkstra.
   * When favorHalls is true, passing into intermediate non-transit rooms incurs cost 1.6 vs 1.0 for halls.
   * @param {string} goalRoom
   * @param {Object} [options]
   * @param {boolean} [options.favorHalls=false]
   * @param {boolean} [options.allowBathrooms=false]
   * @param {Map<string, Set<string>>} [adjMap]
   * @returns {Map<string, number>}
   */
  static computeMoveDistancesToGoal(goalRoom, { favorHalls = false, allowBathrooms = false } = {}, adjMap = this.buildAdjacencyMap()) {
    const distMap = new Map();
    if (!goalRoom || !adjMap.has(goalRoom)) return distMap;

    const reverseEdges = new Map();
    for (const room of adjMap.keys()) {
      reverseEdges.set(room, []);
    }
    for (const room of adjMap.keys()) {
      for (const opt of this.getLegalMovesFromRoom(room, adjMap, { allowBathrooms })) {
        const stepCost = !favorHalls || opt.room === goalRoom || TRANSIT_SPACES.includes(opt.room) ? 1.0 : 1.6;
        if (!reverseEdges.has(opt.room)) reverseEdges.set(opt.room, []);
        reverseEdges.get(opt.room).push({ from: room, cost: stepCost });
      }
    }

    distMap.set(goalRoom, 0);
    const queue = [{ node: goalRoom, d: 0 }];
    while (queue.length > 0) {
      queue.sort((a, b) => a.d - b.d);
      const { node: v, d } = queue.shift();
      if (d > (distMap.get(v) ?? Infinity)) continue;
      for (const edge of reverseEdges.get(v) || []) {
        const nd = d + edge.cost;
        if (nd < (distMap.get(edge.from) ?? Infinity)) {
          distMap.set(edge.from, nd);
          queue.push({ node: edge.from, d: nd });
        }
      }
    }

    return distMap;
  }

  /**
   * Computes valid single-round destinations: all 1-hop ROOM_GRAPH neighbors plus explicit
   * same-floor 2-hop pass-through routes defined in TRANSIT_PASS_GRAPH.
   * @param {TokenDocument|Token} tokenDoc
   * @param {string} currentRoom
   * @param {Map<string, Set<string>>} adjMap
   * @param {Scene} [scene=canvas?.scene]
   * @param {Object} [options]
   * @param {boolean} [options.allowBathrooms=false]
   * @returns {Array<{room: string, viaHallway: string|null}>}
   */
  static getReachableMoves(tokenDoc, currentRoom, adjMap = this.buildAdjacencyMap(), scene = canvas?.scene, { allowBathrooms = false } = {}) {
    const doc = tokenDoc?.document || tokenDoc;
    const activeScene = scene || canvas?.scene;

    // Off-region tokens ('Corridor' / 'Unknown') recover cleanly to the nearest accessible space on their floor
    if (!adjMap.has(currentRoom)) {
      const nearest = this.getNearestSpaceOnFloor(doc, activeScene, { allowBathrooms });
      const nearestFloor = MANOR_SPACES.find(s => s.name === nearest)?.floorKey;
      const recoverOptions = [{ room: nearest, viaHallway: null }];
      for (const neighbor of adjMap.get(nearest) || []) {
        if (!this.isSpaceAccessibleToNPC(neighbor, { allowBathrooms })) continue;
        const nFloor = MANOR_SPACES.find(s => s.name === neighbor)?.floorKey;
        if (!nearestFloor || nFloor === nearestFloor) {
          recoverOptions.push({ room: neighbor, viaHallway: null });
        }
      }
      return recoverOptions;
    }

    const options = this.getLegalMovesFromRoom(currentRoom, adjMap, { allowBathrooms });
    if (options.length === 0) {
      const nearest = this.getNearestSpaceOnFloor(doc, activeScene, { allowBathrooms });
      options.push({ room: nearest, viaHallway: null });
    }

    return options;
  }

  /**
   * Scores a candidate space based on NPC role (Host / Guest / Staff), transit pass-through preference,
   * and bathroom/bedroom/outdoor dampening.
   * @param {Object} npc
   * @param {string} roomName
   * @param {string} currentRoom
   * @param {number} [consecutiveRoundsInRoom=1]
   * @returns {number}
   */
  static getRoleRoomWeight(npc, roomName, currentRoom, consecutiveRoundsInRoom = 1) {
    const category = npc?.category === 'Host' ? 'Host' : npc?.category === 'Staff' ? 'Staff' : 'Guest';
    const prefs = ROLE_ROOM_PREFERENCES[category] || ROLE_ROOM_PREFERENCES.Guest;
    const isTransit = TRANSIT_SPACES.includes(roomName);
    const isLowTraffic = LOW_TRAFFIC_SPACES.includes(roomName);
    const isBedroom = Boolean(MANOR_SPACES.find(s => s.name === roomName)?.bedroomGroup);

    if (roomName === currentRoom) {
      if (isTransit) return 0.04;
      if (roomName === 'Garden' && !npc?.preferredRooms?.includes('Garden')) {
        return consecutiveRoundsInRoom >= 2 ? 0.02 : 0.06;
      }
      if (isLowTraffic || isBedroom) return 0.02;
      if (consecutiveRoundsInRoom >= 2) return 0.02;
      return 0.07;
    }

    let weight = 0.6;
    if (npc?.preferredRooms?.includes(roomName)) weight = 2.2;
    else if (prefs.preferred.includes(roomName)) weight = 2.0;
    else if (prefs.secondary.includes(roomName)) weight = 1.0;
    else if (prefs.avoided.includes(roomName)) weight = 0.08;

    if (isTransit) weight *= category === 'Staff' ? 0.55 : 0.35;
    if (isLowTraffic) weight *= 0.2;
    else if (isBedroom) weight *= category === 'Guest' && roomName.startsWith('Guest Room') ? 0.35 : 0.15;

    return weight;
  }

  /**
   * Plans the next round destination for a single NPC token using role routines, 2-hop hallway transit,
   * relationship co-travel/avoidance, and phase objectives (purely organic during PRE_MURDER).
   * @param {TokenDocument} tokenDoc
   * @param {Object} gmState
   * @param {Scene} [scene=canvas?.scene]
   * @param {Object} [options]
   * @param {number} [options.currentRound]
   * @returns {Promise<{suggestedRoom: string, viaHallway: string|null, pathReason: string, moved: boolean}>}
   */
  static async planNPCMovement(tokenDoc, gmState, scene = canvas?.scene, options = {}) {
    const doc = tokenDoc?.document || tokenDoc;
    const npcId = this.getNpcIdForToken(doc);
    const npc = NPC_ROSTER.find(n => n.id === npcId) || { id: npcId, name: doc?.name || 'NPC', category: 'Guest' };
    const currentRoom = this.getRoomAt(doc, scene);

    // Dead victim never moves
    if (npcId === 'lord-hintz' && gmState?.solution) {
      return { suggestedRoom: currentRoom, viaHallway: null, pathReason: 'Victim slain', moved: false };
    }

    // Displaced tokens off-region step cleanly back into the nearest space on their floor
    if (currentRoom === 'Corridor' || currentRoom === 'Unknown') {
      const nearest = this.getNearestSpaceOnFloor(doc, scene);
      return {
        suggestedRoom: nearest,
        viaHallway: null,
        pathReason: `Returning to nearest room (${nearest})`,
        moved: false
      };
    }

    const allRooms = MANOR_SPACES.map(s => s.name);
    const adjMap = this.buildAdjacencyMap(allRooms);
    const reachableOptions = this.getReachableMoves(doc, currentRoom, adjMap, scene, { allowBathrooms: false });
    const optionByRoom = new Map(reachableOptions.map(o => [o.room, o]));
    const sol = gmState?.solution;
    const isHidingKiller = Boolean(sol && !sol.hiddenRoom && npcId === sol.killerId);
    const hidingOptions = isHidingKiller
      ? this.getReachableMoves(doc, currentRoom, adjMap, scene, { allowBathrooms: true })
      : reachableOptions;
    const hidingOptionByRoom = new Map(hidingOptions.map(o => [o.room, o]));

    const readSetting = (key, fallback) => {
      try {
        return game?.settings?.get ? (game.settings.get(HINTZ_MANOR.ID, key) ?? fallback) : fallback;
      } catch {
        return fallback;
      }
    };

    const coTravelProb = readSetting(HINTZ_MANOR.SETTINGS.CO_TRAVEL_PROBABILITY, HINTZ_MANOR.DEFAULTS.CO_TRAVEL_PROBABILITY);
    const allyCoTravelProb = HINTZ_MANOR.DEFAULTS.ALLY_CO_TRAVEL_PROBABILITY ?? 0.4;
    const noveltyWeight = readSetting(HINTZ_MANOR.SETTINGS.NOVELTY_WEIGHT, HINTZ_MANOR.DEFAULTS.NOVELTY_WEIGHT);
    const rawHostAffinity = Number(readSetting(HINTZ_MANOR.SETTINGS.HOST_GROUP_AFFINITY, HINTZ_MANOR.DEFAULTS.HOST_GROUP_AFFINITY));
    const hostGroupAffinity = Number.isFinite(rawHostAffinity)
      ? Math.max(0, Math.min(1, rawHostAffinity))
      : (HINTZ_MANOR.DEFAULTS.HOST_GROUP_AFFINITY ?? 0.5);
    const isHost = npcId === 'lord-hintz';

    const getProjectedOccupants = (roomName) => {
      if (options.projectedOccupantsByRoom instanceof Map) {
        return (options.projectedOccupantsByRoom.get(roomName) || []).filter(o => o.tokenId !== doc?.id);
      }
      return this.getTokensInRoom(roomName, doc?.id, scene).map(t => ({
        tokenId: t.id,
        name: t.name,
        isPlayer: this.isPlayerToken(t)
      }));
    };

    const turnLogs = gmState?.turnLogs || [];
    const currentRound = options.currentRound ?? this.getCurrentRound(gmState);

    let suggestedRoom = currentRoom;
    let viaHallway = null;
    let pathReason = `Lingered in ${currentRoom}`;
    let usedKillerDetour = false;
    let decided = false;

    const routeTowardGoal = (goalRoom, { favorHalls = false, allowBathrooms = false } = {}) => {
      const optMap = allowBathrooms ? hidingOptionByRoom : optionByRoom;
      const opts = allowBathrooms ? hidingOptions : reachableOptions;
      if (optMap.has(goalRoom)) {
        return optMap.get(goalRoom);
      }
      const pureDistMap = this.computeMoveDistancesToGoal(goalRoom, { favorHalls: false, allowBathrooms }, adjMap);
      const costMap = favorHalls
        ? this.computeMoveDistancesToGoal(goalRoom, { favorHalls: true, allowBathrooms }, adjMap)
        : pureDistMap;
      const curMoves = pureDistMap.get(currentRoom) ?? Infinity;
      const advancing = opts.filter(o => (pureDistMap.get(o.room) ?? Infinity) <= curMoves);
      const pool = advancing.length > 0 ? advancing : opts;

      let minCost = Infinity;
      const scored = pool.map(opt => {
        const stepCost = !favorHalls || opt.room === goalRoom || TRANSIT_SPACES.includes(opt.room) ? 1.0 : 1.6;
        const total = stepCost + (costMap.get(opt.room) ?? Infinity);
        if (total < minCost) minCost = total;
        return { opt, total };
      });
      const tiedBest = scored.filter(x => x.total <= minCost + 0.05).map(x => x.opt);
      return tiedBest.length > 0 ? tiedBest[Math.floor(Math.random() * tiedBest.length)] : null;
    };

    // Priority 1 (WEAPON_HIDING): Killer moves via legal move-rounds shortest path to nearest empty hiding-eligible room (including Bathrooms)
    if (gmState?.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING && isHidingKiller) {
      const emptyTargets = MANOR_SPACES.filter(
        s =>
          s.hidingEligible &&
          !s.inaccessibleDuringPlay &&
          s.name !== sol.murderRoom &&
          this.getTokensInRoom(s.name, null, scene).length === 0
      );
      if (emptyTargets.length > 0) {
        let bestGoal = null;
        let bestDist = Infinity;
        for (const t of emptyTargets) {
          const directOpt = hidingOptionByRoom.get(t.name);
          const distMap = directOpt
            ? null
            : this.computeMoveDistancesToGoal(t.name, { favorHalls: false, allowBathrooms: true }, adjMap);
          const dist = directOpt ? 1 : (distMap.get(currentRoom) ?? Infinity);
          if (dist < bestDist) {
            bestDist = dist;
            bestGoal = t.name;
          }
        }
        if (bestGoal) {
          const step = routeTowardGoal(bestGoal, { favorHalls: false, allowBathrooms: true });
          if (step) {
            suggestedRoom = step.room;
            viaHallway = step.viaHallway;
            pathReason = suggestedRoom === bestGoal
              ? `Seeking isolated room (${bestGoal}) to hide ${sol.weapon}`
              : `Heading toward ${bestGoal} to hide ${sol.weapon}`;
            decided = true;
          }
        }
      }
    }

    // Priority 2 (BODY_DISCOVERED): Converge on the Dining Room favoring halls; killer may duck into an empty room/bathroom to hide unhidden weapon with <= 1 move detour
    if (!decided && gmState?.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED) {
      const goalRoom = 'Dining Room';

      if (currentRoom === goalRoom) {
        suggestedRoom = goalRoom;
        viaHallway = null;
        pathReason = `Gathered in ${goalRoom} after body discovery`;
        decided = true;
      } else {
        const pureRoundsMap = this.computeMoveDistancesToGoal(goalRoom, { favorHalls: false }, adjMap);
        const curMoves = pureRoundsMap.get(currentRoom) ?? Infinity;

        // Killer weapon-hiding opportunity with strict <= 1 move detour budget (Bathrooms allowed!)
        if (isHidingKiller) {
          const maxDetour = sol.killerDetourUsed ? 0 : 1;
          const hidingCandidates = [];
          for (const opt of hidingOptions) {
            const r = opt.room;
            if (r === goalRoom || r === sol.murderRoom) continue;
            const space = MANOR_SPACES.find(s => s.name === r);
            if (!space?.hidingEligible || space.inaccessibleDuringPlay) continue;
            if (this.getTokensInRoom(r, doc?.id, scene).length > 0) continue;
            const remainingMoves = pureRoundsMap.get(r) ?? Infinity;
            const detour = (1 + remainingMoves) - curMoves;
            if (detour <= maxDetour) {
              hidingCandidates.push({ opt, detour });
            }
          }

          if (hidingCandidates.length > 0) {
            const minDetour = Math.min(...hidingCandidates.map(c => c.detour));
            const bestCandidates = hidingCandidates.filter(c => c.detour === minDetour);
            const chosen = bestCandidates[Math.floor(Math.random() * bestCandidates.length)];
            suggestedRoom = chosen.opt.room;
            viaHallway = chosen.opt.viaHallway;
            usedKillerDetour = chosen.detour > 0;
            pathReason = `Ducking into ${suggestedRoom} to hide ${sol.weapon} en route to ${goalRoom}`;
            decided = true;
          }
        }

        if (!decided) {
          if (optionByRoom.has(goalRoom)) {
            const opt = optionByRoom.get(goalRoom);
            suggestedRoom = opt.room;
            viaHallway = opt.viaHallway;
            pathReason = `Converging on ${goalRoom}`;
            decided = true;
          } else {
            const step = routeTowardGoal(goalRoom, { favorHalls: true });
            if (step) {
              suggestedRoom = step.room;
              viaHallway = step.viaHallway;
              pathReason = TRANSIT_SPACES.includes(suggestedRoom)
                ? `Taking ${suggestedRoom} toward ${goalRoom}`
                : `Heading toward ${goalRoom}`;
              decided = true;
            }
          }
        }
      }
    }

    // Priority 3: Host Entourage Co-Travel (safe groups of 2+) & Ally / Player / Neutral Co-Travel
    if (!decided) {
      const playerCoTravelProb = HINTZ_MANOR.DEFAULTS.PLAYER_CO_TRAVEL_PROBABILITY ?? 0.25;
      const baselineRooms = gmState?.lastRoundRooms || {};

      const recentPartners = new Map();
      for (const p of options.plannedThisRound || []) {
        if (!p || p.tokenId === doc?.id || p.actorName === npc.name) continue;
        recentPartners.set(p.tokenId, {
          latestRoom: p.toRoom,
          name: p.actorName,
          sharedPrev: p.fromRoom === currentRoom || baselineRooms[p.tokenId] === currentRoom
        });
      }
      for (let i = turnLogs.length - 1; i >= 0; i--) {
        const log = turnLogs[i];
        if (log.round < currentRound - 1) break;
        if (log.isNPC === false) continue;
        if (log.tokenId === doc?.id || log.actorName === npc.name) continue;
        if (!recentPartners.has(log.tokenId)) {
          recentPartners.set(log.tokenId, {
            latestRoom: log.room,
            name: log.actorName,
            sharedPrev: baselineRooms[log.tokenId] === currentRoom
          });
        }
        if (log.room === currentRoom) recentPartners.get(log.tokenId).sharedPrev = true;
      }

      const coCandidates = Array.from(recentPartners.values()).filter(
        p => p.sharedPrev && p.latestRoom !== currentRoom && optionByRoom.has(p.latestRoom)
      );
      const allyCandidates = coCandidates.filter(p => this.getRelationship(npc.name, p.name, gmState) === 'ally');
      const neutralCandidates = coCandidates.filter(p => this.getRelationship(npc.name, p.name, gmState) === null);

      const playerCandidates = [];
      for (const pt of this.getSceneTokenDocs(scene)) {
        if (pt.hidden || !this.isPlayerToken(pt)) continue;
        const playerNowRoom = this.getRoomAt(pt, scene);
        if (playerNowRoom === currentRoom || !optionByRoom.has(playerNowRoom)) continue;
        const sharedViaBaseline = baselineRooms[pt.id] === currentRoom;
        const sharedViaLog = turnLogs.some(
          l => l.round >= currentRound - 1 && l.tokenId === pt.id && l.room === currentRoom
        );
        if (!sharedViaBaseline && !sharedViaLog) continue;
        if (!isHost && this.getTokensInRoom(playerNowRoom, doc?.id, scene).length >= 3) continue;
        playerCandidates.push({ latestRoom: playerNowRoom, name: pt.name || 'Investigator' });
      }

      if (isHost && hostGroupAffinity > 0) {
        const destRooms = Array.from(
          new Set([...coCandidates.map(c => c.latestRoom), ...playerCandidates.map(c => c.latestRoom)])
        );
        const safeDests = [];
        for (const r of destRooms) {
          if (!optionByRoom.has(r)) continue;
          const proj = getProjectedOccupants(r);
          if (proj.length >= 2 || proj.some(o => o.isPlayer)) {
            safeDests.push({ room: r, count: proj.length + (proj.some(o => o.isPlayer) ? 1 : 0) });
          }
        }
        const nonTransitSafe = safeDests.filter(d => !TRANSIT_SPACES.includes(d.room));
        const pool = nonTransitSafe.length > 0 ? nonTransitSafe : safeDests;
        const hostCoTravelProb = Math.min(0.85, hostGroupAffinity * 0.85);
        if (pool.length > 0 && Math.random() < hostCoTravelProb) {
          const totalPool = pool.reduce((sum, d) => sum + d.count, 0);
          let rRoll = Math.random() * totalPool;
          let pickedDest = pool[pool.length - 1];
          for (const d of pool) {
            rRoll -= d.count;
            if (rRoll <= 0) {
              pickedDest = d;
              break;
            }
          }
          const opt = optionByRoom.get(pickedDest.room);
          suggestedRoom = opt.room;
          viaHallway = opt.viaHallway;
          pathReason = `Accompanying company to ${opt.room}`;
          decided = true;
        }
      } else if (!isHost) {
        if (allyCandidates.length > 0 && Math.random() < allyCoTravelProb) {
          const partner = allyCandidates[Math.floor(Math.random() * allyCandidates.length)];
          const opt = optionByRoom.get(partner.latestRoom);
          suggestedRoom = opt.room;
          viaHallway = opt.viaHallway;
          pathReason = `Co-traveling with ally ${partner.name}`;
          decided = true;
        } else if (playerCandidates.length > 0 && Math.random() < playerCoTravelProb) {
          const playerPartner = playerCandidates[Math.floor(Math.random() * playerCandidates.length)];
          const opt = optionByRoom.get(playerPartner.latestRoom);
          suggestedRoom = opt.room;
          viaHallway = opt.viaHallway;
          pathReason = `Traveling with ${playerPartner.name}`;
          decided = true;
        } else if (neutralCandidates.length > 0 && Math.random() < coTravelProb) {
          const partner = neutralCandidates[Math.floor(Math.random() * neutralCandidates.length)];
          const opt = optionByRoom.get(partner.latestRoom);
          suggestedRoom = opt.room;
          viaHallway = opt.viaHallway;
          pathReason = `Following ${partner.name}`;
          decided = true;
        }
      }
    }

    // Priority 4: Organic Role Routine + Novelty + Host Social Group Pull + Player Affinity + Relationships
    if (!decided && reachableOptions.length > 0) {
      const npcLogs = turnLogs.filter(l => l.tokenId === doc?.id || l.actorName === npc.name);
      const visited = new Set(npcLogs.map(l => l.room));
      let consecutiveRounds = 0;
      for (let i = npcLogs.length - 1; i >= 0; i--) {
        if (npcLogs[i].room === currentRoom) consecutiveRounds += 1;
        else break;
      }

      const playerRoomMult = HINTZ_MANOR.DEFAULTS.PLAYER_ROOM_WEIGHT_MULTIPLIER ?? 1.35;
      const canLingerHere = this.isSpaceAccessibleToNPC(currentRoom, { allowBathrooms: false });
      const candidates = canLingerHere ? [{ room: currentRoom, viaHallway: null }, ...reachableOptions] : [...reachableOptions];
      const weighted = candidates.map(opt => {
        let w = this.getRoleRoomWeight(npc, opt.room, currentRoom, consecutiveRounds);

        if (opt.room === currentRoom) {
          if (!TRANSIT_SPACES.includes(currentRoom)) {
            if (isHost && hostGroupAffinity > 0) {
              const staying = getProjectedOccupants(currentRoom);
              const hasSafeCompany = staying.length >= 2 || staying.some(o => o.isPlayer);
              if (hasSafeCompany) {
                if (consecutiveRounds <= 1) {
                  w = Math.max(w, 0.07 + hostGroupAffinity * 0.55);
                } else if (consecutiveRounds === 2) {
                  w = Math.max(w, 0.02 + hostGroupAffinity * 0.22);
                }
              }
            } else {
              const curOccupants = this.getTokensInRoom(currentRoom, doc?.id, scene);
              if (curOccupants.some(t => this.isPlayerToken(t))) {
                w *= playerRoomMult;
              }
            }
          }
        } else {
          if (!visited.has(opt.room)) {
            w *= 1 + noveltyWeight * 1.5;
          }
          if (opt.viaHallway && !TRANSIT_SPACES.includes(opt.room)) {
            w *= 1.1;
          }

          if (isHost) {
            const proj = getProjectedOccupants(opt.room);
            const count = proj.length;
            const hasProjPlayer = proj.some(o => o.isPlayer);
            if (hasProjPlayer) w *= playerRoomMult;
            if (hostGroupAffinity > 0) {
              if (count >= 2) {
                const rawBoost = 1 + hostGroupAffinity * (1.8 + Math.min(2, count - 2) * 0.35);
                w *= TRANSIT_SPACES.includes(opt.room) ? (1 + (rawBoost - 1) * 0.35) : rawBoost;
              } else if (count === 1 && hasProjPlayer) {
                w *= 1 + hostGroupAffinity * 0.6;
              } else if (count === 1 && !hasProjPlayer) {
                w *= Math.max(0.1, 1 - hostGroupAffinity * 0.45);
              } else {
                w *= Math.max(0.1, 1 - hostGroupAffinity * 0.5);
              }
            }
          } else {
            const occupants = this.getTokensInRoom(opt.room, doc?.id, scene);
            const hasPlayer = occupants.some(t => this.isPlayerToken(t));
            const hasAlly = occupants.some(
              t => !this.isPlayerToken(t) && this.getRelationship(npc.name, t.name, gmState) === 'ally'
            );
            const hasRival = occupants.some(
              t => !this.isPlayerToken(t) && this.getRelationship(npc.name, t.name, gmState) === 'rival'
            );
            if (hasPlayer) w *= playerRoomMult;
            if (hasAlly) w *= 1.4;
            if (hasRival) w *= occupants.length <= 1 ? 0.15 : 0.6;
            if (occupants.length >= 3) w *= hasPlayer ? 0.7 : 0.5;
          }
        }

        return { opt, weight: Math.max(0.01, w) };
      });

      const total = weighted.reduce((sum, x) => sum + x.weight, 0);
      let roll = Math.random() * total;
      let picked = weighted[weighted.length - 1].opt;
      for (const item of weighted) {
        roll -= item.weight;
        if (roll <= 0) {
          picked = item.opt;
          break;
        }
      }

      suggestedRoom = picked.room;
      viaHallway = picked.viaHallway;
      if (suggestedRoom === currentRoom) {
        pathReason = `Lingered in ${currentRoom}`;
      } else if (viaHallway) {
        pathReason = `Passed through ${viaHallway} to ${suggestedRoom}`;
      } else {
        pathReason = visited.has(suggestedRoom) ? `Moved to ${suggestedRoom}` : `Exploring unvisited ${suggestedRoom}`;
      }
    }

    return { suggestedRoom, viaHallway, pathReason, usedKillerDetour, moved: false };
  }

  /**
   * Returns true if canvas point (px, py) at targetElev lies inside any active Stair Zone footprint.
   * @param {number} px
   * @param {number} py
   * @param {number} targetElev
   * @param {Scene} [scene=canvas?.scene]
   * @returns {boolean}
   */
  static isPointInStairZone(px, py, targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
    return Importer.isPointInStairZone(px, py, targetElev, ox, oy);
  }

  /**
   * Returns the 4 perimeter line segments of every Stair Zone active at targetElev so automated NPC
   * movement paths steer cleanly around staircases instead of crossing V14 changeLevel triggers.
   * @param {number} targetElev
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Array<{c: number[]}>}
   */
  static #getStairBlockerSegments(targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
    const segs = [];
    for (const stair of STAIR_ZONES) {
      if (targetElev < stair.elevation.bottom || targetElev >= stair.elevation.top) continue;
      for (const s of stair.shapes) {
        const x1 = s.x + ox;
        const y1 = s.y + oy;
        const x2 = x1 + s.width;
        const y2 = y1 + s.height;
        segs.push(
          { c: [x1, y1, x2, y1] },
          { c: [x2, y1, x2, y2] },
          { c: [x2, y2, x1, y2] },
          { c: [x1, y2, x1, y1] }
        );
      }
    }
    return segs;
  }

  /**
   * Counts how many cardinal grid sides of cell (tx, ty) are sealed by solid non-door walls at targetElev.
   */
  static #countBlockingWallSides(tx, ty, gridSize, targetElev, scene) {
    const walls = scene?.walls ? Array.from(scene.walls) : [];
    if (walls.length === 0) return 0;

    let blockedN = false;
    let blockedS = false;
    let blockedW = false;
    let blockedE = false;

    for (const w of walls) {
      if (!w || w.move === 0 || w.door > 0) continue;
      if (!this.isWallOnElevation(w, targetElev, scene)) continue;
      const [x1, y1, x2, y2] = w.c || [];
      if (x1 === x2) {
        const lo = Math.min(y1, y2);
        const hi = Math.max(y1, y2);
        if (lo <= ty && hi >= ty + gridSize) {
          if (x1 === tx) blockedW = true;
          if (x1 === tx + gridSize) blockedE = true;
        }
      } else if (y1 === y2) {
        const lo = Math.min(x1, x2);
        const hi = Math.max(x1, x2);
        if (lo <= tx && hi >= tx + gridSize) {
          if (y1 === ty) blockedN = true;
          if (y1 === ty + gridSize) blockedS = true;
        }
      }
    }

    return (blockedN ? 1 : 0) + (blockedS ? 1 : 0) + (blockedW ? 1 : 0) + (blockedE ? 1 : 0);
  }

  /**
   * Finds an unoccupied grid-snapped cell inside roomName, anchoring to the entry doorway/portal
   * (when supplied via moveContext) or closest sub-rectangle edge so multiple tokens never stack.
   * @param {TokenDocument|Token} tokenDoc
   * @param {string} roomName
   * @param {Set<string>} [reservedCells=new Set()]
   * @param {Scene} [scene=canvas?.scene]
   * @param {{fromRoom?:string,viaHallway?:string|null}} [moveContext={}]
   * @returns {{x:number,y:number,elevation:number,level?:string}|null}
   */
  static findOpenCellInRoom(tokenDoc, roomName, reservedCells = new Set(), scene = canvas?.scene, moveContext = {}) {
    const activeScene = scene || canvas?.scene;
    const shapes = this.getNpcPlacementShapesOnScene(roomName, activeScene);
    if (shapes.length === 0) return null;

    const space = MANOR_SPACES.find(s => s.name === roomName);
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const curDoc = tokenDoc?.document || tokenDoc;
    const curCenterX = (curDoc?.x ?? 0) + ((curDoc?.width || 1) * gridSize) / 2;
    const curCenterY = (curDoc?.y ?? 0) + ((curDoc?.height || 1) * gridSize) / 2;
    const targetElev = space?.elevation ?? curDoc?.elevation ?? 0;

    let refX = curCenterX;
    let refY = curCenterY;
    if (moveContext?.fromRoom && moveContext.fromRoom !== roomName) {
      const entryNeighbor = moveContext.viaHallway || moveContext.fromRoom;
      const entryFloor = MANOR_SPACES.find(s => s.name === entryNeighbor)?.floorKey;
      if (!entryFloor || !space?.floorKey || entryFloor === space.floorKey) {
        const portal = this.#findPortalBetween(
          entryNeighbor,
          roomName,
          { x: curCenterX, y: curCenterY },
          targetElev,
          activeScene
        );
        if (portal) {
          refX = portal.x;
          refY = portal.y;
        }
      }
    }

    // Nearest sub-rectangle edge to entry portal / token center for multi-rectangle spaces
    const distToRect = (r) => {
      const cx = Math.max(r.x, Math.min(refX, r.x + r.width));
      const cy = Math.max(r.y, Math.min(refY, r.y + r.height));
      return Math.hypot(refX - cx, refY - cy);
    };
    const sortedShapes = [...shapes].sort((a, b) => distToRect(a) - distToRect(b));

    const levels = Array.from(activeScene?.levels || []);
    const floorSpec = space ? MANOR_FLOORS.find(f => f.key === space.floorKey) : null;
    const levelDoc = space
      ? levels.find(l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === space.floorKey || l.name === floorSpec?.name)
      : null;
    const tokenFields = foundry?.documents?.BaseToken?.schema?.fields || {};

    let chosenX = null;
    let chosenY = null;

    const allCells = [];
    for (let rectRank = 0; rectRank < sortedShapes.length; rectRank++) {
      const rect = sortedShapes[rectRank];
      const minCol = Math.floor(rect.x / gridSize);
      const maxCol = Math.floor((rect.x + rect.width - 1) / gridSize);
      const minRow = Math.floor(rect.y / gridSize);
      const maxRow = Math.floor((rect.y + rect.height - 1) / gridSize);
      const rectCenterX = rect.x + rect.width / 2;
      const rectCenterY = rect.y + rect.height / 2;
      const isLargeTransitOrHall = rect.width > 1200 || rect.height > 1200;
      const clampedRefX = Math.max(rect.x + gridSize / 2, Math.min(refX, rect.x + rect.width - gridSize / 2));
      const clampedRefY = Math.max(rect.y + gridSize / 2, Math.min(refY, rect.y + rect.height - gridSize / 2));
      const anchorX = isLargeTransitOrHall
        ? clampedRefX
        : (moveContext?.fromRoom ? rectCenterX * 0.65 + clampedRefX * 0.35 : rectCenterX);
      const anchorY = isLargeTransitOrHall
        ? clampedRefY
        : (moveContext?.fromRoom ? rectCenterY * 0.65 + clampedRefY * 0.35 : rectCenterY);

      for (let col = minCol; col <= maxCol; col++) {
        for (let row = minRow; row <= maxRow; row++) {
          const tx = col * gridSize;
          const ty = row * gridSize;
          const cx = tx + gridSize / 2;
          const cy = ty + gridSize / 2;
          if (cx >= rect.x && cx < rect.x + rect.width && cy >= rect.y && cy < rect.y + rect.height) {
            const inStair = this.isPointInStairZone(cx, cy, targetElev, activeScene) ? 1 : 0;
            const wallSides = this.#countBlockingWallSides(tx, ty, gridSize, targetElev, activeScene);
            const d2 = (cx - anchorX) ** 2 + (cy - anchorY) ** 2;
            allCells.push({ x: tx, y: ty, inStair, isPocket: wallSides >= 3 ? 1 : 0, rectRank, d2 });
          }
        }
      }
    }

    // Sort globally across all room sub-rectangles so non-stair cells ALWAYS take priority over stair-only sub-rectangles
    allCells.sort(
      (a, b) => a.inStair - b.inStair || a.isPocket - b.isPocket || a.rectRank - b.rectRank || a.d2 - b.d2
    );

    for (const cell of allCells) {
      const key = `${cell.x},${cell.y},${targetElev}`;
      if (!reservedCells.has(key)) {
        reservedCells.add(key);
        chosenX = cell.x;
        chosenY = cell.y;
        break;
      }
    }

    if (chosenX === null) {
      const fallbackCell = allCells[0];
      if (fallbackCell) {
        chosenX = fallbackCell.x;
        chosenY = fallbackCell.y;
      } else {
        const r0 = sortedShapes[0];
        chosenX = Math.round((r0.x + r0.width / 2 - gridSize / 2) / gridSize) * gridSize;
        chosenY = Math.round((r0.y + r0.height / 2 - gridSize / 2) / gridSize) * gridSize;
      }
      reservedCells.add(`${chosenX},${chosenY},${targetElev}`);
    }

    const result = { x: chosenX, y: chosenY, elevation: targetElev };
    if ('level' in tokenFields && levelDoc) {
      result.level = levelDoc.id;
    }
    return result;
  }

  /**
   * Finds the best doorway or open boundary midpoint connecting roomA and roomB on targetElev.
   */
  static #findPortalBetween(roomA, roomB, nearPoint, targetElev, scene) {
    const activeScene = scene || canvas?.scene;
    const shapesA = this.getRoomShapesOnScene(roomA, activeScene);
    const shapesB = this.getRoomShapesOnScene(roomB, activeScene);
    if (shapesA.length === 0 || shapesB.length === 0) return null;

    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const walls = activeScene?.walls ? Array.from(activeScene.walls) : [];
    const onFloor = (w) => this.isWallOnElevation(w, targetElev, activeScene);

    const distToShapes = (pt, shapes) => {
      let min = Infinity;
      for (const r of shapes) {
        const cx = Math.max(r.x, Math.min(pt.x, r.x + r.width));
        const cy = Math.max(r.y, Math.min(pt.y, r.y + r.height));
        const d = Math.hypot(pt.x - cx, pt.y - cy);
        if (d < min) min = d;
      }
      return min;
    };

    const portals = [];
    for (const w of walls) {
      if (!onFloor(w) || w.door !== 1 || !Array.isArray(w.c)) continue;
      const mid = { x: (w.c[0] + w.c[2]) / 2, y: (w.c[1] + w.c[3]) / 2 };
      if (distToShapes(mid, shapesA) <= 105 && distToShapes(mid, shapesB) <= 105) {
        portals.push(mid);
      }
    }

    if (portals.length === 0) {
      const blockers = walls.filter(w => onFloor(w) && w.move > 0 && w.door !== 1 && Array.isArray(w.c));
      const isEdgeBlockedVertical = (x, y) =>
        blockers.some(w => w.c[0] === x && w.c[2] === x && Math.min(w.c[1], w.c[3]) <= y && Math.max(w.c[1], w.c[3]) >= y + gridSize);
      const isEdgeBlockedHorizontal = (x, y) =>
        blockers.some(w => w.c[1] === y && w.c[3] === y && Math.min(w.c[0], w.c[2]) <= x && Math.max(w.c[0], w.c[2]) >= x + gridSize);

      for (const ra of shapesA) {
        for (const rb of shapesB) {
          if (ra.x + ra.width === rb.x || rb.x + rb.width === ra.x) {
            const x = ra.x + ra.width === rb.x ? rb.x : ra.x;
            const y0 = Math.max(ra.y, rb.y);
            const y1 = Math.min(ra.y + ra.height, rb.y + rb.height);
            for (let y = y0; y + gridSize <= y1; y += gridSize) {
              if (!isEdgeBlockedVertical(x, y)) portals.push({ x, y: y + gridSize / 2 });
            }
          }
          if (ra.y + ra.height === rb.y || rb.y + rb.height === ra.y) {
            const y = ra.y + ra.height === rb.y ? rb.y : ra.y;
            const x0 = Math.max(ra.x, rb.x);
            const x1 = Math.min(ra.x + ra.width, rb.x + rb.width);
            for (let x = x0; x + gridSize <= x1; x += gridSize) {
              if (!isEdgeBlockedHorizontal(x, y)) portals.push({ x: x + gridSize / 2, y });
            }
          }
        }
      }
    }

    if (portals.length === 0) return null;
    portals.sort(
      (a, b) =>
        Math.hypot(a.x - nearPoint.x, a.y - nearPoint.y) -
        Math.hypot(b.x - nearPoint.x, b.y - nearPoint.y)
    );
    return portals[0];
  }

  /**
   * Snaps a point into the grid cell of targetRoom closest to that point (on targetElev).
   */
  static #snapPointInsideRoom(pt, targetRoom, targetElev, scene) {
    const activeScene = scene || canvas?.scene;
    const shapes = this.getRoomShapesOnScene(targetRoom, activeScene);
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;

    if (shapes.length === 0) {
      return {
        x: Math.floor(pt.x / gridSize) * gridSize,
        y: Math.floor(pt.y / gridSize) * gridSize,
        elevation: targetElev,
        snapped: true
      };
    }

    let bestCell = null;
    let bestInStair = Infinity;
    let bestD2 = Infinity;
    for (const rect of shapes) {
      const minCol = Math.floor(rect.x / gridSize);
      const maxCol = Math.floor((rect.x + rect.width - 1) / gridSize);
      const minRow = Math.floor(rect.y / gridSize);
      const maxRow = Math.floor((rect.y + rect.height - 1) / gridSize);
      for (let col = minCol; col <= maxCol; col++) {
        for (let row = minRow; row <= maxRow; row++) {
          const tx = col * gridSize;
          const ty = row * gridSize;
          const cx = tx + gridSize / 2;
          const cy = ty + gridSize / 2;
          if (cx >= rect.x && cx < rect.x + rect.width && cy >= rect.y && cy < rect.y + rect.height) {
            const inStair = this.isPointInStairZone(cx, cy, targetElev, activeScene) ? 1 : 0;
            const d2 = (cx - pt.x) ** 2 + (cy - pt.y) ** 2;
            if (inStair < bestInStair || (inStair === bestInStair && d2 < bestD2)) {
              bestInStair = inStair;
              bestD2 = d2;
              bestCell = { x: tx, y: ty, elevation: targetElev, snapped: true };
            }
          }
        }
      }
    }

    return (
      bestCell || {
        x: Math.floor(pt.x / gridSize) * gridSize,
        y: Math.floor(pt.y / gridSize) * gridSize,
        elevation: targetElev,
        snapped: true
      }
    );
  }

  /**
   * Finds an intermediate corridor cell inside hallwayName so cA -> mid -> cB avoids interior blockers
   * (such as 2F mezzanine railings, 1F staircase walls, or outbuildings).
   */
  static #findClearCornerInHallway(cellA, cellB, hallwayName, targetElev, scene) {
    const intersects = foundry?.utils?.lineSegmentIntersects;
    const activeScene = scene || canvas?.scene;
    if (!intersects || !cellA || !cellB || !hallwayName) return null;

    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const walls = activeScene?.walls ? Array.from(activeScene.walls) : [];
    const wallBlockers = walls.filter(w => {
      if (!w || w.move === 0 || w.door > 0 || !Array.isArray(w.c)) return false;
      return this.isWallOnElevation(w, targetElev, activeScene);
    });
    const blockers = [...wallBlockers, ...this.#getStairBlockerSegments(targetElev, activeScene)];
    if (blockers.length === 0) return null;

    const segClear = (p1, p2) =>
      !blockers.some(w => intersects(p1, p2, { x: w.c[0], y: w.c[1] }, { x: w.c[2], y: w.c[3] }));

    const cA = { x: cellA.x + gridSize / 2, y: cellA.y + gridSize / 2 };
    const cB = { x: cellB.x + gridSize / 2, y: cellB.y + gridSize / 2 };
    if (segClear(cA, cB)) return null;

    const shapes = this.getRoomShapesOnScene(hallwayName, activeScene);
    let bestCorner = null;
    let bestCost = Infinity;

    for (const rect of shapes) {
      const minCol = Math.floor(rect.x / gridSize);
      const maxCol = Math.floor((rect.x + rect.width - 1) / gridSize);
      const minRow = Math.floor(rect.y / gridSize);
      const maxRow = Math.floor((rect.y + rect.height - 1) / gridSize);
      for (let col = minCol; col <= maxCol; col++) {
        for (let row = minRow; row <= maxRow; row++) {
          const tx = col * gridSize;
          const ty = row * gridSize;
          const cM = { x: tx + gridSize / 2, y: ty + gridSize / 2 };
          if (cM.x >= rect.x && cM.x < rect.x + rect.width && cM.y >= rect.y && cM.y < rect.y + rect.height) {
            if (this.isPointInStairZone(cM.x, cM.y, targetElev, activeScene)) continue;
            if (!segClear(cA, cM) || !segClear(cM, cB)) continue;
            const cost = Math.hypot(cM.x - cA.x, cM.y - cA.y) + Math.hypot(cB.x - cM.x, cB.y - cM.y);
            if (cost < bestCost) {
              bestCost = cost;
              bestCorner = { x: tx, y: ty, elevation: targetElev, snapped: true };
            }
          }
        }
      }
    }

    return bestCorner;
  }

  /**
   * Closed 2D line-segment intersection check (returns true if AB and CD cross or touch at endpoints/collinear overlap).
   */
  static #segmentsIntersectClosed(ax, ay, bx, by, cx, cy, dx, dy) {
    const eps = 1e-6;
    if (
      Math.max(ax, bx) < Math.min(cx, dx) - eps ||
      Math.max(cx, dx) < Math.min(ax, bx) - eps ||
      Math.max(ay, by) < Math.min(cy, dy) - eps ||
      Math.max(cy, dy) < Math.min(ay, by) - eps
    ) {
      return false;
    }

    const cross = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    const onSeg = (px, py, qx, qy, rx, ry) =>
      rx >= Math.min(px, qx) - eps &&
      rx <= Math.max(px, qx) + eps &&
      ry >= Math.min(py, qy) - eps &&
      ry <= Math.max(py, qy) + eps;

    const o1 = cross(ax, ay, bx, by, cx, cy);
    const o2 = cross(ax, ay, bx, by, dx, dy);
    const o3 = cross(cx, cy, dx, dy, ax, ay);
    const o4 = cross(cx, cy, dx, dy, bx, by);

    if (((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))) {
      return true;
    }
    if (Math.abs(o1) <= eps && onSeg(ax, ay, bx, by, cx, cy)) return true;
    if (Math.abs(o2) <= eps && onSeg(ax, ay, bx, by, dx, dy)) return true;
    if (Math.abs(o3) <= eps && onSeg(cx, cy, dx, dy, ax, ay)) return true;
    if (Math.abs(o4) <= eps && onSeg(cx, cy, dx, dy, bx, by)) return true;
    return false;
  }

  /**
   * Collects all movement-blocking wall segments (solid walls, windows, invisible railings, locked doors,
   * pillars/tree trunks) PLUS all active Stair Zone perimeters on targetElev, while leaving unlocked doors passable.
   */
  static #getMovementBlockerSegments(targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const lockedState = CONST?.WALL_DOOR_STATES?.LOCKED ?? 2;
    const rawWalls = activeScene?.walls ? Array.from(activeScene.walls) : [];
    const blockers = [];

    for (const raw of rawWalls) {
      const w = raw?.document || raw;
      if (!w || !Array.isArray(w.c) || w.c.length < 4) continue;
      if (Number(w.move ?? 20) <= 0) continue;
      if (!this.isWallOnElevation(w, targetElev, activeScene)) continue;

      const isUnlockedDoor = Number(w.door ?? 0) > 0 && Number(w.ds ?? 0) !== lockedState;
      if (isUnlockedDoor) continue;

      blockers.push({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] });
    }

    for (const s of this.#getStairBlockerSegments(targetElev, activeScene)) {
      blockers.push({ x1: s.c[0], y1: s.c[1], x2: s.c[2], y2: s.c[3] });
    }
    return blockers;
  }

  /**
   * Tests whether a step between grid cell centers (ax, ay) -> (bx, by) has clear corridor width
   * without crossing any wall, locked door, or Stair Zone boundary, and without clipping wall corners.
   */
  static #isWalkStepClear(ax, ay, bx, by, blockers, clearancePx = 16) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return true;

    const nx = (-dy / len) * clearancePx;
    const ny = (dx / len) * clearancePx;
    const offsets = [
      [0, 0],
      [nx, ny],
      [-nx, -ny]
    ];

    for (const [ox, oy] of offsets) {
      const rAx = ax + ox;
      const rAy = ay + oy;
      const rBx = bx + ox;
      const rBy = by + oy;
      for (let i = 0; i < blockers.length; i++) {
        const b = blockers[i];
        if (this.#segmentsIntersectClosed(rAx, rAy, rBx, rBy, b.x1, b.y1, b.x2, b.y2)) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Computes the uncollapsed cell-by-cell 100px grid A* path (including index 0 = start through goal)
   * avoiding solid walls, windows, railings, pillars, locked doors, and all active V14 Stair Zones.
   */
  static #findRawGridWalkCells(startCell, goalCell, targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
    const totalW = activeScene?.dimensions?.width || ((activeScene?.width || 6000) + ox * 2);
    const totalH = activeScene?.dimensions?.height || ((activeScene?.height || 4800) + oy * 2);
    const cols = Math.max(1, Math.ceil(totalW / gridSize));
    const rows = Math.max(1, Math.ceil(totalH / gridSize));

    const startCol = Math.round((startCell?.x ?? 0) / gridSize);
    const startRow = Math.round((startCell?.y ?? 0) / gridSize);
    const goalCol = Math.round((goalCell?.x ?? 0) / gridSize);
    const goalRow = Math.round((goalCell?.y ?? 0) / gridSize);

    if (
      startCol < 0 || startCol >= cols || startRow < 0 || startRow >= rows ||
      goalCol < 0 || goalCol >= cols || goalRow < 0 || goalRow >= rows
    ) {
      return null;
    }

    if (startCol === goalCol && startRow === goalRow) {
      return [{ col: goalCol, row: goalRow }];
    }

    const blockers = this.#getMovementBlockerSegments(targetElev, activeScene);
    const totalCells = cols * rows;
    const gScore = new Float64Array(totalCells);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(totalCells);
    cameFrom.fill(-1);
    const closed = new Uint8Array(totalCells);

    const idxOf = (c, r) => r * cols + c;
    const heuristic = (c, r) => {
      const dc = Math.abs(c - goalCol);
      const dr = Math.abs(r - goalRow);
      return Math.max(dc, dr) + 0.42 * Math.min(dc, dr);
    };

    const startIdx = idxOf(startCol, startRow);
    const goalIdx = idxOf(goalCol, goalRow);
    gScore[startIdx] = 0;

    // Binary min-heap keyed by fScore
    const heapNodes = [startIdx];
    const heapF = [heuristic(startCol, startRow)];
    const heapPush = (node, f) => {
      heapNodes.push(node);
      heapF.push(f);
      let i = heapNodes.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= heapF[i]) break;
        [heapNodes[p], heapNodes[i]] = [heapNodes[i], heapNodes[p]];
        [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
        i = p;
      }
    };
    const heapPop = () => {
      const top = heapNodes[0];
      const lastNode = heapNodes.pop();
      const lastF = heapF.pop();
      if (heapNodes.length > 0) {
        heapNodes[0] = lastNode;
        heapF[0] = lastF;
        let i = 0;
        const n = heapNodes.length;
        while (true) {
          let smallest = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < n && heapF[l] < heapF[smallest]) smallest = l;
          if (r < n && heapF[r] < heapF[smallest]) smallest = r;
          if (smallest === i) break;
          [heapNodes[i], heapNodes[smallest]] = [heapNodes[smallest], heapNodes[i]];
          [heapF[i], heapF[smallest]] = [heapF[smallest], heapF[i]];
          i = smallest;
        }
      }
      return top;
    };

    const dirs = [
      [1, 0, 1.0],
      [-1, 0, 1.0],
      [0, 1, 1.0],
      [0, -1, 1.0],
      [1, 1, 1.42],
      [1, -1, 1.42],
      [-1, 1, 1.42],
      [-1, -1, 1.42]
    ];

    let found = false;
    while (heapNodes.length > 0) {
      const curr = heapPop();
      if (closed[curr]) continue;
      if (curr === goalIdx) {
        found = true;
        break;
      }
      closed[curr] = 1;

      const c = curr % cols;
      const r = (curr / cols) | 0;
      const ax = c * gridSize + gridSize / 2;
      const ay = r * gridSize + gridSize / 2;
      const baseG = gScore[curr];

      for (let d = 0; d < dirs.length; d++) {
        const [dc, dr, stepCost] = dirs[d];
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const nIdx = idxOf(nc, nr);
        if (closed[nIdx]) continue;

        const bx = nc * gridSize + gridSize / 2;
        const by = nr * gridSize + gridSize / 2;

        // Never enter any active V14 Stair Zone cell
        if (this.isPointInStairZone(bx, by, targetElev, activeScene)) continue;

        const tentG = baseG + stepCost;
        if (tentG >= gScore[nIdx]) continue;

        if (!this.#isWalkStepClear(ax, ay, bx, by, blockers)) continue;

        gScore[nIdx] = tentG;
        cameFrom[nIdx] = curr;
        heapPush(nIdx, tentG + heuristic(nc, nr));
      }
    }

    if (!found) return null;

    const fullCells = [];
    let trace = goalIdx;
    while (trace !== -1) {
      const c = trace % cols;
      const r = (trace / cols) | 0;
      fullCells.push({ col: c, row: r });
      if (trace === startIdx) break;
      trace = cameFrom[trace];
    }
    fullCells.reverse();
    return fullCells;
  }

  /**
   * Collapses collinear runs in a [{ col, row }, ...] cell chain (where cells[0] is the leg start)
   * into crisp corner & endpoint waypoints tagged with action: 'walk'.
   */
  static #collapseCollinearGridCells(cells, gridSize, targetElev) {
    if (!cells || cells.length === 0) return [];
    if (cells.length === 1) {
      return [
        {
          x: cells[0].col * gridSize,
          y: cells[0].row * gridSize,
          elevation: targetElev,
          action: 'walk',
          snapped: true
        }
      ];
    }

    const simplified = [];
    let prevCol = cells[0].col;
    let prevRow = cells[0].row;
    for (let i = 1; i < cells.length; i++) {
      const cur = cells[i];
      const next = cells[i + 1];
      if (next) {
        const dx1 = cur.col - prevCol;
        const dy1 = cur.row - prevRow;
        const dx2 = next.col - cur.col;
        const dy2 = next.row - cur.row;
        if (dx1 === dx2 && dy1 === dy2) {
          prevCol = cur.col;
          prevRow = cur.row;
          continue;
        }
      }
      simplified.push({
        x: cur.col * gridSize,
        y: cur.row * gridSize,
        elevation: targetElev,
        action: 'walk',
        snapped: true
      });
      prevCol = cur.col;
      prevRow = cur.row;
    }
    return simplified;
  }

  /**
   * Computes a collision-free, Stair-Zone-avoiding 100px grid walk path on targetElev using A*,
   * collapsing collinear runs into crisp corner & doorway waypoints tagged with action: 'walk'.
   * @param {{x:number,y:number}} startCell
   * @param {{x:number,y:number}} goalCell
   * @param {number} targetElev
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Array<{x:number,y:number,elevation:number,action:string,snapped:boolean}>|null}
   */
  static findGridWalkPath(startCell, goalCell, targetElev, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const fullCells = this.#findRawGridWalkCells(startCell, goalCell, targetElev, activeScene);
    if (!fullCells) return null;
    return this.#collapseCollinearGridCells(fullCells, gridSize, targetElev);
  }

  /**
   * Splits a walk from startCell -> goalCell into sequential legs around unlocked closed doors (ds: 0)
   * so NPCs walk up to a closed door, open it (ds: 1), walk through with standard wall-constrained movement
   * (ignoreWalls: false), and close it (ds: 0) behind them.
   */
  static #buildDoorAwareWalkLegs(startCell, goalCell, targetElev, scene = canvas?.scene, fallbackWaypoints = null) {
    const activeScene = scene || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const closedState = CONST?.WALL_DOOR_STATES?.CLOSED ?? 0;
    const lockedState = CONST?.WALL_DOOR_STATES?.LOCKED ?? 2;
    const sceneKeyPrefix = `${activeScene?.id || 'scene'}:`;

    const unlockedDoors = (activeScene?.walls ? Array.from(activeScene.walls) : [])
      .map(w => w?.document || w)
      .filter(
        w =>
          w &&
          Array.isArray(w.c) &&
          w.c.length >= 4 &&
          Number(w.door ?? 0) > 0 &&
          Number(w.ds ?? 0) !== lockedState &&
          this.isWallOnElevation(w, targetElev, activeScene)
      );

    const needsTempOpen = (d) =>
      Number(d.ds ?? 0) === closedState || this._tempDoorLeases.has(`${sceneKeyPrefix}${d.id}`);

    const stepTouchesDoor = (ax, ay, bx, by, d) =>
      !this.#isWalkStepClear(ax, ay, bx, by, [{ x1: d.c[0], y1: d.c[1], x2: d.c[2], y2: d.c[3] }], 16);

    const fullCells = this.#findRawGridWalkCells(startCell, goalCell, targetElev, activeScene);
    if (!fullCells) {
      const wps = fallbackWaypoints || [
        { x: goalCell.x, y: goalCell.y, elevation: targetElev, action: 'walk', snapped: true }
      ];
      return [{ doors: [], waypoints: wps }];
    }
    if (fullCells.length <= 1) {
      return [
        {
          doors: [],
          waypoints: this.#collapseCollinearGridCells(fullCells, gridSize, targetElev)
        }
      ];
    }

    const legs = [];
    let currentCells = [fullCells[0]];
    let currentDoorMap = new Map(); // doorId -> doorDoc
    let currentIsDoorLeg = null;

    for (let i = 0; i < fullCells.length - 1; i++) {
      const cA = fullCells[i];
      const cB = fullCells[i + 1];
      const ax = cA.col * gridSize + gridSize / 2;
      const ay = cA.row * gridSize + gridSize / 2;
      const bx = cB.col * gridSize + gridSize / 2;
      const by = cB.row * gridSize + gridSize / 2;

      const stepDoors = unlockedDoors.filter(d => needsTempOpen(d) && stepTouchesDoor(ax, ay, bx, by, d));
      const isDoorStep = stepDoors.length > 0;

      if (currentIsDoorLeg === null) {
        currentIsDoorLeg = isDoorStep;
      } else if (isDoorStep !== currentIsDoorLeg) {
        legs.push({
          doors: Array.from(currentDoorMap.values()),
          waypoints: this.#collapseCollinearGridCells(currentCells, gridSize, targetElev)
        });
        currentCells = [cA];
        currentDoorMap = new Map();
        currentIsDoorLeg = isDoorStep;
      }

      currentCells.push(cB);
      for (const d of stepDoors) {
        currentDoorMap.set(d.id, d);
      }
    }

    if (currentCells.length > 1) {
      legs.push({
        doors: Array.from(currentDoorMap.values()),
        waypoints: this.#collapseCollinearGridCells(currentCells, gridSize, targetElev)
      });
    }

    return legs;
  }

  /**
   * Acquires reference-counted temporary open leases on closed unlocked doors right before an NPC steps through,
   * so concurrent NPCs sharing a doorway never slam the door on each other while default-open doors stay open.
   */
  static async #acquireTempDoorLeases(doors, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    if (!activeScene || !Array.isArray(doors) || doors.length === 0) return [];

    const closedState = CONST?.WALL_DOOR_STATES?.CLOSED ?? 0;
    const openState = CONST?.WALL_DOOR_STATES?.OPEN ?? 1;
    const sceneId = activeScene.id || 'scene';
    const acquiredKeys = [];
    const updates = [];

    for (const rawDoor of doors) {
      const d = rawDoor?.document || rawDoor;
      if (!d?.id) continue;
      const key = `${sceneId}:${d.id}`;
      const existing = this._tempDoorLeases.get(key);
      if (existing) {
        existing.count += 1;
        acquiredKeys.push(key);
      } else if (Number(d.ds ?? 0) === closedState) {
        this._tempDoorLeases.set(key, { scene: activeScene, wall: d, count: 1 });
        acquiredKeys.push(key);
        updates.push({ _id: d.id, ds: openState });
      }
    }

    if (updates.length > 0 && typeof activeScene.updateEmbeddedDocuments === 'function') {
      await this.#awaitWithTimeout(activeScene.updateEmbeddedDocuments('Wall', updates), 1500);
    }
    return acquiredKeys;
  }

  /**
   * Releases reference-counted temporary door leases after an NPC clears the doorway, closing the door
   * back to ds: 0 once the last concurrent NPC finishes passing through.
   */
  static async #releaseTempDoorLeases(acquiredKeys, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    if (!activeScene || !Array.isArray(acquiredKeys) || acquiredKeys.length === 0) return;

    const closedState = CONST?.WALL_DOOR_STATES?.CLOSED ?? 0;
    const openState = CONST?.WALL_DOOR_STATES?.OPEN ?? 1;
    const updates = [];

    for (const key of acquiredKeys) {
      const lease = this._tempDoorLeases.get(key);
      if (!lease) continue;
      lease.count -= 1;
      if (lease.count <= 0) {
        this._tempDoorLeases.delete(key);
        if (Number(lease.wall?.ds ?? openState) === openState) {
          updates.push({ _id: lease.wall.id, ds: closedState });
        }
      }
    }

    if (updates.length > 0 && typeof activeScene.updateEmbeddedDocuments === 'function') {
      await this.#awaitWithTimeout(activeScene.updateEmbeddedDocuments('Wall', updates), 1500);
    }
  }

  /**
   * Safety cleanup ensuring no temporary door leases remain open at the end of a batch Manor Phase round.
   */
  static async #forceCloseAllTempDoorLeases(scene = canvas?.scene) {
    if (this._tempDoorLeases.size === 0) return;
    const activeScene = scene || canvas?.scene;
    const closedState = CONST?.WALL_DOOR_STATES?.CLOSED ?? 0;
    const openState = CONST?.WALL_DOOR_STATES?.OPEN ?? 1;
    const updatesByScene = new Map();

    for (const [key, lease] of Array.from(this._tempDoorLeases.entries())) {
      const sc = lease.scene || activeScene;
      if (activeScene && sc && sc.id !== activeScene.id) continue;
      this._tempDoorLeases.delete(key);
      if (sc && lease.wall?.id && Number(lease.wall.ds ?? openState) === openState) {
        if (!updatesByScene.has(sc)) updatesByScene.set(sc, []);
        updatesByScene.get(sc).push({ _id: lease.wall.id, ds: closedState });
      }
    }

    for (const [sc, updates] of updatesByScene.entries()) {
      if (updates.length > 0 && typeof sc.updateEmbeddedDocuments === 'function') {
        await this.#awaitWithTimeout(sc.updateEmbeddedDocuments('Wall', updates), 1500);
      }
    }
  }

  /**
   * Resolves outside-stairwell approach cells (never inside a V14 Stair Zone) on the departure and arrival
   * floors for cross-floor NPC movement so tokens visibly walk to/from the stairs without triggering changeLevel dialogs.
   * @param {string|null} fromRoom
   * @param {string|null} toRoom
   * @param {{x:number,y:number,elevation?:number}} startDoc
   * @param {{x:number,y:number,elevation:number,level?:string}} placement
   * @param {Scene} [scene=canvas?.scene]
   * @returns {{stairId: string, departApproach: Object, arriveApproach: Object}|null}
   */
  static resolveStairTransition(fromRoom, toRoom, startDoc, placement, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    if (!activeScene || !startDoc || !placement) return null;

    const startElev = startDoc.elevation ?? 0;
    const endElev = placement.elevation ?? startElev;
    if (startElev === endElev) return null;

    const fromFloor = MANOR_FLOORS.find(f => startElev >= f.bottom && startElev < f.top);
    const toFloor = MANOR_FLOORS.find(f => endElev >= f.bottom && endElev < f.top);
    if (!fromFloor || !toFloor) return null;

    // Unpadded grid cells immediately outside each Stair Zone opening per floor, paired so that
    // departApproach, arriveApproach, AND the straight 2D ray between them NEVER intersect any Stair Zone!
    const STAIR_APPROACHES = {
      'central-1f-2f': {
        Hintz1f: [[1800, 2800], [1800, 2700]],
        Hintz2fa: [[1800, 2400]]
      },
      'central-2f-roof': {
        Hintz2fa: [[1300, 2400], [1300, 2900]],
        HintzRoof: [[1300, 2900]]
      },
      'kitchen-stairs': {
        HintzBasement: [[1100, 3300]],
        Hintz1f: [[1100, 3300]],
        Hintz2fa: [[1100, 3300]]
      },
      'sw-roof-stairs': {
        Hintz1f: [[1100, 3400]],
        Hintz2fa: [[1100, 3400]],
        HintzRoof: [[1100, 3400]]
      },
      'library-spiral': {
        Hintz1f: [[2300, 2100], [2400, 2100]],
        Hintz2fa: [[2300, 2100], [2400, 2100]],
        HintzRoof: [[2300, 2100], [2400, 2100]]
      },
      'outdoor-basement': {
        HintzBasement: [[1800, 1700]],
        Hintz1f: [[1800, 1300]]
      }
    };

    const librarySpaces = new Set(['Library 1F', 'Library 2F', 'Observatory']);
    let preferredId = null;
    if (librarySpaces.has(fromRoom) && librarySpaces.has(toRoom)) {
      preferredId = 'library-spiral';
    } else if (fromRoom === 'Garden' || toRoom === 'Garden') {
      preferredId = 'outdoor-basement';
    } else if (fromRoom === 'Tearoom' || toRoom === 'Tearoom') {
      preferredId = 'sw-roof-stairs';
    } else if (
      fromRoom === 'Kitchen' ||
      toRoom === 'Kitchen' ||
      fromRoom === 'Wine Cellar' ||
      toRoom === 'Wine Cellar' ||
      fromRoom === 'Pantry' ||
      toRoom === 'Pantry'
    ) {
      preferredId = 'kitchen-stairs';
    } else if (
      (fromFloor.key === 'Hintz1f' && toFloor.key === 'Hintz2fa') ||
      (fromFloor.key === 'Hintz2fa' && toFloor.key === 'Hintz1f')
    ) {
      preferredId = 'central-1f-2f';
    } else if (
      (fromFloor.key === 'Hintz2fa' && toFloor.key === 'HintzRoof') ||
      (fromFloor.key === 'HintzRoof' && toFloor.key === 'Hintz2fa')
    ) {
      preferredId = 'central-2f-roof';
    }

    const candidateIds = preferredId && STAIR_APPROACHES[preferredId]?.[fromFloor.key] && STAIR_APPROACHES[preferredId]?.[toFloor.key]
      ? [preferredId]
      : Object.keys(STAIR_APPROACHES).filter(
          id => STAIR_APPROACHES[id][fromFloor.key] && STAIR_APPROACHES[id][toFloor.key]
        );

    if (candidateIds.length === 0) return null;

    const { ox, oy } = Importer.getSceneOriginOffset(activeScene);
    const levels = Array.from(activeScene.levels || []);
    const toLevelDoc = levels.find(
      l => l.getFlag?.(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.FLOOR_KEY) === toFloor.key || l.name === toFloor.name
    );
    const tokenFields = foundry?.documents?.BaseToken?.schema?.fields || {};

    let best = null;
    let bestScore = Infinity;
    for (const stairId of candidateIds) {
      const depList = STAIR_APPROACHES[stairId][fromFloor.key];
      const arrList = STAIR_APPROACHES[stairId][toFloor.key];
      for (const [dx, dy] of depList) {
        const px = dx + ox;
        const py = dy + oy;
        const d1 = Math.hypot(px - (startDoc.x ?? 0), py - (startDoc.y ?? 0));
        for (const [ax, ay] of arrList) {
          const qx = ax + ox;
          const qy = ay + oy;
          const d2 = Math.hypot(qx - placement.x, qy - placement.y);
          if (d1 + d2 < bestScore) {
            bestScore = d1 + d2;
            const arrivePatch = { x: qx, y: qy, elevation: endElev };
            if (placement.level) arrivePatch.level = placement.level;
            else if ('level' in tokenFields && toLevelDoc) arrivePatch.level = toLevelDoc.id;
            best = {
              stairId,
              departApproach: { x: px, y: py, elevation: startElev },
              arriveApproach: arrivePatch
            };
          }
        }
      }
    }

    return best;
  }

  /**
   * Computes collision-free, Stair-Zone-avoiding Foundry V14 movement waypoints (action: 'walk') for a same-floor move.
   * Uses the 100px grid A* pathfinder first, falling back to doorway-portal snapping if a custom GM wall blocks all grid routes.
   * @param {TokenDocument|Token} tokenDoc
   * @param {{x:number,y:number,elevation:number}} placement
   * @param {Object} [options]
   * @returns {Array<{x:number,y:number,elevation:number,action:string,snapped:boolean}>}
   */
  static computeMoveWaypoints(tokenDoc, placement, { fromRoom = null, viaHallway = null, toRoom = null, scene = canvas?.scene } = {}) {
    const doc = tokenDoc?.document || tokenDoc;
    const activeScene = scene || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const elev = placement.elevation ?? doc?.elevation ?? 0;

    const gridPath = this.findGridWalkPath(
      { x: doc?.x ?? placement.x, y: doc?.y ?? placement.y },
      { x: placement.x, y: placement.y },
      elev,
      activeScene
    );
    if (gridPath && gridPath.length > 0) {
      return gridPath;
    }

    const wPx = (doc?.width || 1) * gridSize;
    const hPx = (doc?.height || 1) * gridSize;

    const rawWaypoints = [];
    const curPt = { x: (doc?.x ?? 0) + wPx / 2, y: (doc?.y ?? 0) + hPx / 2 };

    if (fromRoom && toRoom && fromRoom !== toRoom) {
      if (viaHallway) {
        const p1 = this.#findPortalBetween(fromRoom, viaHallway, curPt, elev, activeScene);
        const hallEntry = p1 ? this.#snapPointInsideRoom(p1, viaHallway, elev, activeScene) : null;
        if (p1) {
          rawWaypoints.push(this.#snapPointInsideRoom(p1, fromRoom, elev, activeScene));
          rawWaypoints.push(hallEntry);
        }
        const hallRef = p1 || curPt;
        const p2 = this.#findPortalBetween(viaHallway, toRoom, hallRef, elev, activeScene);
        if (p2) {
          const hallExit = this.#snapPointInsideRoom(p2, viaHallway, elev, activeScene);
          const corner = this.#findClearCornerInHallway(
            hallEntry || { x: doc?.x ?? 0, y: doc?.y ?? 0 },
            hallExit,
            viaHallway,
            elev,
            activeScene
          );
          if (corner) rawWaypoints.push(corner);
          rawWaypoints.push(hallExit);
          rawWaypoints.push(this.#snapPointInsideRoom(p2, toRoom, elev, activeScene));
        }
      } else {
        const p1 = this.#findPortalBetween(fromRoom, toRoom, curPt, elev, activeScene);
        if (p1) {
          const fromSnap = this.#snapPointInsideRoom(p1, fromRoom, elev, activeScene);
          const toSnap = this.#snapPointInsideRoom(p1, toRoom, elev, activeScene);
          if (TRANSIT_SPACES.includes(fromRoom)) {
            const preCorner = this.#findClearCornerInHallway(
              { x: doc?.x ?? 0, y: doc?.y ?? 0 },
              fromSnap,
              fromRoom,
              elev,
              activeScene
            );
            if (preCorner) rawWaypoints.push(preCorner);
          }
          rawWaypoints.push(fromSnap);
          rawWaypoints.push(toSnap);
          if (TRANSIT_SPACES.includes(toRoom)) {
            const postCorner = this.#findClearCornerInHallway(
              toSnap,
              { x: placement.x, y: placement.y },
              toRoom,
              elev,
              activeScene
            );
            if (postCorner) rawWaypoints.push(postCorner);
          }
        }
      }
    }

    rawWaypoints.push({ x: placement.x, y: placement.y, elevation: elev, action: 'walk', snapped: true });

    const deduped = [];
    for (const wp of rawWaypoints) {
      const prev = deduped[deduped.length - 1];
      if (!prev && wp.x === doc?.x && wp.y === doc?.y) continue;
      if (prev && prev.x === wp.x && prev.y === wp.y) continue;
      deduped.push({ ...wp, action: 'walk', snapped: true });
    }

    if (deduped.length === 0) {
      deduped.push({ x: placement.x, y: placement.y, elevation: elev, action: 'walk', snapped: true });
    }
    return deduped;
  }

  /**
   * Moves a single token using V14 'walk' grid waypoints that steer cleanly through unlocked doorways
   * and around walls, pillars, and Stair Zones across ALL 4 levels (so Players on any floor see full animated
   * walking even when the GM is viewing a different level). On cross-floor moves, walks to the departure stair
   * landing, switches levels outside the Stair Zone, and walks from the arrival stair landing to the room.
   * @param {TokenDocument|Token} tokenDoc
   * @param {{x:number,y:number,elevation:number,level?:string}} placement
   * @param {Object} [options]
   * @returns {Promise<boolean>}
   */
  static async executeTokenMove(tokenDoc, placement, { fromRoom = null, viaHallway = null, toRoom = null, scene = canvas?.scene } = {}) {
    const doc = tokenDoc?.document || tokenDoc;
    if (!doc || !placement) return false;

    const activeScene = scene || doc?.parent || canvas?.scene;
    const gridSize = activeScene?.grid?.size || canvas?.grid?.size || 100;
    const targetElev = placement.elevation ?? doc.elevation ?? 0;
    const targetLevel = placement.level;
    const isCrossFloor = (doc.elevation ?? 0) !== targetElev || (targetLevel && doc.level !== targetLevel);
    const activeLevelId = canvas?.level?.id ?? canvas?.scene?.activeLevel?.id ?? null;
    const isHeadlessSim = activeLevelId === 'headless-sim';

    if (isHeadlessSim) {
      await doc.update(placement, { teleport: true, animate: false });
      return true;
    }

    const hasLiveCanvasTicker = Boolean(canvas?.app?.ticker || globalThis.PIXI);
    const getDocLevelId = () => (typeof doc.level === 'string' ? doc.level : doc.level?.id) || null;
    const isOnGmViewedLevel = () => {
      const curLvl = getDocLevelId();
      if (activeLevelId) return !curLvl || curLvl === activeLevelId;
      return doc.object !== undefined ? Boolean(doc.object && doc.object.visible !== false) : true;
    };

    const computeWalkDurationMs = (startX, startY, wps) => {
      let distPx = 0;
      let px = startX;
      let py = startY;
      for (const wp of wps) {
        distPx += Math.hypot((wp.x ?? px) - px, (wp.y ?? py) - py);
        px = wp.x ?? px;
        py = wp.y ?? py;
      }
      const walkSpeed = Number(globalThis.CONFIG?.Token?.movement?.defaultSpeed) || 6;
      return Math.min(4000, Math.round((distPx / gridSize) * (1000 / walkSpeed)));
    };

    const resolveWalkAction = () => {
      const actions = globalThis.CONFIG?.Token?.movement?.actions;
      if (actions && !('walk' in actions)) return undefined;
      return 'walk';
    };
    const walkAction = resolveWalkAction();
    const withWalkAction = (wps) =>
      (wps || []).map(wp => {
        const clean = { ...wp, snapped: true };
        if (walkAction) clean.action = walkAction;
        else delete clean.action;
        return clean;
      });

    const waitLocalAnimationSettled = async (budgetMs = 2500) => {
      const deadline = Date.now() + Math.max(250, budgetMs);
      for (let guard = 0; guard < 30; guard++) {
        const rem = deadline - Date.now();
        if (rem <= 0) {
          doc.stopMovement?.();
          break;
        }
        const finishedPromise = doc.movement?.finished;
        const animPromise = doc.object?.movementAnimationPromise;
        const pixiAnim = globalThis.CanvasAnimation?.getAnimation?.(doc.object?.animationName)?.promise;
        const activePromises = [finishedPromise, animPromise, pixiAnim].filter(Boolean);
        if (activePromises.length === 0) break;

        const outcome = await this.#awaitWithTimeout(Promise.allSettled(activePromises), rem);
        if (outcome === '__hm_timeout__') {
          doc.stopMovement?.();
          break;
        }
        if ((doc.movement?.pending?.waypoints?.length ?? 0) > 0 && Date.now() + 30 < deadline) {
          await new Promise(resolve => setTimeout(resolve, 25));
          continue;
        }
        break;
      }
    };

    const runAnimatedUpdateSteps = async (stepList, floorElev, { skipLocalAnimWait = false } = {}) => {
      for (const stepWp of stepList) {
        if (Math.abs((doc.x ?? 0) - stepWp.x) <= 1 && Math.abs((doc.y ?? 0) - stepWp.y) <= 1) continue;
        const prevX = doc.x ?? stepWp.x;
        const prevY = doc.y ?? stepWp.y;
        const stepMs = computeWalkDurationMs(prevX, prevY, [stepWp]);
        await this.#awaitWithTimeout(
          doc.update(
            { x: stepWp.x, y: stepWp.y, elevation: stepWp.elevation ?? floorElev },
            { animate: true }
          ),
          1500
        );
        if (!skipLocalAnimWait && isOnGmViewedLevel()) {
          await waitLocalAnimationSettled(stepMs + 500);
        } else if (hasLiveCanvasTicker && stepMs > 15) {
          await new Promise(resolve => setTimeout(resolve, stepMs));
        }
        if (doc.x === prevX && doc.y === prevY) break;
      }
    };

    const runSingleLegWaypoints = async (rawWps, floorElev) => {
      const wps = withWalkAction(rawWps);
      if (wps.length === 0) return;
      const goalWp = wps[wps.length - 1];

      // On floors NOT currently rendered on the GM's canvas, broadcast corner-by-corner { animate: true }
      // updates paced at token walk speed so Players watching that floor see smooth walking (and doors opening/closing!)
      if (!isOnGmViewedLevel()) {
        await runAnimatedUpdateSteps(wps, floorElev, { skipLocalAnimWait: true });
        return;
      }

      const startX = doc.x ?? goalWp.x;
      const startY = doc.y ?? goalWp.y;
      const expectedTotalMs = computeWalkDurationMs(startX, startY, wps);
      let moveTimedOut = false;

      if (typeof doc.move === 'function') {
        try {
          const moveRes = await this.#awaitWithTimeout(
            doc.move(wps, {
              method: 'api',
              showRuler: false,
              constrainOptions: { ignoreWalls: false, ignoreCost: true }
            }),
            expectedTotalMs + 900
          );
          if (moveRes === '__hm_timeout__') {
            moveTimedOut = true;
            doc.stopMovement?.();
          } else {
            await waitLocalAnimationSettled(expectedTotalMs + 600);
          }
        } catch (err) {
          console.debug(`${HINTZ_MANOR.TITLE} | TokenDocument.move warning (${doc.name}):`, err);
        }
      }

      const reachedGoal =
        Math.abs((doc.x ?? 0) - goalWp.x) <= 1 &&
        Math.abs((doc.y ?? 0) - goalWp.y) <= 1 &&
        (doc.elevation ?? 0) === floorElev;

      if (!reachedGoal) {
        const remaining =
          this.findGridWalkPath(
            { x: doc.x ?? goalWp.x, y: doc.y ?? goalWp.y },
            { x: goalWp.x, y: goalWp.y },
            floorElev,
            activeScene
          ) || [goalWp];
        await runAnimatedUpdateSteps(remaining, floorElev, { skipLocalAnimWait: moveTimedOut });
      }
    };

    const runDoorAwareWalk = async (startPt, goalPt, floorElev, fallbackWaypoints = null) => {
      const legs = this.#buildDoorAwareWalkLegs(startPt, goalPt, floorElev, activeScene, fallbackWaypoints);
      for (const leg of legs) {
        if (!leg.waypoints || leg.waypoints.length === 0) continue;
        if (leg.doors && leg.doors.length > 0) {
          const leases = await this.#acquireTempDoorLeases(leg.doors, activeScene);
          try {
            await runSingleLegWaypoints(leg.waypoints, floorElev);
          } finally {
            await this.#releaseTempDoorLeases(leases, activeScene);
          }
        } else {
          await runSingleLegWaypoints(leg.waypoints, floorElev);
        }
      }
    };

    if (isCrossFloor) {
      const transition = this.resolveStairTransition(fromRoom, toRoom, doc, placement, activeScene);
      if (transition?.departApproach) {
        const dep = transition.departApproach;
        if (Math.abs((doc.x ?? 0) - dep.x) > 1 || Math.abs((doc.y ?? 0) - dep.y) > 1) {
          await runDoorAwareWalk({ x: doc.x ?? dep.x, y: doc.y ?? dep.y }, dep, dep.elevation);
        }
      }

      if (transition?.arriveApproach) {
        const arr = transition.arriveApproach;
        await this.#awaitWithTimeout(doc.update(arr, { teleport: true, animate: false }), 2000);
        if (Math.abs(arr.x - placement.x) > 1 || Math.abs(arr.y - placement.y) > 1) {
          await runDoorAwareWalk({ x: arr.x, y: arr.y }, { x: placement.x, y: placement.y }, targetElev);
        }
      } else {
        await this.#awaitWithTimeout(doc.update(placement, { teleport: true, animate: false }), 2000);
      }

      const crossArrived =
        Math.abs((doc.x ?? 0) - placement.x) <= 1 &&
        Math.abs((doc.y ?? 0) - placement.y) <= 1 &&
        (doc.elevation ?? 0) === targetElev;
      if (!crossArrived) {
        await this.#awaitWithTimeout(doc.update(placement, { teleport: true, animate: false }), 2000);
      }
      return true;
    }

    const fallbackWaypoints = this.computeMoveWaypoints(doc, placement, {
      fromRoom,
      viaHallway,
      toRoom,
      scene: activeScene
    });

    await runDoorAwareWalk(
      { x: doc.x ?? placement.x, y: doc.y ?? placement.y },
      { x: placement.x, y: placement.y },
      targetElev,
      fallbackWaypoints
    );

    const arrived =
      Math.abs((doc.x ?? 0) - placement.x) <= 1 &&
      Math.abs((doc.y ?? 0) - placement.y) <= 1 &&
      (doc.elevation ?? 0) === targetElev;

    if (!arrived) {
      await this.#awaitWithTimeout(doc.update(placement, { teleport: true, animate: false }), 2000);
    }
    return true;
  }

  /**
   * Moves a single token into an unoccupied grid cell inside target roomName, updating elevation & level.
   * @param {TokenDocument|Token} tokenDoc
   * @param {string} roomName
   * @param {Set<string>|null} [reservedCells=null]
   * @returns {Promise<boolean>}
   */
  static async moveTokenToRoom(tokenDoc, roomName, reservedCells = null) {
    const doc = tokenDoc?.document || tokenDoc;
    const scene = doc?.parent || canvas?.scene;
    if (!doc || !scene) return false;

    const fromRoom = this.getRoomAt(doc);
    const occupied = reservedCells || new Set();
    if (!reservedCells) {
      for (const t of Array.from(scene.tokens || [])) {
        if (t.id !== doc.id && !t.hidden) {
          occupied.add(`${t.x},${t.y},${t.elevation ?? 0}`);
        }
      }
    }

    const placement = this.findOpenCellInRoom(doc, roomName, occupied, scene, { fromRoom });
    if (!placement) return false;

    return this.executeTokenMove(doc, placement, {
      fromRoom,
      toRoom: roomName,
      scene
    });
  }

  /**
   * Executes one batch "Manor Phase" round for Lord Hintz (while alive) + all active cast NPCs:
   * plans moves, atomically updates token positions without stacking, logs witness sightings
   * (including hallway transit), and evaluates emergent solo visits / murder / hiding / discovery.
   * @param {Object} [options]
   * @param {number|null} [options.roundNumber=null]
   * @param {'combat'|'manual'} [options.source='manual']
   * @returns {Promise<{executed: boolean, reason?: string, round?: number, movedCount?: number, results?: Array, murderSolution?: Object|null}>}
   */
  static async executeNPCRound({ roundNumber = null, source = 'manual' } = {}) {
    if (!game.user?.isGM || !canvas?.ready || !canvas.scene) {
      return { executed: false, reason: 'not_ready' };
    }

    return this._enqueue(async () => {
      const gmState = await this.getGMState();
      const phase = gmState.phase;
      if (
        phase !== HINTZ_MANOR.PHASES.PRE_MURDER &&
        phase !== HINTZ_MANOR.PHASES.WEAPON_HIDING &&
        phase !== HINTZ_MANOR.PHASES.BODY_DISCOVERED
      ) {
        return { executed: false, reason: 'inactive_phase' };
      }

      if (source === 'combat' && roundNumber != null && gmState.lastExecutedCombatRound === roundNumber) {
        return { executed: false, reason: 'already_ran_round' };
      }

      const prevRound = gmState.manorRound || 1;
      const nextRound = source === 'combat' && roundNumber != null
        ? Math.max(roundNumber, prevRound)
        : prevRound + 1;

      for (const v of gmState.soloVisits || []) {
        if (v.provisionalManual) delete v.provisionalManual;
      }

      const preMoveRooms = this.#captureSceneTokenRooms(canvas.scene);
      const activeSet = new Set(gmState.activeNpcIds || []);
      const allTokenDocs = this.getSceneTokenDocs(canvas.scene);
      const movingTokens = allTokenDocs.filter(doc => {
        if (doc.hidden || this.isPlayerToken(doc)) return false;
        const npcId = this.getNpcIdForToken(doc);
        if (!npcId) return false;
        if (npcId === 'lord-hintz') return !gmState.solution;
        return activeSet.size === 0 || activeSet.has(npcId);
      });

      const movingIds = new Set(movingTokens.map(t => t.id));
      const reservedCells = new Set();
      const projectedOccupantsByRoom = new Map();
      const addProjected = (roomName, entry) => {
        if (!roomName) return;
        if (!projectedOccupantsByRoom.has(roomName)) projectedOccupantsByRoom.set(roomName, []);
        projectedOccupantsByRoom.get(roomName).push(entry);
      };

      for (const doc of allTokenDocs) {
        if (!doc.hidden && !movingIds.has(doc.id)) {
          reservedCells.add(`${doc.x},${doc.y},${doc.elevation ?? 0}`);
          addProjected(this.getRoomAt(doc), {
            tokenId: doc.id,
            name: doc.name,
            isPlayer: this.isPlayerToken(doc)
          });
        }
      }

      // Plan Guests & Staff in shuffled order first, then plan Lord Hintz LAST so he sees group destinations
      const nonHostTokens = [];
      const hostTokens = [];
      for (const tok of movingTokens) {
        if (this.getNpcIdForToken(tok) === 'lord-hintz') hostTokens.push(tok);
        else nonHostTokens.push(tok);
      }
      for (let i = nonHostTokens.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [nonHostTokens[i], nonHostTokens[j]] = [nonHostTokens[j], nonHostTokens[i]];
      }
      const orderedMovingTokens = [...nonHostTokens, ...hostTokens];

      const planned = [];
      const plannedThisRound = [];
      for (const tokenDoc of orderedMovingTokens) {
        const doc = tokenDoc.document || tokenDoc;
        const fromRoom = this.getRoomAt(doc);
        const plan = await this.planNPCMovement(doc, gmState, canvas.scene, {
          currentRound: nextRound,
          plannedThisRound,
          projectedOccupantsByRoom
        });
        const targetRoom = plan.suggestedRoom || fromRoom;
        planned.push({ token: doc, fromRoom, plan, targetRoom });
        plannedThisRound.push({
          tokenId: doc.id,
          npcId: this.getNpcIdForToken(doc),
          actorName: doc.name,
          fromRoom,
          toRoom: targetRoom,
          viaHallway: plan.viaHallway
        });
        addProjected(targetRoom, {
          tokenId: doc.id,
          name: doc.name,
          isPlayer: false
        });
      }

      // Reserve staying tokens' cells BEFORE assigning cells to moving tokens to prevent stacking
      for (const entry of planned) {
        if (entry.targetRoom === entry.fromRoom) {
          const doc = entry.token.document || entry.token;
          reservedCells.add(`${doc.x},${doc.y},${doc.elevation ?? 0}`);
        }
      }

      const results = [];
      for (const entry of planned) {
        const { token, fromRoom, plan, targetRoom } = entry;
        const doc = token.document || token;
        if (targetRoom !== fromRoom) {
          const cell = this.findOpenCellInRoom(
            doc,
            targetRoom,
            reservedCells,
            canvas.scene,
            { fromRoom, viaHallway: plan.viaHallway }
          );
          if (cell) {
            if (plan.usedKillerDetour && gmState.solution) {
              gmState.solution.killerDetourUsed = true;
            }
            results.push({
              token: doc,
              npcId: this.getNpcIdForToken(doc),
              fromRoom,
              toRoom: targetRoom,
              viaHallway: plan.viaHallway,
              pathReason: plan.pathReason,
              placement: cell,
              moved: true
            });
            continue;
          }
        }

        reservedCells.add(`${doc.x},${doc.y},${doc.elevation ?? 0}`);
        results.push({
          token: doc,
          npcId: this.getNpcIdForToken(doc),
          fromRoom,
          toRoom: fromRoom,
          viaHallway: null,
          pathReason: plan.pathReason,
          placement: null,
          moved: false
        });
      }

      const movingResults = results.filter(r => r.moved && r.placement);
      if (movingResults.length > 0) {
        this._suppressTokenHook = true;
        try {
          await Promise.all(
            movingResults.map(res =>
              this.executeTokenMove(res.token.document || res.token, res.placement, {
                fromRoom: res.fromRoom,
                viaHallway: res.viaHallway,
                toRoom: res.toRoom,
                scene: canvas.scene
              })
            )
          );
        } finally {
          await this.#forceCloseAllTempDoorLeases(canvas.scene);
          this._suppressTokenHook = false;
        }
      }

      gmState.manorRound = nextRound;
      if (source === 'combat' && roundNumber != null) {
        gmState.lastExecutedCombatRound = roundNumber;
      }

      const postMoveRooms = this.#captureSceneTokenRooms(canvas.scene);
      const hallwayTravelers = new Map();
      for (const res of results) {
        if (!res.moved || !res.viaHallway) continue;
        const d = res.token.document || res.token;
        if (!hallwayTravelers.has(res.viaHallway)) hallwayTravelers.set(res.viaHallway, []);
        hallwayTravelers.get(res.viaHallway).push(d);
      }

      const publicState = this.getPublicState();
      const witnessLogs = publicState.playerWitnessLogs || [];
      let publicDirty = false;

      for (const res of results) {
        const doc = res.token.document || res.token;
        const visibleTokens = this.getVisibleTokensFor(doc);
        const coOccupants = this.getTokensInRoom(res.toRoom, doc.id);
        const observerMap = new Map();

        for (const t of coOccupants) {
          observerMap.set(t.id, this.#buildWitnessDescriptor(t, res.toRoom, 'co_occupant'));
        }
        for (const t of visibleTokens) {
          if (!observerMap.has(t.id)) {
            observerMap.set(t.id, this.#buildWitnessDescriptor(t, postMoveRooms[t.id] || this.getRoomAt(t), 'sightline'));
          }
        }
        const destWitnesses = Array.from(observerMap.values());

        const transitWitnessMap = new Map();
        if (res.viaHallway) {
          for (const t of allTokenDocs) {
            if (!t || t.hidden || t.id === doc.id) continue;
            const inHallBefore = preMoveRooms[t.id] === res.viaHallway;
            const inHallAfter = postMoveRooms[t.id] === res.viaHallway;
            const alsoPassedThrough = (hallwayTravelers.get(res.viaHallway) || []).some(h => h.id === t.id);
            if (inHallBefore || inHallAfter || alsoPassedThrough) {
              transitWitnessMap.set(t.id, this.#buildWitnessDescriptor(t, res.viaHallway, 'transit'));
            }
          }
        }
        const transitWitnesses = Array.from(transitWitnessMap.values());

        const observedActors = this.#mergeDescriptors(destWitnesses, transitWitnesses);

        const trackingEvent = {
          id: foundry.utils.randomID(),
          timestamp: Date.now(),
          round: nextRound,
          source: 'auto',
          actorKey: this.getActorKeyForToken(doc),
          tokenId: doc.id,
          actorName: doc.name || 'Unknown',
          tokenColor: this.#resolveTokenDisplayColor(doc),
          isNPC: true,
          action: res.moved ? 'entered' : 'lingered',
          fromRoom: res.fromRoom,
          viaHallway: res.viaHallway,
          toRoom: res.toRoom,
          isSoloWeaponVisit: false,
          destWitnesses,
          transitWitnesses,
          observedActors
        };
        this.#pushTrackingAndTurnLog(gmState, trackingEvent, res.pathReason);

        const hallwayPlayers = transitWitnesses.filter(w => w.isPlayer);
        const witnessedAtDest = destWitnesses.some(w => w.isPlayer);

        if (witnessedAtDest || hallwayPlayers.length > 0) {
          const viewerNames = Array.from(
            new Set([
              ...destWitnesses.filter(w => w.isPlayer).map(w => w.name),
              ...hallwayPlayers.map(w => `${w.name} (in ${res.viaHallway})`)
            ])
          );
          witnessLogs.push({
            round: nextRound,
            actorName: doc.name || 'Unknown',
            room: res.toRoom,
            witnesses: viewerNames.join(', ') || 'None in sight'
          });
          publicDirty = true;
        }
      }

      gmState.lastRoundRooms = postMoveRooms;

      if (publicDirty) {
        if (witnessLogs.length > 250) witnessLogs.splice(0, witnessLogs.length - 250);
        publicState.playerWitnessLogs = witnessLogs;
        await this.savePublicState(publicState);
      }

      const murderSolution = await this.#evaluateTurnEventsInternal(gmState, { source: 'auto' });
      return {
        executed: true,
        round: nextRound,
        movedCount: movingResults.length,
        totalActiveCount: results.length,
        lingeredCount: results.length - movingResults.length,
        results,
        murderSolution
      };
    });
  }

  // --- BIDIRECTIONAL TRACKING & WITNESS SHEET QUERIES ---

  /**
   * Resolves all tracked characters (active NPCs + Lord Hintz + placed/logged Players)
   * with stable actorKey, display color, and current room.
   * @param {Object} gmState
   * @param {Scene} [scene=canvas?.scene]
   * @returns {Array<{actorKey: string, name: string, role: string, tokenColor: string|null, isNPC: boolean, currentRoom: string}>}
   */
  static getTrackedCharacters(gmState, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const activeSet = new Set(gmState?.activeNpcIds || []);
    const byKey = new Map();

    for (const npc of NPC_ROSTER) {
      if (npc.id !== 'lord-hintz' && activeSet.size > 0 && !activeSet.has(npc.id)) continue;
      const tok = this.findTokenForNPC(npc.id, npc.name, activeScene);
      byKey.set(npc.id, {
        actorKey: npc.id,
        name: tok?.name || npc.name,
        role: npc.role,
        tokenColor: npc.tokenColor,
        isNPC: true,
        currentRoom: tok ? this.getRoomAt(tok, activeScene) : npc.startingRoom
      });
    }

    for (const doc of this.getSceneTokenDocs(activeScene)) {
      if (!doc || doc.hidden || !this.isPlayerToken(doc)) continue;
      const actorKey = this.getActorKeyForToken(doc);
      byKey.set(actorKey, {
        actorKey,
        name: doc.name || 'Player',
        role: 'Player',
        tokenColor: this.#resolveTokenDisplayColor(doc),
        isNPC: false,
        currentRoom: this.getRoomAt(doc, activeScene)
      });
    }

    for (const ev of gmState?.trackingEvents || []) {
      const k = ev.actorKey || ev.tokenId;
      if (k && !byKey.has(k)) {
        byKey.set(k, {
          actorKey: k,
          name: ev.actorName || 'Unknown',
          role: ev.isNPC ? 'NPC' : 'Player',
          tokenColor: ev.tokenColor || null,
          isNPC: Boolean(ev.isNPC),
          currentRoom: ev.toRoom || 'Unknown'
        });
      }
    }

    return Array.from(byKey.values());
  }

  /**
   * Formats a readable movement phrase for a trackingEvent.
   */
  static #formatEventMoveSummary(ev) {
    if (!ev) return '';
    if (ev.action === 'started') return `Started in ${ev.toRoom}`;
    if (ev.action === 'entered') {
      if (ev.viaHallway) {
        return `Passed through ${ev.viaHallway} → Entered ${ev.toRoom}${ev.fromRoom ? ` (from ${ev.fromRoom})` : ''}`;
      }
      return `Entered ${ev.toRoom}${ev.fromRoom ? ` (from ${ev.fromRoom})` : ''}`;
    }
    return `Lingered in ${ev.toRoom}`;
  }

  /**
   * Formats source code into a concise GM label.
   */
  static #formatSourceLabel(source) {
    if (source === 'gm_manual') return 'GM Manual';
    if (source === 'auto') return 'Auto';
    if (source === 'player') return 'Player';
    return 'Start';
  }

  /**
   * Checks whether a trackingEvent belongs to a character descriptor or key/name.
   */
  static #matchesDescriptor(desc, actorKey, charName, tokenId) {
    if (!desc) return false;
    if (actorKey && desc.actorKey && desc.actorKey === actorKey) return true;
    if (tokenId && desc.tokenId && desc.tokenId === tokenId) return true;
    if (charName && desc.name && desc.name === charName) return true;
    return false;
  }

  /**
   * Builds a complete round-by-round Travel & Witness Dossier for one selected character.
   * Bidirectionally includes sightings witnessed BOTH when this character moved AND when others moved past them.
   * @param {string} actorKey
   * @param {Object} gmState
   * @param {Scene} [scene=canvas?.scene]
   */
  static getCharacterHistory(actorKey, gmState, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const chars = this.getTrackedCharacters(gmState, activeScene);
    const meta = chars.find(c => c.actorKey === actorKey) || {
      actorKey,
      name: NPC_ROSTER.find(n => n.id === actorKey)?.name || actorKey,
      role: 'Character',
      tokenColor: NPC_ROSTER.find(n => n.id === actorKey)?.tokenColor || null,
      isNPC: true,
      currentRoom: 'Unknown'
    };

    const tok = meta.isNPC ? this.findTokenForNPC(actorKey, meta.name, activeScene) : null;
    const tokenId = tok?.id || (actorKey.startsWith('player:') ? actorKey.slice(7) : null);
    const events = gmState?.trackingEvents || [];

    const maxRound = Math.max(
      this.getCurrentRound(gmState),
      ...events.map(e => e.round || 1),
      0
    );

    const rounds = [];
    const visitedRooms = [];
    const visitedSet = new Set();
    const seenPeople = new Set();

    for (let r = 1; r <= maxRound; r++) {
      const roundEvents = events.filter(e => (e.round || 1) === r);
      const ownEvents = roundEvents.filter(
        e => e.actorKey === actorKey || (tokenId && e.tokenId === tokenId) || e.actorName === meta.name
      );

      for (const oe of ownEvents) {
        if (oe.toRoom && !visitedSet.has(oe.toRoom)) {
          visitedSet.add(oe.toRoom);
          visitedRooms.push(oe.toRoom);
        }
        if (oe.viaHallway && !visitedSet.has(oe.viaHallway)) {
          visitedSet.add(oe.viaHallway);
          visitedRooms.push(oe.viaHallway);
        }
      }

      const witnessedMap = new Map();
      const addWitnessed = (text, how = 'presence') => {
        if (!text) return;
        if (!witnessedMap.has(text)) witnessedMap.set(text, how);
      };

      // 1. Outgoing observations from own moves
      for (const oe of ownEvents) {
        for (const obs of oe.observedActors || []) {
          if (obs.name && obs.name !== meta.name) seenPeople.add(obs.name);
          if (obs.how === 'transit') {
            addWitnessed(`Saw ${obs.name} pass through ${oe.viaHallway || obs.room}`, 'transit');
          } else {
            addWitnessed(
              `Saw ${obs.name} in ${obs.room}${oe.toRoom === obs.room ? ' (same room)' : ` (from ${oe.toRoom})`}`,
              'presence'
            );
          }
        }
      }

      // 2. Incoming bidirectional sightings: others who entered/passed within sight of this character
      for (const ev of roundEvents) {
        if (ev.actorKey === actorKey || ev.actorName === meta.name) continue;
        const tWit = (ev.transitWitnesses || []).find(w => this.#matchesDescriptor(w, actorKey, meta.name, tokenId));
        if (tWit) {
          seenPeople.add(ev.actorName);
          addWitnessed(`Saw ${ev.actorName} pass through ${ev.viaHallway || tWit.room} (from ${tWit.room})`, 'entry');
        }
        const dWit = (ev.destWitnesses || []).find(w => this.#matchesDescriptor(w, actorKey, meta.name, tokenId));
        if (dWit) {
          seenPeople.add(ev.actorName);
          if (ev.action === 'entered') {
            addWitnessed(
              `Saw ${ev.actorName} enter ${ev.toRoom}${ev.fromRoom ? ` (from ${ev.fromRoom})` : ''} (while in ${dWit.room})`,
              'entry'
            );
          } else {
            addWitnessed(`Saw ${ev.actorName} in ${ev.toRoom} (while in ${dWit.room})`, 'presence');
          }
        }
      }

      // 3. Who witnessed this character in round R
      const witnessedBySet = new Set();
      for (const oe of ownEvents) {
        for (const w of oe.transitWitnesses || []) {
          witnessedBySet.add(`${w.name} (in ${oe.viaHallway || w.room})`);
        }
        for (const w of oe.destWitnesses || []) {
          witnessedBySet.add(`${w.name} (in ${w.room})`);
        }
      }
      for (const ev of roundEvents) {
        if (ev.actorKey === actorKey || ev.actorName === meta.name) continue;
        if ((ev.observedActors || []).some(o => this.#matchesDescriptor(o, actorKey, meta.name, tokenId))) {
          witnessedBySet.add(`${ev.actorName} (in ${ev.toRoom})`);
        }
      }

      if (ownEvents.length > 0 || witnessedMap.size > 0 || witnessedBySet.size > 0) {
        const lastEv = ownEvents[ownEvents.length - 1] || null;
        rounds.push({
          round: r,
          moves: ownEvents.map(oe => ({
            summary: this.#formatEventMoveSummary(oe),
            sourceLabel: this.#formatSourceLabel(oe.source),
            isManual: oe.source === 'gm_manual',
            isSoloWeaponVisit: Boolean(oe.isSoloWeaponVisit),
            toRoom: oe.toRoom
          })),
          settledRoom: lastEv?.toRoom || null,
          witnessedList: Array.from(witnessedMap.entries()).map(([text, kind]) => ({ text, kind })),
          witnessedByList: Array.from(witnessedBySet)
        });
      }
    }

    const soloVisits = (gmState?.soloVisits || [])
      .filter(v => v.npcId === actorKey || v.npcName === meta.name)
      .map(v => `${v.room} (R${v.round})`);

    return {
      ...meta,
      soloVisitsText: soloVisits.length > 0 ? soloVisits.join(', ') : 'None yet',
      roomsVisitedText: visitedRooms.length > 0 ? visitedRooms.join(', ') : meta.currentRoom,
      allPeopleSeen: Array.from(seenPeople),
      rounds
    };
  }

  /**
   * Builds the Round-by-Round Master Witness Sheet showing every active character's moves and sightings per round.
   * @param {Object} gmState
   * @param {Object} [options]
   * @param {string|number} [options.roundFilter='all']
   * @param {boolean} [options.entriesOnly=false]
   * @param {Scene} [scene=canvas?.scene]
   */
  static buildRoundWitnessMatrix(gmState, { roundFilter = 'all', entriesOnly = false } = {}, scene = canvas?.scene) {
    const activeScene = scene || canvas?.scene;
    const chars = this.getTrackedCharacters(gmState, activeScene);
    const events = gmState?.trackingEvents || [];
    const maxRound = Math.max(this.getCurrentRound(gmState), ...events.map(e => e.round || 1), 0);

    const parsedFilter = roundFilter === 'all' || roundFilter == null ? null : Number(roundFilter);
    const targetRounds = [];
    for (let r = maxRound; r >= 1; r--) {
      if (parsedFilter && r !== parsedFilter) continue;
      targetRounds.push(r);
    }

    const histories = new Map();
    for (const c of chars) {
      histories.set(c.actorKey, this.getCharacterHistory(c.actorKey, gmState, activeScene));
    }

    const result = [];
    for (const r of targetRounds) {
      const roundRows = [];
      for (const c of chars) {
        const hist = histories.get(c.actorKey);
        const rData = hist?.rounds?.find(x => x.round === r);
        if (!rData) continue;

        const hasEntryMove = rData.moves.some(m => m.summary.startsWith('Entered') || m.summary.startsWith('Passed'));
        const filteredWitnessed = entriesOnly
          ? rData.witnessedList.filter(w => w.kind === 'entry')
          : rData.witnessedList;

        if (entriesOnly && !hasEntryMove && filteredWitnessed.length === 0) continue;

        roundRows.push({
          actorKey: c.actorKey,
          name: c.name,
          role: c.role,
          tokenColor: c.tokenColor,
          isNPC: c.isNPC,
          moves: rData.moves,
          witnessedList: filteredWitnessed,
          witnessedByList: rData.witnessedByList,
          isUnwitnessed: rData.witnessedByList.length === 0
        });
      }
      if (roundRows.length > 0) {
        result.push({ round: r, rows: roundRows });
      }
    }
    return result;
  }

  /**
   * Searches the Tracking & Witness Sheet for any actor name or room name, returning:
   * - subjectSightings: every move/entry matching query + who witnessed them
   * - asWitnessSightings: every instance where an actor matching query witnessed someone else enter/pass
   * @param {Object} gmState
   * @param {Object} [options]
   * @param {string} [options.query='']
   * @param {string|number} [options.roundFilter='all']
   * @param {boolean} [options.entriesOnly=false]
   * @param {Scene} [scene=canvas?.scene]
   */
  static searchTrackingSheet(gmState, { query = '', roundFilter = 'all', entriesOnly = false } = {}, scene = canvas?.scene) {
    const cleanQuery = String(query || '').trim().toLowerCase();
    const events = gmState?.trackingEvents || [];
    const parsedRound = roundFilter === 'all' || roundFilter == null ? null : Number(roundFilter);

    if (!cleanQuery) {
      return { query: '', subjectSightings: [], asWitnessSightings: [] };
    }

    const subjectSightings = [];
    const asWitnessSightings = [];

    for (const ev of events) {
      if (parsedRound && ev.round !== parsedRound) continue;
      const isEntry = ev.action === 'entered' || Boolean(ev.viaHallway);
      if (entriesOnly && !isEntry) continue;

      const actorMatch = String(ev.actorName || '').toLowerCase().includes(cleanQuery);
      const roomMatch =
        String(ev.toRoom || '').toLowerCase().includes(cleanQuery) ||
        String(ev.fromRoom || '').toLowerCase().includes(cleanQuery) ||
        String(ev.viaHallway || '').toLowerCase().includes(cleanQuery);

      if (actorMatch || roomMatch) {
        const destList = (ev.destWitnesses || []).map(w => `${w.name} (in ${w.room})`);
        const transitList = (ev.transitWitnesses || []).map(w => `${w.name} (in ${ev.viaHallway || w.room})`);
        const allWit = Array.from(new Set([...destList, ...transitList]));
        subjectSightings.push({
          round: ev.round,
          actorKey: ev.actorKey,
          actorName: ev.actorName,
          tokenColor: ev.tokenColor,
          sourceLabel: this.#formatSourceLabel(ev.source),
          isManual: ev.source === 'gm_manual',
          movementText: this.#formatEventMoveSummary(ev),
          destWitnessText: destList.join(', '),
          transitWitnessText: transitList.join(', '),
          witnessesSummary: allWit.length > 0 ? allWit.join(', ') : 'Unwitnessed',
          isUnwitnessed: allWit.length === 0,
          isSoloWeaponVisit: Boolean(ev.isSoloWeaponVisit),
          toRoom: ev.toRoom
        });
      }

      if (!actorMatch) {
        const matchingDest = (ev.destWitnesses || []).filter(w =>
          String(w.name || '').toLowerCase().includes(cleanQuery)
        );
        const matchingTransit = (ev.transitWitnesses || []).filter(w =>
          String(w.name || '').toLowerCase().includes(cleanQuery)
        );
        for (const w of matchingTransit) {
          asWitnessSightings.push({
            round: ev.round,
            witnessName: w.name,
            witnessRoom: ev.viaHallway || w.room,
            subjectName: ev.actorName,
            subjectColor: ev.tokenColor,
            detailText: `Saw ${ev.actorName} pass through ${ev.viaHallway || w.room} toward ${ev.toRoom}`,
            sourceLabel: this.#formatSourceLabel(ev.source)
          });
        }
        for (const w of matchingDest) {
          const verb = ev.action === 'entered' ? `enter ${ev.toRoom}` : `in ${ev.toRoom}`;
          asWitnessSightings.push({
            round: ev.round,
            witnessName: w.name,
            witnessRoom: w.room,
            subjectName: ev.actorName,
            subjectColor: ev.tokenColor,
            detailText: `Saw ${ev.actorName} ${verb}${ev.fromRoom && ev.action === 'entered' ? ` (from ${ev.fromRoom})` : ''}`,
            sourceLabel: this.#formatSourceLabel(ev.source)
          });
        }
      }
    }

    return {
      query: String(query || '').trim(),
      subjectSightings: subjectSightings.reverse(),
      asWitnessSightings: asWitnessSightings.reverse()
    };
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
