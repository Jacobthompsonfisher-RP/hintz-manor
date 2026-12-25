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
  static murderOpportunityDialog = null;

  static openGM() {
    if (!game.user?.isGM) return;
    if (!this.gmPanel) this.gmPanel = new GMMysteryPanel();
    this.gmPanel.render({ force: true });
  }

  static openNotebook() {
    if (!Engine.isNotebookVisibleToUser()) return;
    if (!this.notebook) this.notebook = new DetectiveNotebook();
    this.notebook.render({ force: true });
  }

  static refreshOpen() {
    if (this.gmPanel?.rendered) this.gmPanel.render();
    if (this.notebook?.rendered) {
      if (Engine.isNotebookVisibleToUser()) {
        this.notebook.render();
      } else {
        this.notebook.close?.().catch(() => {});
      }
    }
  }

  static async syncNotebookVisibilityUI() {
    if (!Engine.isNotebookVisibleToUser() && this.notebook?.rendered) {
      await this.notebook.close?.().catch(() => {});
    }
    try {
      if (ui?.controls?.render) {
        ui.controls.render({ reset: true });
      }
    } catch {
      ui?.controls?.render?.();
    }
    ui?.journal?.render?.();
    ui?.settings?.render?.();
    this.refreshOpen();
  }

  static async closeMurderOpportunityDialog() {
    if (this.murderOpportunityDialog) {
      const dlg = this.murderOpportunityDialog;
      this.murderOpportunityDialog = null;
      await dlg.close?.().catch(() => {});
    }
  }

  static async showMurderOpportunityDialog(opportunity) {
    if (!game.user?.isGM || !opportunity) return;
    await this.closeMurderOpportunityDialog();

    const DialogV2 = foundry?.applications?.api?.DialogV2;
    if (!DialogV2) {
      this.refreshOpen();
      return;
    }

    const escape = foundry.utils?.escapeHTML ?? ((s) => String(s));
    const optionsHtml = (opportunity.candidateWeapons || [])
      .map(
        cw =>
          `<option value="${escape(cw.id)}">${escape(cw.name)} (from ${escape(cw.room)})</option>`
      )
      .join('');

    const content = `
      <div class="hintz-manor-app" style="padding: 0.4rem;">
        <p><strong>${escape(opportunity.killerName)}</strong> (<em>${escape(opportunity.motive)}</em>) is alone and unseen with <strong>${escape(opportunity.victimName)}</strong> inside <strong>${escape(opportunity.murderRoom)}</strong> (Round ${opportunity.round}).</p>
        <p class="hm-muted-text">Confirm whether to trigger the murder beat now (and choose which prior weapon was used) or pass to continue play.</p>
        <div class="hm-form-group" style="margin-top: 0.5rem;">
          <label>Retroactive Weapon from Prior Solo Visit</label>
          <select name="weaponChoice">
            <option value="random">Random Eligible Weapon</option>
            ${optionsHtml}
          </select>
        </div>
      </div>
    `;

    try {
      const dlg = new DialogV2({
        window: {
          title: 'Hintz Manor — Murder Opportunity',
          icon: 'fa-solid fa-skull'
        },
        modal: false,
        content,
        buttons: [
          {
            action: 'commit',
            label: 'Commit Murder',
            icon: 'fa-solid fa-skull',
            default: true,
            callback: async (_ev, button) => {
              const itemId = button.form?.elements?.weaponChoice?.value || 'random';
              await Engine.confirmPendingMurder({ itemId });
              this.murderOpportunityDialog = null;
              this.refreshOpen();
            }
          },
          {
            action: 'pass',
            label: 'Pass / Not Now',
            icon: 'fa-solid fa-ban',
            callback: async () => {
              await Engine.dismissPendingMurder();
              this.murderOpportunityDialog = null;
              this.refreshOpen();
            }
          }
        ]
      });
      this.murderOpportunityDialog = dlg;
      await dlg.render({ force: true });
    } catch (err) {
      console.warn(`${HINTZ_MANOR.TITLE} | Murder opportunity dialog warning:`, err);
    }
    this.refreshOpen();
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
    openNotebook: () => AppManager.openNotebook(),
    exportGeometry: () => Importer.downloadSceneGeometry()
  };
});

Hooks.once('ready', () => {
  console.log(`${HINTZ_MANOR.TITLE} | Ready.`);
});

// Right-hand sidebar directory header buttons (Journal, Actor, Scene, Settings)
Hooks.on('renderJournalDirectory', (_app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!Engine.isNotebookVisibleToUser()) {
    root?.querySelector('#hm-journal-notebook-btn')?.remove();
    return;
  }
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
  if (!root) return;
  root.querySelector('#hm-settings-section')?.remove();

  const showNotebook = Engine.isNotebookVisibleToUser();
  const isGM = Boolean(game.user?.isGM);
  if (!showNotebook && !isGM) return;

  const anchor = root.querySelector('#settings-documentation') || root.querySelector('#settings-game');
  if (!anchor) return;

  const section = document.createElement('div');
  section.id = 'hm-settings-section';
  section.innerHTML = `
    ${showNotebook ? `
      <button type="button" class="hm-btn-secondary" id="hm-settings-notebook-btn">
        <i class="fa-solid fa-book-skull"></i> Detective Notebook
      </button>
    ` : ''}
    ${isGM ? `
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

  if (Engine.isNotebookVisibleToUser()) {
    tokenTools.hintzNotebook = {
      name: 'hintzNotebook',
      title: 'Detective Notebook',
      icon: 'fa-solid fa-book-skull',
      button: true,
      visible: true,
      onChange: () => AppManager.openNotebook()
    };
  } else {
    delete tokenTools.hintzNotebook;
  }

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

// Batch "Manor Phase" on round advance + PC/manual turn snapshot & emergent turn evaluation
Hooks.on('updateCombat', async (combat, updateData) => {
  if (!game.user.isGM) return;
  if (!('turn' in updateData) && !('round' in updateData)) return;

  if ('round' in updateData && (combat.round || 0) > 1) {
    const autoRun = game.settings.get(HINTZ_MANOR.ID, HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE);
    if (autoRun) {
      const batchResult = await Engine.executeNPCRound({ roundNumber: combat.round, source: 'combat' });
      if (batchResult?.executed) {
        const detail = batchResult.lingeredCount > 0
          ? `${batchResult.movedCount}/${batchResult.totalActiveCount} active NPC(s) moved (${batchResult.lingeredCount} lingered)`
          : `Moved all ${batchResult.movedCount} active NPC(s)`;
        ui.notifications.info(`🎭 Manor Phase (Round ${batchResult.round}): ${detail}.`);
        AppManager.refreshOpen();
        return;
      }
    }
  }

  if ('turn' in updateData) {
    const tokenDoc = combat.combatant?.token;
    if (tokenDoc) {
      await Engine.recordTurnSnapshot(combat.combatant, { source: 'manual' });
    }
    await Engine.evaluateTurnEvents({ source: 'manual' });
    AppManager.refreshOpen();
  }
});

// Token movement snapshot & non-automatic emergent turn evaluation
Hooks.on('updateToken', async (tokenDoc, updateData) => {
  if (!game.user.isGM || Engine._suppressTokenHook) return;
  if (!('x' in updateData || 'y' in updateData || 'elevation' in updateData || 'level' in updateData)) return;

  await Engine.recordTurnSnapshot(tokenDoc, { source: 'manual' });
  await Engine.evaluateTurnEvents({ source: 'manual' });
  AppManager.refreshOpen();
});

// Manual GM Murder Opportunity prompt & live clearing
Hooks.on('hintzManorMurderOpportunity', async (opportunity) => {
  await AppManager.showMurderOpportunityDialog(opportunity);
});

Hooks.on('hintzManorMurderOpportunityChanged', async (opportunity) => {
  if (!opportunity) {
    await AppManager.closeMurderOpportunityDialog();
  }
  AppManager.refreshOpen();
});

// Formal accusation adjudication on the active GM client
Hooks.on('createChatMessage', async (message) => {
  await Engine.handleAccusationMessage(message);
});

// Auto-refresh open panels when publicState, Notebook visibility, Manor Phase toggle, or GM Case File changes
Hooks.on('updateSetting', (setting) => {
  if (setting.key === `${HINTZ_MANOR.ID}.${HINTZ_MANOR.SETTINGS.PLAYER_NOTEBOOK_ENABLED}`) {
    AppManager.syncNotebookVisibilityUI();
    return;
  }
  if (
    setting.key === `${HINTZ_MANOR.ID}.${HINTZ_MANOR.SETTINGS.PUBLIC_STATE}` ||
    setting.key === `${HINTZ_MANOR.ID}.${HINTZ_MANOR.SETTINGS.AUTO_EXECUTE_NPC_MOVE}`
  ) {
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
