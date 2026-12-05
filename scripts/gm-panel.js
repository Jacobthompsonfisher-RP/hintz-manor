import { HINTZ_MANOR, NPC_ROSTER, WEAPONS } from './data.js';
import { Engine } from './engine.js';
import { Importer } from './importer.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * GMMysteryPanel provides the GM control center for Hintz Manor in Foundry V14:
 * 1-click setup, manual mystery setup, 4-level Scene + Actor/Token import,
 * Motive & Relationship Matrix, NPC Travel & Sightlines, and 13-NPC Roster.
 */
export class GMMysteryPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    this.activeTab = 'setup';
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
      width: 820,
      height: 700
    },
    actions: {
      switchTab: GMMysteryPanel._onSwitchTab,
      oneClickSetup: GMMysteryPanel._onOneClickSetup,
      startCustomMystery: GMMysteryPanel._onStartCustomMystery,
      reshuffleMotives: GMMysteryPanel._onReshuffleMotives,
      importManorScene: GMMysteryPanel._onImportManorScene,
      importActors: GMMysteryPanel._onImportActors,
      spawnTokens: GMMysteryPanel._onSpawnTokens,
      resetMystery: GMMysteryPanel._onResetMystery,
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
    const rooms = Engine.getAllRooms();
    const turnLogs = gmState.turnLogs || [];

    const motivesList = NPC_ROSTER.map(npc => {
      const motiveData = gmState.motives?.[npc.id] || { motive: 'Secret Alibi', secret: 'None' };
      return {
        id: npc.id,
        name: npc.name,
        role: npc.role,
        isKiller: gmState.killerId === npc.id,
        isVictim: gmState.victimId === npc.id,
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
      const tools = token ? (token.document.getFlag(HINTZ_MANOR.ID, HINTZ_MANOR.FLAGS.TOOLS) || []) : [];

      return {
        id: npc.id,
        name: npc.name,
        role: npc.role,
        currentRoom: token ? Engine.getRoomAt(token) : `${npc.startingRoom} (unplaced)`,
        roomsVisited: roomsVisited.length > 0 ? roomsVisited.join(', ') : 'None recorded',
        seenTokens: seenTokens.length > 0 ? seenTokens.join(', ') : 'No witnesses seen',
        tools: tools.length > 0 ? tools.join(', ') : 'None'
      };
    });

    const rosterCards = NPC_ROSTER.map(npc => ({
      ...npc,
      isImported: Boolean(Importer.findActorForNPC(npc))
    }));

    const selectedWeapon = gmState.requiredWeapon || WEAPONS[0];
    const selectedWeaponRoom = gmState.roomWeaponLocations?.[selectedWeapon] || rooms[0];
    const selectedVictim = gmState.victimId || 'lord-hintz';
    const selectedKiller = gmState.killerId || NPC_ROSTER[1].id;

    return {
      activeTab: this.activeTab,
      isSetupTab: this.activeTab === 'setup',
      isMotivesTab: this.activeTab === 'motives',
      isKnowledgeTab: this.activeTab === 'knowledge',
      isRosterTab: this.activeTab === 'roster',
      gmState,
      publicState,
      weaponRoom: gmState.roomWeaponLocations?.[gmState.requiredWeapon] || 'Unassigned',
      motivesList,
      npcKnowledge,
      rosterCards,
      alliances: gmState.alliances || [],
      rivalries: gmState.rivalries || [],
      turnLogs: turnLogs.slice(-25).reverse(),
      suspectOptions: NPC_ROSTER.map(n => ({ id: n.id, name: n.name, selected: n.id === selectedKiller })),
      victimOptions: NPC_ROSTER.map(n => ({ id: n.id, name: n.name, selected: n.id === selectedVictim })),
      weaponOptions: WEAPONS.map(w => ({ name: w, selected: w === selectedWeapon })),
      roomOptions: rooms.map(r => ({ name: r, selected: r === selectedWeaponRoom })),
      isSetup: publicState.status === HINTZ_MANOR.STATUS.SETUP,
      isInProgress: publicState.status === HINTZ_MANOR.STATUS.IN_PROGRESS,
      isCrimeCommitted: publicState.status === HINTZ_MANOR.STATUS.CRIME_COMMITTED,
      isSolved: publicState.status === HINTZ_MANOR.STATUS.SOLVED,
      importedCount: rosterCards.filter(r => r.isImported).length
    };
  }

  static async _onSwitchTab(event, target) {
    event.preventDefault();
    this.activeTab = target.dataset.tab;
    this.render();
  }

  static async _onOneClickSetup(event) {
    event.preventDefault();
    await Importer.importAllActors();

    const existingScene = game.scenes?.find(s => s.name === HINTZ_MANOR.TITLE);
    if (!existingScene) {
      await Importer.importManorScene({ spawnTokens: true });
    } else {
      await existingScene.view();
      await Importer.spawnNPCTokens(existingScene);
    }

    await Engine.startMystery();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Manor Scene, 13 NPCs, Motives, and Mystery are live!`);
    this.render();
  }

  static async _onStartCustomMystery(event) {
    event.preventDefault();
    const root = this.element;
    const killerId = root.querySelector('[name="killerId"]')?.value;
    const victimId = root.querySelector('[name="victimId"]')?.value;
    const requiredWeapon = root.querySelector('[name="requiredWeapon"]')?.value;
    const weaponRoom = root.querySelector('[name="weaponRoom"]')?.value;

    if (!killerId || !victimId || !requiredWeapon) {
      ui.notifications.error(`${HINTZ_MANOR.TITLE}: Select a Secret Killer, Victim, and Weapon.`);
      return;
    }
    if (killerId === victimId) {
      ui.notifications.warn(`${HINTZ_MANOR.TITLE}: Secret Killer and Victim must be different characters.`);
      return;
    }

    await Engine.startMystery({ killerId, victimId, requiredWeapon, weaponRoom });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Custom mystery started!`);
    this.render();
  }

  static async _onReshuffleMotives(event) {
    event.preventDefault();
    await Engine.reshuffleMotives();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Motive & Relationship Matrix reshuffled.`);
    this.render();
  }

  static async _onImportManorScene(event) {
    event.preventDefault();
    await Importer.importManorScene({ spawnTokens: true });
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
    await Importer.spawnNPCTokens(canvas.scene);
    this.render();
  }

  static async _onResetMystery(event) {
    event.preventDefault();
    await Engine.resetMystery();
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Mystery reset to Setup mode.`);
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
      content: `<div class="hm-chat-alibi"><strong>Statement from ${npc.name} (${npc.role}):</strong><br/><em>Rooms Visited:</em> ${visited.join(', ') || npc.startingRoom}<br/><em>People Seen:</em> ${seen.join(', ') || 'No one'}</div>`
    });
    ui.notifications.info(`${HINTZ_MANOR.TITLE}: Shared ${npc.name}'s statement to Chat.`);
  }
}
