import { HINTZ_MANOR, NPC_ROSTER, WEAPONS } from './data.js';
import { Engine } from './engine.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * DetectiveNotebook gives players a spoiler-free interactive Clue deduction matrix,
 * personal investigator notes, witnessed sightline log, and formal accusation submission.
 */
export class DetectiveNotebook extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'hintz-manor-detective-notebook',
    tag: 'div',
    window: {
      title: 'Detective Notebook — Hintz Manor',
      icon: 'fa-solid fa-book-skull',
      resizable: true
    },
    position: {
      width: 760,
      height: 680
    },
    actions: {
      toggleElimination: DetectiveNotebook._onToggleElimination,
      resetNotebook: DetectiveNotebook._onResetNotebook,
      submitAccusation: DetectiveNotebook._onSubmitAccusation
    }
  };

  static PARTS = {
    main: {
      template: 'modules/hintz-manor/templates/detective-notebook.hbs'
    }
  };

  async _prepareContext() {
    const notebook = Engine.getPlayerNotebook();
    const publicState = Engine.getPublicState();
    const rooms = publicState.rooms?.length ? publicState.rooms : Engine.getAllRooms();
    const suspects = NPC_ROSTER.map(c => c.name);

    return {
      notebook,
      publicState,
      suspectItems: suspects.map(name => ({
        name,
        isEliminated: notebook.eliminatedSuspects?.includes(name)
      })),
      weaponItems: WEAPONS.map(name => ({
        name,
        isEliminated: notebook.eliminatedWeapons?.includes(name)
      })),
      roomItems: rooms.map(name => ({
        name,
        isEliminated: notebook.eliminatedRooms?.includes(name)
      })),
      witnessLogs: (publicState.playerWitnessLogs || []).slice(-25).reverse(),
      isSetup: publicState.status === HINTZ_MANOR.STATUS.SETUP,
      isInProgress: publicState.status === HINTZ_MANOR.STATUS.IN_PROGRESS,
      isCrimeCommitted: publicState.status === HINTZ_MANOR.STATUS.CRIME_COMMITTED,
      isSolved: publicState.status === HINTZ_MANOR.STATUS.SOLVED
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const notesEl = this.element?.querySelector('[name="playerNotes"]');
    if (notesEl) {
      notesEl.addEventListener('change', async (ev) => {
        const notebook = Engine.getPlayerNotebook();
        notebook.notes = ev.target.value;
        await Engine.savePlayerNotebook(notebook);
      });
    }
  }

  static async _onToggleElimination(event, target) {
    event.preventDefault();
    const keyMap = {
      suspect: 'eliminatedSuspects',
      weapon: 'eliminatedWeapons',
      room: 'eliminatedRooms'
    };
    const key = keyMap[target.dataset.type];
    const name = target.dataset.name;
    if (!key || !name) return;

    const notebook = Engine.getPlayerNotebook();
    notebook[key] = notebook[key] || [];
    notebook[key] = notebook[key].includes(name)
      ? notebook[key].filter(item => item !== name)
      : [...notebook[key], name];

    await Engine.savePlayerNotebook(notebook);
    this.render();
  }

  static async _onResetNotebook(event) {
    event.preventDefault();
    await Engine.savePlayerNotebook({
      eliminatedSuspects: [],
      eliminatedWeapons: [],
      eliminatedRooms: [],
      notes: ''
    });
    this.render();
  }

  static async _onSubmitAccusation(event) {
    event.preventDefault();
    const root = this.element;
    const suspect = root.querySelector('[name="accusedSuspect"]')?.value;
    const weapon = root.querySelector('[name="accusedWeapon"]')?.value;
    const room = root.querySelector('[name="accusedRoom"]')?.value;

    if (!suspect || !weapon || !room) return;
    await Engine.submitAccusation({ suspect, weapon, room });
  }
}
