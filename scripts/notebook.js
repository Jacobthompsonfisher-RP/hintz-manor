import { HINTZ_MANOR, MANOR_FLOORS, MANOR_SPACES, NPC_ROSTER } from './data.js';
import { Engine } from './engine.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * DetectiveNotebook gives players a spoiler-free interactive Clue deduction matrix,
 * floor-grouped weapon-eligible room cross-offs, personal notes, witnessed encounters,
 * and 4-part formal accusation submission (Suspect, Weapon, Origin Room, Murder Room).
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
      width: 780,
      height: 700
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

  render(options, _options) {
    if (!Engine.isNotebookVisibleToUser()) return this;
    return super.render(options, _options);
  }

  async _prepareContext() {
    const notebook = Engine.getPlayerNotebook();
    const publicState = Engine.getPublicState();

    const suspects = publicState.activeSuspectNames?.length
      ? publicState.activeSuspectNames
      : NPC_ROSTER.filter(c => c.id !== 'lord-hintz').map(c => c.name);

    const weapons = publicState.availableWeaponNames?.length
      ? publicState.availableWeaponNames
      : Engine.collectDistinctWeaponNames(Engine.buildDefaultRoomItems());

    const eligibleSpaces = MANOR_SPACES.filter(s => s.weaponEligible);
    const roomFloorGroups = MANOR_FLOORS.map(floor => ({
      floorName: floor.name,
      rooms: eligibleSpaces
        .filter(s => s.floorKey === floor.key)
        .map(s => ({
          name: s.name,
          isEliminated: notebook.eliminatedRooms?.includes(s.name)
        }))
    })).filter(g => g.rooms.length > 0);

    return {
      notebook,
      publicState,
      suspectItems: suspects.map(name => ({
        name,
        isEliminated: notebook.eliminatedSuspects?.includes(name)
      })),
      weaponItems: weapons.map(name => ({
        name,
        isEliminated: notebook.eliminatedWeapons?.includes(name)
      })),
      roomFloorGroups,
      totalEligibleRooms: eligibleSpaces.length,
      allEligibleRooms: eligibleSpaces.map(s => ({
        name: s.name,
        isDefaultMurderRoom: publicState.crimeSceneRoom === s.name
      })),
      witnessLogs: (publicState.playerWitnessLogs || []).slice(-25).reverse(),
      isSetup: publicState.status === HINTZ_MANOR.PUBLIC_STATUS.SETUP,
      isInProgress: publicState.status === HINTZ_MANOR.PUBLIC_STATUS.IN_PROGRESS,
      isCrimeCommitted: publicState.status === HINTZ_MANOR.PUBLIC_STATUS.CRIME_COMMITTED,
      isSolved: publicState.status === HINTZ_MANOR.PUBLIC_STATUS.SOLVED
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
    const originRoom = root.querySelector('[name="accusedOriginRoom"]')?.value;
    const murderRoom = root.querySelector('[name="accusedMurderRoom"]')?.value;

    if (!suspect || !weapon || !originRoom || !murderRoom) return;
    await Engine.submitAccusation({ suspect, weapon, originRoom, murderRoom });
  }
}
