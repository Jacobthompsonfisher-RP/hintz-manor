import { HINTZ_MANOR } from './data.js';
import { Engine } from './engine.js';
import { GMMysteryPanel } from './gm-panel.js';
import { Importer } from './importer.js';
import { DetectiveNotebook } from './notebook.js';

/**
 * Shared singleton manager so sidebar buttons, Scene Controls, and live state updates
 * always reference the same GM Panel and Detective Notebook instances.
 */
export class AppManager {
  static gmPanel = null;
  static notebook = null;

  static openGM() {
    if (!game.user?.isGM) return;
    if (!this.gmPanel) this.gmPanel = new GMMysteryPanel();
    this.gmPanel.render({ force: true });
  }

  static openNotebook() {
    if (!this.notebook) this.notebook = new DetectiveNotebook();
    this.notebook.render({ force: true });
  }

  static refreshOpen() {
    if (this.gmPanel?.rendered) this.gmPanel.render();
    if (this.notebook?.rendered) this.notebook.render();
  }
}

/**
 * Injects a native button into a Foundry V14 sidebar directory header without duplicating on re-render.
 */
function injectDirectoryHeaderButton(html, { id, className, label, title, icon, onClick }) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector(`#${id}`)) return;

  const container = root.querySelector('.header-actions') || root.querySelector('.directory-header');
  if (!container) return;

  const btn = document.createElement('button');
  btn.id = id;
  btn.type = 'button';
  btn.className = className;
  btn.title = title;
  btn.innerHTML = `<i class="${icon}"></i> ${label}`;
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    onClick();
  });
  container.prepend(btn);
}

Hooks.once('init', () => {
  console.log(`${HINTZ_MANOR.TITLE} | Initializing Hintz Manor Clue Engine (Foundry V14)...`);
  Engine.registerSettings();

  game.hintzManor = {
    openGM: () => AppManager.openGM(),
    openNotebook: () => AppManager.openNotebook()
  };
});

Hooks.once('ready', () => {
  console.log(`${HINTZ_MANOR.TITLE} | Ready.`);
});

// Right-hand sidebar directory header buttons (Journal, Actor, Scene, Settings)
Hooks.on('renderJournalDirectory', (_app, html) => {
  injectDirectoryHeaderButton(html, {
    id: 'hm-journal-notebook-btn',
    className: 'hintz-notebook-btn',
    label: 'Notebook',
    title: 'Open Detective Notebook',
    icon: 'fa-solid fa-book-skull',
    onClick: () => AppManager.openNotebook()
  });
});

Hooks.on('renderActorDirectory', (_app, html) => {
  if (!game.user.isGM) return;
  injectDirectoryHeaderButton(html, {
    id: 'hm-actor-gm-btn',
    className: 'hintz-gm-btn',
    label: 'GM Mystery Panel',
    title: 'Open GM Mystery Control Center',
    icon: 'fa-solid fa-masks-theater',
    onClick: () => AppManager.openGM()
  });
});

Hooks.on('renderSceneDirectory', (_app, html) => {
  if (!game.user.isGM) return;
  injectDirectoryHeaderButton(html, {
    id: 'hm-scene-gm-btn',
    className: 'hintz-gm-btn',
    label: 'GM Mystery Panel',
    title: 'Open GM Mystery Control Center',
    icon: 'fa-solid fa-masks-theater',
    onClick: () => AppManager.openGM()
  });
});

Hooks.on('renderSettings', (_app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector('#hm-settings-section')) return;

  const anchor = root.querySelector('#settings-documentation') || root.querySelector('#settings-game');
  if (!anchor) return;

  const section = document.createElement('div');
  section.id = 'hm-settings-section';
  section.innerHTML = `
    <button type="button" class="hm-btn-secondary" id="hm-settings-notebook-btn">
      <i class="fa-solid fa-book-skull"></i> Detective Notebook
    </button>
    ${game.user.isGM ? `
      <button type="button" class="hm-btn-primary" id="hm-settings-gm-btn">
        <i class="fa-solid fa-masks-theater"></i> GM Mystery Control Center
      </button>
    ` : ''}
  `;
  anchor.before(section);

  section.querySelector('#hm-settings-notebook-btn')?.addEventListener('click', () => AppManager.openNotebook());
  section.querySelector('#hm-settings-gm-btn')?.addEventListener('click', () => AppManager.openGM());
});

// Foundry V13/V14 left-hand Scene Controls Record API (controls.tokens.tools)
Hooks.on('getSceneControlButtons', (controls) => {
  const tokenTools = controls?.tokens?.tools;
  if (!tokenTools) return;

  tokenTools.hintzNotebook = {
    name: 'hintzNotebook',
    title: 'Detective Notebook',
    icon: 'fa-solid fa-book-skull',
    button: true,
    visible: true,
    onChange: () => AppManager.openNotebook()
  };

  if (game.user.isGM) {
    tokenTools.hintzGMPanel = {
      name: 'hintzGMPanel',
      title: 'GM Mystery Control Panel',
      icon: 'fa-solid fa-masks-theater',
      button: true,
      visible: true,
      onChange: () => AppManager.openGM()
    };
  }
});

// Combat turn snapshot, NPC movement suggestion/execution, and emergent turn evaluation
Hooks.on('updateCombat', async (combat, updateData) => {
  if (!game.user.isGM) return;
  if (!('turn' in updateData) && !('round' in updateData)) return;

  const combatant = combat.combatant;
  const tokenDoc = combatant?.token;
  if (!tokenDoc) return;

  const snapshot = await Engine.recordTurnSnapshot(combatant);
  const isNPC = !tokenDoc.actor?.hasPlayerOwner;

  if (isNPC) {
    const gmState = await Engine.getGMState();
    const isRunning =
      gmState.phase === HINTZ_MANOR.PHASES.PRE_MURDER ||
      gmState.phase === HINTZ_MANOR.PHASES.WEAPON_HIDING ||
      gmState.phase === HINTZ_MANOR.PHASES.BODY_DISCOVERED;

    if (isRunning) {
      const npcId = Engine.getNpcIdForToken(tokenDoc);
      const activeSet = new Set(gmState.activeNpcIds || []);
      if (npcId === 'lord-hintz' || !npcId || activeSet.size === 0 || activeSet.has(npcId)) {
        const plan = await Engine.planNPCMovement(tokenDoc, gmState);
        if (plan.suggestedRoom && plan.suggestedRoom !== snapshot?.room) {
          const prefix = plan.moved ? 'Auto-moved' : 'Suggested next space';
          ui.notifications.info(`🧭 ${tokenDoc.name}: ${prefix} -> ${plan.suggestedRoom} (${plan.pathReason})`);
        }
      }
    }
  }

  await Engine.evaluateTurnEvents();
  AppManager.refreshOpen();
});

// Token movement snapshot & emergent turn evaluation
Hooks.on('updateToken', async (tokenDoc, updateData) => {
  if (!game.user.isGM) return;
  if (!('x' in updateData || 'y' in updateData || 'elevation' in updateData || 'level' in updateData)) return;

  await Engine.recordTurnSnapshot(tokenDoc);
  await Engine.evaluateTurnEvents();
  AppManager.refreshOpen();
});

// Formal accusation adjudication on the active GM client
Hooks.on('createChatMessage', async (message) => {
  await Engine.handleAccusationMessage(message);
});

// Auto-refresh open panels when publicState or GM Case File changes
Hooks.on('updateSetting', (setting) => {
  if (setting.key === `${HINTZ_MANOR.ID}.${HINTZ_MANOR.SETTINGS.PUBLIC_STATE}`) {
    AppManager.refreshOpen();
  }
});

Hooks.on('updateJournalEntry', (journal) => {
  if (journal.getFlag(HINTZ_MANOR.ID, 'isCaseFile') === true) {
    AppManager.refreshOpen();
  }
});

// Auto-clean legacy DefineSurface overlays & auto-seed native Shared Fog Exploration when viewing Hintz Manor
Hooks.on('canvasReady', async (readyCanvas) => {
  const scene = readyCanvas?.scene;
  if (!scene || !game.user) return;
  const isManor = scene.getFlag(HINTZ_MANOR.ID, 'isManorScene') === true || scene.name === HINTZ_MANOR.TITLE;
  if (!isManor) return;

  if (game.user.isGM) {
    try {
      await Importer.cleanupLegacySurfaceAndFog(scene);
    } catch (err) {
      console.warn(`${HINTZ_MANOR.TITLE} | Legacy surface/fog cleanup warning:`, err);
    }
  }

  const fogEnabled = scene.fog?.exploration ?? scene.fogExploration;
  if (!fogEnabled) return;
  if (readyCanvas.fog?.exploration?.explored) return;

  try {
    await Importer.seedFogExploration(scene, [game.user]);
  } catch (err) {
    console.warn(`${HINTZ_MANOR.TITLE} | Auto-seed fog exploration warning:`, err);
  }
});
