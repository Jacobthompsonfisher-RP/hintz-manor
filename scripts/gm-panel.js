import { HINTZ_MANOR, MANOR_FLOORS, MANOR_SPACES, NPC_ROSTER } from './data.js';
import { Engine } from './engine.js';
import { Importer } from './importer.js';

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * GMMysteryPanel provides the GM control center for Hintz Manor in Foundry V14:
 * Active Cast Selection, 1-Click 4-Level Scene + Actor/Token Setup,
 * Scavenger Hunt & Editable Room-Weapon Manifest, Motives & Relationships,
 * Solo Visit & Sightline Logs, and 13-NPC Roster.
 */
export class GMMysteryPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    this.activeTab = 'setup';
    this.weaponFloorFilter = 'all';
  }

  static DEFAULT_OPTIONS = {
    id: 'hintz-manor-gm-panel',
    tag: 'div',
    window: {
      title: 'Hintz Manor — GM Control Center',
      icon: 'fa-solid fa-masks-theater',
      resizable: true
    },
    position: {
      width: 860,
      height: 740
    },
    actions: {
      switchTab: GMMysteryPanel._onSwitchTab,
      filterWeaponFloor: GMMysteryPanel._onFilterWeaponFloor,
      toggleActiveNpc: GMMysteryPanel._onToggleActiveNpc,
      selectAllNpcs: GMMysteryPanel._onSelectAllNpcs,
      selectGuestsPlusTwoStaff: GMMysteryPanel._onSelectGuestsPlusTwoStaff,
      oneClickSetup: GMMysteryPanel._onOneClickSetup,
      startTrackingOnly: GMMysteryPanel._onStartTrackingOnly,
      reshuffleMotives: GMMysteryPanel._onReshuffleMotives,
      importManorScene: GMMysteryPanel._onImportManorScene,
      importActors: GMMysteryPanel._onImportActors,
      spawnTokens: GMMysteryPanel._onSpawnTokens,
      preExploreFog: GMMysteryPanel._onPreExploreFog,
      advanceNpcRound: GMMysteryPanel._onAdvanceNpcRound,
      toggleAutoNpcMove: GMMysteryPanel._onToggleAutoNpcMove,
      announceBody: GMMysteryPanel._onAnnounceBody,
      resetMystery: GMMysteryPanel._onResetMystery,
      toggleItemLooted: GMMysteryPanel._onToggleItemLooted,
      addRoomItem: GMMysteryPanel._onAddRoomItem,
      editRoomItem: GMMysteryPanel._onEditRoomItem,
      removeRoomItem: GMMysteryPanel._onRemoveRoomItem,
      shareAlibi: GMMysteryPanel._onShareAlibi
    }
  };

  static PARTS = {
    main: {
      template: 'modules/hintz-manor/templates/gm-panel.hbs'
    }
  };

  async _prepareContext() {
    let gmState = await Engine.getGMState();
    if (!gmState.motives) {
      await Engine.reshuffleMotives();
      gmState = await Engine.getGMState();
    }

    const publicState = Engine.getPublicState();
    const activeSet = new Set(gmState.activeNpcIds || []);
    const turnLogs = gmState.turnLogs || [];
    const soloVisits = gmState.soloVisits || [];
    const roomItemsMap = gmState.roomItems || Engine.buildDefaultRoomItems();

    const activeCastCheckboxes = NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(npc => ({
      id: npc.id,
      name: npc.name,
      category: npc.category,
      tokenColor: npc.tokenColor,
      checked: activeSet.has(npc.id)
    }));

    const floorFilters = [
      { key: 'all', label: 'All Floors (43)', active: this.weaponFloorFilter === 'all' },
      ...MANOR_FLOORS.map(f => ({
        key: f.key,
        label: f.name,
        active: this.weaponFloorFilter === f.key
      }))
    ];

    const roomWeaponCards = MANOR_SPACES.filter(
      s => s.weaponEligible && (this.weaponFloorFilter === 'all' || s.floorKey === this.weaponFloorFilter)
    ).map(space => {
      const floorName = MANOR_FLOORS.find(f => f.key === space.floorKey)?.name || space.floorKey;
      const items = (roomItemsMap[space.name] || []).map(it => ({
        ...it,
        isAvailable: it.status === 'available',
        isLooted: it.status === 'looted_by_player',
        isMurderOrigin: it.status === 'taken_for_murder',
        isHiddenWeapon: it.status === 'hidden_murder_weapon',
        canEdit: it.status === 'available' || it.status === 'looted_by_player'
      }));
      return {
        roomName: space.name,
        floorName,
        isBedroomGroup: Boolean(space.bedroomGroup),
        items
      };
    });

    const motivesList = NPC_ROSTER.map(npc => {
      const motiveData = gmState.motives?.[npc.id] || { motive: 'Secret Alibi', secret: 'None' };
      const isKiller = gmState.solution?.killerId === npc.id;
      const isVictim = npc.id === 'lord-hintz';
      return {
        id: npc.id,
        name: npc.name,
        role: npc.role,
        tokenColor: npc.tokenColor,
        isActive: isVictim || activeSet.has(npc.id),
        isKiller,
        isVictim,
        motive: motiveData.motive,
        secret: motiveData.secret
      };
    });

    const npcKnowledge = NPC_ROSTER.map(npc => {
      const token = Engine.findTokenForNPC(npc.id, npc.name);
      const history = turnLogs.filter(
        l => l.actorName === npc.name || (token && l.tokenId === token.id)
      );
      const roomsVisited = Array.from(new Set(history.map(h => h.room)));
      const seenTokens = Array.from(new Set(history.flatMap(h => h.visibleTokenNames || [])));
      const soloRooms = Array.from(
        new Set(soloVisits.filter(v => v.npcId === npc.id).map(v => `${v.room} (R${v.round})`))
      );

      return {
        id: npc.id,
        name: npc.name,
        role: npc.role,
        isActive: npc.id === 'lord-hintz' || activeSet.has(npc.id),
        currentRoom: token ? Engine.getRoomAt(token) : `${npc.startingRoom} (unplaced)`,
        soloRooms: soloRooms.length > 0 ? soloRooms.join(', ') : 'None yet',
        roomsVisited: roomsVisited.length > 0 ? roomsVisited.join(', ') : 'None recorded',
        seenTokens: seenTokens.length > 0 ? seenTokens.join(', ') : 'No witnesses seen'
      };
    });

    const rosterCards = NPC_ROSTER.map(npc => ({
      ...npc,
      isImported: Boolean(Importer.findActorForNPC(npc))
    }));

    const currentRound = Engine.getCurrentRound(gmState);
    const isActiveRoundPhase =
      gmState.phase === HINTZ_MANOR.PHASES.PRE_MURDER ||
      gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING ||
      gmState.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED;

    return {
      activeTab: this.activeTab,
      isSetupTab: this.activeTab === 'setup',
      isWeaponsTab: this.activeTab === 'weapons',
      isMotivesTab: this.activeTab === 'motives',
      isKnowledgeTab: this.activeTab === 'knowledge',
      isRosterTab: this.activeTab === 'roster',
      gmState,
      publicState,
      activeCastCheckboxes,
      activeCount: activeSet.size,
      floorFilters,
      roomWeaponCards,
      motivesList,
      npcKnowledge,
      rosterCards,
      alliances: gmState.alliances || [],
      rivalries: gmState.rivalries || [],
      turnLogs: turnLogs.slice(-25).reverse(),
      currentRound,
      nextManorRound: (gmState.manorRound || 1) + 1,
      canAdvanceRound: isActiveRoundPhase,
      autoExecuteNpcMove: Boolean(game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE)),
      isSetup: gmState.phase === HINTZ_MANOR.PHASES.SETUP,
      isPreMurder: gmState.phase === HINTZ_MANOR.PHASES.PRE_MURDER,
      isWeaponHiding: gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING,
      isBodyDiscovered: gmState.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED,
      isSolved: gmState.phase === HINTZ_MANOR.PHASES.SOLVED,
      canAnnounceBody: Boolean(gmState.solution && !gmState.solution.bodyDiscovered),
      importedCount: rosterCards.filter(r => r.isImported).length
    };
  }

  static async _onSwitchTab(event, target) {
    event.preventDefault();
    this.activeTab = target.dataset.tab;
    this.render();
  }

  static async _onFilterWeaponFloor(event, target) {
    event.preventDefault();
    this.weaponFloorFilter = target.dataset.floor || 'all';
    this.render();
  }

  static async _onToggleActiveNpc(event, target) {
    const npcId = target.dataset.npcId;
    if (!npcId) return;
    const gmState = await Engine.getGMState();
    const set = new Set(gmState.activeNpcIds || []);
    if (set.has(npcId)) set.delete(npcId);
    else set.add(npcId);
    await Engine.setActiveNpcIds(Array.from(set));
    this.render();
  }

  static async _onSelectAllNpcs(event) {
    event.preventDefault();
    const allIds = NPC_ROSTER.filter(n => n.id !== 'lord-hintz').map(n => n.id);
    await Engine.setActiveNpcIds(allIds);
    this.render();
  }

  static async _onSelectGuestsPlusTwoStaff(event) {
    event.preventDefault();
    const guests = NPC_ROSTER.filter(n => n.category === 'Guest').map(n => n.id);
    const staff = NPC_ROSTER.filter(n => n.category === 'Staff').map(n => n.id);
    const shuffled = [...staff].sort(() => Math.random() - 0.5);
    await Engine.setActiveNpcIds([...guests, ...shuffled.slice(0, 2)]);
    this.render();
  }

  static async _onOneClickSetup(event) {
    event.preventDefault();
    const gmState = await Engine.getGMState();
    const activeIds = gmState.activeNpcIds || [];

    await Importer.importAllActors();
    const existingScene = game.scenes?.find(s => s.name === HINTZ_MANOR.TITLE);
    if (!existingScene) {
      await Importer.importManorScene({ spawnTokens: true, activeNpcIds: activeIds });
    } else {
      await existingScene.view();
      await Importer.cleanupLegacySurfaceAndFog(existingScene);
      await Importer.preExploreSceneFog(existingScene, { pulseLights: true });
      await Importer.syncActiveCastTokens(existingScene, activeIds, { notify: false });
    }

    await Engine.startMystery({ activeNpcIds: activeIds, preserveCustomItems: true });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Manor Scene, Active Cast, & Emergent Mystery Engine are live!`);
    this.render();
  }

  static async _onStartTrackingOnly(event) {
    event.preventDefault();
    const gmState = await Engine.getGMState();
    await Engine.startMystery({ activeNpcIds: gmState.activeNpcIds, preserveCustomItems: true });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Emergent Mystery round started with current scene tokens!`);
    this.render();
  }

  static async _onReshuffleMotives(event) {
    event.preventDefault();
    await Engine.reshuffleMotives();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Motives & relationships reshuffled.`);
    this.render();
  }

  static async _onImportManorScene(event) {
    event.preventDefault();
    const gmState = await Engine.getGMState();
    await Importer.importManorScene({ spawnTokens: true, activeNpcIds: gmState.activeNpcIds });
    this.render();
  }

  static async _onImportActors(event) {
    event.preventDefault();
    await Importer.importAllActors();
    this.render();
  }

  static async _onSpawnTokens(event) {
    event.preventDefault();
    if (!canvas?.scene) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Open or import a scene before spawning tokens.`);
      return;
    }
    const gmState = await Engine.getGMState();
    await Importer.syncActiveCastTokens(canvas.scene, gmState.activeNpcIds, { notify: true });
    this.render();
  }

  static async _onPreExploreFog(event) {
    event.preventDefault();
    const targetScene = canvas?.scene || game.scenes?.find(s => s.name === HINTZ_MANOR.TITLE);
    if (!targetScene) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Open or import a scene before pre-exploring fog.`);
      return;
    }
    await Importer.preExploreSceneFog(targetScene, { pulseLights: true });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Pre-explored shared fog across "${targetScene.name}".`);
    this.render();
  }

  static async _onAdvanceNpcRound(event) {
    event.preventDefault();
    const res = await Engine.executeNPCRound({ source: 'manual' });
    if (!res?.executed) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Start a mystery round before advancing NPC movement.`);
      return;
    }
    const detail = res.lingeredCount > 0
      ? `${res.movedCount}/${res.totalActiveCount} active NPC(s) moved (${res.lingeredCount} lingered)`
      : `Moved all ${res.movedCount} active NPC(s)`;
    ui.notifications.info(`🎭 Manor Phase (Round ${res.round}): ${detail}.`);
    this.render();
  }

  static async _onToggleAutoNpcMove(_event, target) {
    await game.settings.set(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE, Boolean(target.checked));
    this.render();
  }

  static async _onAnnounceBody(event) {
    event.preventDefault();
    await Engine.announceBodyDiscovered();
    this.render();
  }

  static async _onResetMystery(event) {
    event.preventDefault();
    await Engine.resetMystery();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Mystery reset to Setup mode.`);
    this.render();
  }

  static async _onToggleItemLooted(event, target) {
    event.preventDefault();
    await Engine.toggleItemLooted(target.dataset.room, target.dataset.itemId);
    this.render();
  }

  static async _onAddRoomItem(event, target) {
    event.preventDefault();
    const roomName = target.dataset.room;
    const card = target.closest('.hm-card');
    const input = card?.querySelector('[data-role="new-item-input"]');
    const itemName = input?.value?.trim();
    if (!roomName || !itemName) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Enter an item name before adding.`);
      return;
    }
    await Engine.addRoomItem(roomName, itemName);
    this.render();
  }

  static async _onEditRoomItem(event, target) {
    event.preventDefault();
    const roomName = target.dataset.room;
    const itemId = target.dataset.itemId;
    const currentName = target.dataset.itemName || '';
    if (!roomName || !itemId) return;

    let nextName = null;
    if (DialogV2?.prompt) {
      nextName = await DialogV2.prompt({
        window: { title: `Rename Item in ${roomName}` },
        content: `<div class="hm-form-group"><label>Item Name</label><input type="text" name="itemName" value="${foundry.utils.escapeHTML(currentName)}" autofocus /></div>`,
        ok: {
          label: 'Save',
          callback: (_ev, button) => button.form.elements.itemName.value
        }
      });
    } else {
      nextName = window.prompt(`Rename item in ${roomName}:`, currentName);
    }

    if (nextName && nextName.trim()) {
      await Engine.renameRoomItem(roomName, itemId, nextName.trim());
      this.render();
    }
  }

  static async _onRemoveRoomItem(event, target) {
    event.preventDefault();
    await Engine.removeRoomItem(target.dataset.room, target.dataset.itemId);
    this.render();
  }

  static async _onShareAlibi(event, target) {
    event.preventDefault();
    const npcId = target.dataset.npcId;
    const npc = NPC_ROSTER.find(n => n.id === npcId);
    if (!npc) return;

    const gmState = await Engine.getGMState();
    const token = Engine.findTokenForNPC(npc.id, npc.name);
    const history = (gmState.turnLogs || []).filter(
      l => l.actorName === npc.name || (token && l.tokenId === token.id)
    );
    const visited = Array.from(new Set(history.map(h => h.room)));
    const seen = Array.from(new Set(history.flatMap(h => h.visibleTokenNames || [])));

    await ChatMessage.create({
      speaker: { alias: HINTZ_MANOR.TITLE },
      content: `<div class="hm-chat-alibi"><strong>Statement from ${npc.name} (${npc.role}):</strong><br/><em>Spaces Visited:</em> ${visited.join(', ') || npc.startingRoom}<br/><em>People Seen:</em> ${seen.join(', ') || 'No one'}</div>`
    });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Shared ${npc.name}'s statement to Chat.`);
  }
}
