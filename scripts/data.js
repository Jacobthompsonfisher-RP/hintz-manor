/**
 * Canonical configuration, 48 Manor Spaces, room adjacency graph, default weapon manifest, and 13-NPC roster.
 */
export const HINTZ_MANOR = {
  ID: 'hintz-manor',
  TITLE: 'Hintz Manor',
  GEOMETRY_VERSION: '2.2.9',
  GM_CASE_JOURNAL_NAME: 'Hintz Manor — GM Case File',
  SETTINGS: {
    PUBLIC_STATE: 'publicState',
    PLAYER_NOTEBOOK_ENABLED: 'playerNotebookEnabled',
    CO_TRAVEL_PROBABILITY: 'coTravelProbability',
    HOST_GROUP_AFFINITY: 'hostGroupAffinity',
    NOVELTY_WEIGHT: 'noveltyWeight',
    AUTO_EXECUTE_NPC_MOVE: 'autoExecuteNPCMove',
    AUTO_COMMIT_MURDER: 'autoCommitMurder'
  },
  FLAGS: {
    NPC_ID: 'npcId',
    FLOOR_KEY: 'floorKey',
    STAIR_ID: 'stairId',
    GEOMETRY_VERSION: 'geometryVersion',
    NOTEBOOK: 'detectiveNotebook',
    CASE_DATA: 'caseData',
    ACCUSATION: 'accusation'
  },
  DEFAULTS: {
    PLAYER_NOTEBOOK_ENABLED: false,
    CO_TRAVEL_PROBABILITY: 0.15,
    ALLY_CO_TRAVEL_PROBABILITY: 0.4,
    PLAYER_CO_TRAVEL_PROBABILITY: 0.25,
    PLAYER_ROOM_WEIGHT_MULTIPLIER: 1.35,
    HOST_GROUP_AFFINITY: 0.45,
    NOVELTY_WEIGHT: 0.7,
    AUTO_EXECUTE_NPC_MOVE: true,
    AUTO_COMMIT_MURDER: false,
    MAX_TRANSIT_SQUARES: 8.5
  },
  PHASES: {
    SETUP: 'SETUP',
    PRE_MURDER: 'PRE_MURDER',
    WEAPON_HIDING: 'WEAPON_HIDING',
    BODY_DISCOVERED: 'BODY_DISCOVERED',
    SOLVED: 'SOLVED'
  },
  PUBLIC_STATUS: {
    SETUP: 'SETUP',
    IN_PROGRESS: 'IN_PROGRESS',
    CRIME_COMMITTED: 'CRIME_COMMITTED',
    SOLVED: 'SOLVED'
  }
};

export const MOTIVE_TYPES = [
  {
    motive: 'Inheritance & Will Revision',
    secret: 'Discovered {victim} quietly cut them out of the revised estate testament.'
  },
  {
    motive: 'Blackmail & Scandal Cover-up',
    secret: 'Learned {victim} locks incriminating letters inside the Office safe.'
  },
  {
    motive: 'Unpaid Gambling Debt',
    secret: 'Owes syndicate creditors a fortune that {victim} refused to cover.'
  },
  {
    motive: 'Stolen Heirloom & Theft',
    secret: 'Caught {victim} fencing a priceless family relic under a false name.'
  },
  {
    motive: 'Jealous Romance Affair',
    secret: 'Harbors resentment over a broken betrothal engineered by {victim}.'
  },
  {
    motive: 'Old Military Vengeance',
    secret: 'Blames {victim} for a disastrous betrayal during the colonial campaign.'
  },
  {
    motive: 'Toxic Poison Secret',
    secret: 'Found evidence linking {victim} to a suppressed apothecary scandal.'
  }
];

export const MANOR_FLOORS = [
  {
    key: 'HintzBasement',
    idSlug: 'basement',
    name: 'Basement',
    bottom: -10,
    top: 0,
    img: 'modules/hintz-manor/assets/maps/HintzBasement.webp'
  },
  {
    key: 'Hintz1f',
    idSlug: 'ground',
    name: 'Ground Floor (1F)',
    bottom: 0,
    top: 10,
    img: 'modules/hintz-manor/assets/maps/Hintz1f.webp',
    isDefault: true
  },
  {
    key: 'Hintz2fa',
    idSlug: 'upper',
    name: 'Upper Floor (2F)',
    bottom: 10,
    top: 20,
    img: 'modules/hintz-manor/assets/maps/Hintz2fa.webp'
  },
  {
    key: 'HintzRoof',
    idSlug: 'roof',
    name: 'Roof',
    bottom: 20,
    top: 30,
    img: 'modules/hintz-manor/assets/maps/HintzRoof.webp'
  }
];

export const MANOR_SPACES = [
  // --- BASEMENT (-10..0) ---
  {
    name: 'Hedonism Room',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#8b1e24',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 900, y: 1700, width: 500, height: 600 }],
    defaultItems: ['Velvet Riding Crop', 'Brass Censer']
  },
  {
    name: 'Laboratory',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#6b3e75',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 2000, y: 1700, width: 500, height: 600 }],
    defaultItems: ['Surgical Bonesaw', 'Laudanum Vial']
  },
  {
    name: 'Wine Cellar',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#733443',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 900, y: 2300, width: 300, height: 1200 },
      { x: 1200, y: 2500, width: 200, height: 600 },
      { x: 1200, y: 3300, width: 200, height: 200 }
    ],
    defaultItems: ['Heavy Wine Magnum', 'Iron Corkscrew']
  },
  {
    name: 'Laundry',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#4e677a',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 2200, y: 2400, width: 300, height: 1100 },
      { x: 2000, y: 2500, width: 200, height: 600 },
      { x: 2000, y: 3300, width: 200, height: 200 }
    ],
    defaultItems: ['Cast-Iron Flatiron', 'Lye Jug']
  },
  {
    name: 'Pantry',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#7d623c',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 900, y: 3500, width: 1600, height: 400 }],
    defaultItems: ['Carving Knife', 'Iron Meat Hook']
  },
  {
    name: 'Basement Hall',
    floorKey: 'HintzBasement',
    elevation: -10,
    color: '#555555',
    weaponEligible: false,
    hidingEligible: false,
    shapes: [
      { x: 1400, y: 1700, width: 500, height: 400 },
      { x: 1400, y: 2100, width: 600, height: 1400 }
    ],
    defaultItems: []
  },

  // --- GROUND FLOOR 1F (0..10) ---
  {
    name: 'Game Parlor',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#2e6f54',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 800, y: 1600, width: 600, height: 600 }],
    defaultItems: ['Fireplace Poker', 'Weighted Billiard Cue', 'Crystal Decanter']
  },
  {
    name: 'Den',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#7a3e2e',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 1400, y: 1600, width: 600, height: 600 }],
    defaultItems: ['Fireplace Poker', 'Bronze Bust']
  },
  {
    name: 'Library 1F',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#4c5f8a',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 2000, y: 1600, width: 600, height: 600 }],
    defaultItems: ['Fireplace Poker', 'Marble Bookend']
  },
  {
    name: 'Bathroom (1F West)',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 800, y: 2200, width: 200, height: 200 }],
    defaultItems: []
  },
  {
    name: 'Bathroom (1F East)',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 2400, y: 2200, width: 200, height: 200 }],
    defaultItems: []
  },
  {
    name: 'Dining Room',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#8a5d3b',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 800, y: 2400, width: 600, height: 900 }],
    defaultItems: ['Carving Knife', 'Silver Serving Skewer']
  },
  {
    name: 'Kitchen',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#5c6b73',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 800, y: 3300, width: 600, height: 700 }],
    defaultItems: ['Carving Knife', "Butcher's Cleaver", 'Cast-Iron Skillet']
  },
  {
    name: 'Ballroom',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#7a5a8a',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 2000, y: 2400, width: 600, height: 1100 }],
    defaultItems: ['Piano Wire', 'Brass Music Stand']
  },
  {
    name: 'Coat Check',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#7a5038',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 2000, y: 3500, width: 300, height: 500 }],
    defaultItems: ['Ceremonial Rapier', 'Weighted Walking Cane']
  },
  {
    name: 'Coat Check Back Room',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#593a28',
    weaponEligible: false,
    hidingEligible: false,
    inaccessibleDuringPlay: true,
    shapes: [{ x: 2300, y: 3500, width: 300, height: 500 }],
    defaultItems: []
  },
  {
    name: 'Staff Bedroom 1',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 3800, y: 600, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 2',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 4100, y: 600, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 3',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 4400, y: 600, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 4',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 4700, y: 600, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 5',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 3800, y: 1100, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 6',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 4100, y: 1100, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Bedroom 7',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6e5d4f',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 4400, y: 1100, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Staff Kitchen/Dining',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#806844',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 5000, y: 600, width: 400, height: 800 },
      { x: 4700, y: 1100, width: 300, height: 300 }
    ],
    defaultItems: ['Carving Knife', 'Iron Ladle']
  },
  {
    name: 'Garden',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#4a7c3a',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 0, y: 0, width: 3800, height: 1600 },
      { x: 3800, y: 0, width: 1600, height: 600 },
      { x: 5400, y: 0, width: 600, height: 1600 },
      { x: 3800, y: 1400, width: 1600, height: 200 },
      { x: 0, y: 1600, width: 800, height: 3200 },
      { x: 800, y: 4000, width: 1800, height: 800 },
      { x: 2600, y: 1600, width: 3400, height: 3200 }
    ],
    npcZones: [
      { x: 1600, y: 1200, width: 300, height: 200 },
      { x: 2700, y: 2800, width: 400, height: 400 },
      { x: 3100, y: 2600, width: 1000, height: 200 },
      { x: 3400, y: 1700, width: 1200, height: 200 },
      { x: 4100, y: 1900, width: 600, height: 700 },
      { x: 4500, y: 1500, width: 500, height: 200 }
    ],
    defaultItems: ['Hedge Shears', 'Iron Spade']
  },
  {
    name: 'Central Hall 1F',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#8f7236',
    weaponEligible: false,
    hidingEligible: false,
    shapes: [
      { x: 1000, y: 2200, width: 1400, height: 200 },
      { x: 1400, y: 2400, width: 600, height: 1600 }
    ],
    defaultItems: []
  },
  {
    name: 'Staff Hallway',
    floorKey: 'Hintz1f',
    elevation: 0,
    color: '#6b6257',
    weaponEligible: false,
    hidingEligible: false,
    shapes: [{ x: 3800, y: 900, width: 1200, height: 200 }],
    defaultItems: []
  },

  // --- UPPER FLOOR 2F (10..20) ---
  {
    name: 'Master Closet',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#735743',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 800, y: 1600, width: 300, height: 300 }],
    defaultItems: ['Silk Cord', 'Hatpin']
  },
  {
    name: 'Master Bath',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 800, y: 1900, width: 300, height: 300 }],
    defaultItems: []
  },
  {
    name: 'Master Bedroom',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#8a4a5f',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 1100, y: 1600, width: 500, height: 600 }],
    defaultItems: ['Fireplace Poker', 'Dueling Pistol']
  },
  {
    name: 'Office',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#3f5378',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 1600, y: 1600, width: 400, height: 400 },
      { x: 1600, y: 2000, width: 300, height: 200 }
    ],
    defaultItems: ['Fireplace Poker', 'Letter Opener', 'Brass Paperweight']
  },
  {
    name: 'Library 2F',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#5a6ea0',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 2000, y: 1600, width: 600, height: 100 },
      { x: 2000, y: 1700, width: 100, height: 300 },
      { x: 2500, y: 1700, width: 100, height: 500 },
      { x: 2200, y: 2100, width: 300, height: 100 },
      { x: 2300, y: 1900, width: 200, height: 200 }
    ],
    defaultItems: ['Fireplace Poker', 'Ornate Astrolabe']
  },
  {
    name: 'Bathroom (2F NW)',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 800, y: 2200, width: 300, height: 200 }],
    defaultItems: []
  },
  {
    name: 'Bathroom (2F NE)',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 2300, y: 2200, width: 300, height: 200 }],
    defaultItems: []
  },
  {
    name: 'Guest Room 1',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#7d6246',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 800, y: 2400, width: 400, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Guest Room 2',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#6b7546',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 800, y: 2700, width: 400, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Guest Room 3',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#8a4a55',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 800, y: 3000, width: 400, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Guest Room 4',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4b7a53',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 2200, y: 2400, width: 400, height: 400 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Guest Room 5',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4a628a',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 2200, y: 2800, width: 400, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Guest Room 6',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#6b537d',
    weaponEligible: true,
    hidingEligible: true,
    bedroomGroup: true,
    shapes: [{ x: 2200, y: 3100, width: 400, height: 300 }],
    defaultItems: ['Silk Cord', 'Hand Mirror']
  },
  {
    name: 'Bathroom (2F SE)',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#4c7b8a',
    isBathroom: true,
    weaponEligible: false,
    hidingEligible: true,
    shapes: [{ x: 2300, y: 3400, width: 300, height: 200 }],
    defaultItems: []
  },
  {
    name: 'Art Room',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#9c6e3b',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 800, y: 3500, width: 500, height: 500 }],
    defaultItems: ['Palette Knife', 'Turpentine Bottle']
  },
  {
    name: 'Gallery',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#8a7445',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 1300, y: 3600, width: 1300, height: 400 }],
    defaultItems: ['Halberd Polearm', 'Marble Statuette']
  },
  {
    name: 'Landing',
    floorKey: 'Hintz2fa',
    elevation: 10,
    color: '#8f7236',
    weaponEligible: false,
    hidingEligible: false,
    shapes: [
      { x: 1100, y: 2200, width: 1200, height: 200 },
      { x: 1200, y: 2400, width: 1000, height: 100 },
      { x: 1200, y: 2500, width: 200, height: 1000 },
      { x: 2000, y: 2500, width: 200, height: 900 },
      { x: 1400, y: 2500, width: 400, height: 400 },
      { x: 800, y: 3300, width: 400, height: 200 },
      { x: 1300, y: 3500, width: 100, height: 100 },
      { x: 1400, y: 3400, width: 900, height: 200 },
      { x: 1900, y: 2100, width: 200, height: 100 }
    ],
    defaultItems: []
  },

  // --- ROOF (20..30) ---
  {
    name: 'Storage Shed',
    floorKey: 'HintzRoof',
    elevation: 20,
    color: '#6e5c49',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 1100, y: 1900, width: 300, height: 600 }],
    defaultItems: ['Crowbar', 'Coiled Rope']
  },
  {
    name: 'Observatory',
    floorKey: 'HintzRoof',
    elevation: 20,
    color: '#3e4e6e',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 2000, y: 1700, width: 500, height: 500 }],
    defaultItems: ['Brass Telescope Tube']
  },
  {
    name: 'Greenhouse',
    floorKey: 'HintzRoof',
    elevation: 20,
    color: '#3f7349',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [{ x: 1900, y: 2400, width: 500, height: 600 }],
    defaultItems: ['Belladonna Nightshade', 'Pruning Hook']
  },
  {
    name: 'Tearoom',
    floorKey: 'HintzRoof',
    elevation: 20,
    color: '#826b5c',
    weaponEligible: true,
    hidingEligible: true,
    shapes: [
      { x: 1100, y: 3200, width: 1200, height: 500 },
      { x: 900, y: 3400, width: 200, height: 100 }
    ],
    defaultItems: ['Carving Knife', 'Porcelain Teapot']
  },
  {
    name: 'Roof Terrace',
    floorKey: 'HintzRoof',
    elevation: 20,
    color: '#6e6a63',
    weaponEligible: false,
    hidingEligible: false,
    shapes: [
      { x: 900, y: 1700, width: 1100, height: 200 },
      { x: 900, y: 1900, width: 200, height: 1500 },
      { x: 900, y: 3500, width: 200, height: 400 },
      { x: 1400, y: 1900, width: 500, height: 1300 },
      { x: 1900, y: 1900, width: 100, height: 500 },
      { x: 2000, y: 2200, width: 500, height: 200 },
      { x: 2400, y: 2400, width: 100, height: 600 },
      { x: 1100, y: 2500, width: 300, height: 700 },
      { x: 1900, y: 3000, width: 600, height: 200 },
      { x: 2300, y: 3200, width: 200, height: 500 },
      { x: 1100, y: 3700, width: 1400, height: 200 }
    ],
    defaultItems: []
  }
];

export const TRANSIT_SPACES = [
  'Basement Hall',
  'Central Hall 1F',
  'Staff Hallway',
  'Landing',
  'Roof Terrace'
];

export const STAIR_ZONES = [
  {
    id: 'central-1f-2f',
    name: 'Stairs: Central Staircase (1F ↔ 2F)',
    behaviorName: 'Use Central Staircase (1F ↔ 2F)',
    floorKeys: ['Hintz1f', 'Hintz2fa'],
    elevation: { bottom: 0, top: 20 },
    color: '#d4af37',
    shapes: [{ x: 1600, y: 2500, width: 200, height: 300 }]
  },
  {
    id: 'central-2f-roof',
    name: 'Stairs: Central Roof Stairs (2F ↔ Roof)',
    behaviorName: 'Use Central Roof Stairs (2F ↔ Roof)',
    floorKeys: ['Hintz2fa', 'HintzRoof'],
    elevation: { bottom: 10, top: 30 },
    color: '#d4af37',
    shapes: [{ x: 1400, y: 2500, width: 200, height: 400 }]
  },
  {
    id: 'kitchen-stairs',
    name: 'Stairs: Kitchen Staircase (Basement ↔ 1F ↔ 2F)',
    behaviorName: 'Use Kitchen Staircase (Basement ↔ 1F ↔ 2F)',
    floorKeys: ['HintzBasement', 'Hintz1f', 'Hintz2fa'],
    elevation: { bottom: -10, top: 20 },
    color: '#d4af37',
    shapes: [{ x: 800, y: 3300, width: 300, height: 100 }]
  },
  {
    id: 'sw-roof-stairs',
    name: 'Stairs: South-West Stairs (1F ↔ 2F ↔ Roof)',
    behaviorName: 'Use South-West Stairs (1F ↔ 2F ↔ Roof)',
    floorKeys: ['Hintz1f', 'Hintz2fa', 'HintzRoof'],
    elevation: { bottom: 0, top: 30 },
    color: '#d4af37',
    shapes: [{ x: 900, y: 3400, width: 200, height: 100 }]
  },
  {
    id: 'library-spiral',
    name: 'Stairs: Library Spiral Staircase (1F ↔ 2F ↔ Roof)',
    behaviorName: 'Use Library Spiral Staircase (1F ↔ 2F ↔ Observatory)',
    floorKeys: ['Hintz1f', 'Hintz2fa', 'HintzRoof'],
    elevation: { bottom: 0, top: 30 },
    color: '#d4af37',
    shapes: [{ x: 2300, y: 1900, width: 200, height: 200 }]
  },
  {
    id: 'outdoor-basement',
    name: 'Stairs: Outdoor Basement Stairs (Basement ↔ 1F)',
    behaviorName: 'Use Outdoor Basement Stairs (Basement ↔ 1F)',
    floorKeys: ['HintzBasement', 'Hintz1f'],
    elevation: { bottom: -10, top: 10 },
    color: '#d4af37',
    shapes: [{ x: 1600, y: 1400, width: 200, height: 200 }]
  }
];

export const PUBLIC_GATHERING_ROOMS = [
  'Central Hall 1F',
  'Den',
  'Game Parlor',
  'Dining Room',
  'Ballroom'
];

export const LOW_TRAFFIC_SPACES = [
  'Bathroom (1F West)',
  'Bathroom (1F East)',
  'Bathroom (2F NW)',
  'Bathroom (2F NE)',
  'Bathroom (2F SE)',
  'Master Bath',
  'Master Closet',
  'Storage Shed'
];

export const ROLE_ROOM_PREFERENCES = {
  Host: {
    preferred: [
      'Den', 'Game Parlor', 'Dining Room', 'Ballroom',
      'Library 1F', 'Library 2F', 'Office', 'Master Bedroom',
      'Gallery', 'Tearoom', 'Wine Cellar', 'Observatory'
    ],
    secondary: [
      'Garden', 'Art Room', 'Greenhouse', 'Coat Check', 'Hedonism Room', 'Laboratory'
    ],
    avoided: [
      'Staff Bedroom 1', 'Staff Bedroom 2', 'Staff Bedroom 3', 'Staff Bedroom 4',
      'Staff Bedroom 5', 'Staff Bedroom 6', 'Staff Bedroom 7',
      'Staff Hallway', 'Staff Kitchen/Dining', 'Laundry', 'Pantry', 'Storage Shed', 'Kitchen'
    ]
  },
  Guest: {
    preferred: [
      'Game Parlor', 'Den', 'Dining Room', 'Ballroom',
      'Library 1F', 'Library 2F', 'Gallery', 'Art Room',
      'Tearoom', 'Greenhouse', 'Observatory', 'Wine Cellar'
    ],
    secondary: [
      'Office', 'Master Bedroom', 'Laboratory', 'Hedonism Room', 'Coat Check', 'Garden',
      'Guest Room 1', 'Guest Room 2', 'Guest Room 3', 'Guest Room 4', 'Guest Room 5', 'Guest Room 6'
    ],
    avoided: [
      'Staff Bedroom 1', 'Staff Bedroom 2', 'Staff Bedroom 3', 'Staff Bedroom 4',
      'Staff Bedroom 5', 'Staff Bedroom 6', 'Staff Bedroom 7',
      'Staff Hallway', 'Staff Kitchen/Dining', 'Laundry'
    ]
  },
  Staff: {
    preferred: [
      'Kitchen', 'Pantry', 'Laundry', 'Dining Room', 'Coat Check',
      'Staff Kitchen/Dining', 'Wine Cellar', 'Central Hall 1F', 'Landing', 'Basement Hall',
      'Greenhouse', 'Storage Shed'
    ],
    secondary: [
      'Ballroom', 'Game Parlor', 'Den', 'Library 1F', 'Library 2F', 'Tearoom',
      'Gallery', 'Office', 'Master Bedroom', 'Laboratory', 'Hedonism Room', 'Observatory', 'Garden'
    ],
    avoided: [
      'Master Closet', 'Master Bath'
    ]
  }
};

export const ROOM_GRAPH = {
  // Basement
  'Basement Hall': ['Hedonism Room', 'Laboratory', 'Wine Cellar', 'Laundry', 'Pantry', 'Garden', 'Kitchen'],
  'Hedonism Room': ['Basement Hall'],
  'Laboratory': ['Basement Hall'],
  'Wine Cellar': ['Basement Hall', 'Kitchen'],
  'Laundry': ['Basement Hall'],
  'Pantry': ['Basement Hall', 'Kitchen'],

  // 1F
  'Central Hall 1F': [
    'Game Parlor', 'Den', 'Library 1F', 'Bathroom (1F West)', 'Bathroom (1F East)',
    'Dining Room', 'Kitchen', 'Ballroom', 'Coat Check', 'Landing'
  ],
  'Game Parlor': ['Central Hall 1F'],
  'Den': ['Central Hall 1F'],
  'Library 1F': ['Central Hall 1F', 'Library 2F'],
  'Bathroom (1F West)': ['Central Hall 1F'],
  'Bathroom (1F East)': ['Central Hall 1F'],
  'Dining Room': ['Central Hall 1F', 'Kitchen'],
  'Kitchen': ['Central Hall 1F', 'Dining Room', 'Basement Hall', 'Wine Cellar', 'Pantry', 'Landing'],
  'Ballroom': ['Central Hall 1F', 'Garden'],
  'Coat Check': ['Central Hall 1F', 'Coat Check Back Room'],
  'Coat Check Back Room': ['Coat Check'],
  'Garden': ['Ballroom', 'Staff Hallway', 'Staff Kitchen/Dining', 'Basement Hall'],
  'Staff Hallway': [
    'Garden', 'Staff Bedroom 1', 'Staff Bedroom 2', 'Staff Bedroom 3', 'Staff Bedroom 4',
    'Staff Bedroom 5', 'Staff Bedroom 6', 'Staff Bedroom 7', 'Staff Kitchen/Dining'
  ],
  'Staff Bedroom 1': ['Staff Hallway'],
  'Staff Bedroom 2': ['Staff Hallway'],
  'Staff Bedroom 3': ['Staff Hallway'],
  'Staff Bedroom 4': ['Staff Hallway'],
  'Staff Bedroom 5': ['Staff Hallway'],
  'Staff Bedroom 6': ['Staff Hallway'],
  'Staff Bedroom 7': ['Staff Hallway'],
  'Staff Kitchen/Dining': ['Staff Hallway', 'Garden'],

  // 2F
  'Landing': [
    'Central Hall 1F', 'Kitchen', 'Roof Terrace', 'Tearoom',
    'Master Bedroom', 'Office', 'Library 2F',
    'Bathroom (2F NW)', 'Bathroom (2F NE)', 'Bathroom (2F SE)',
    'Guest Room 1', 'Guest Room 2', 'Guest Room 3', 'Guest Room 4', 'Guest Room 5', 'Guest Room 6',
    'Gallery'
  ],
  'Master Bedroom': ['Landing', 'Master Closet', 'Master Bath', 'Office'],
  'Master Closet': ['Master Bedroom'],
  'Master Bath': ['Master Bedroom'],
  'Office': ['Landing', 'Master Bedroom'],
  'Library 2F': ['Landing', 'Library 1F', 'Observatory'],
  'Bathroom (2F NW)': ['Landing'],
  'Bathroom (2F NE)': ['Landing'],
  'Bathroom (2F SE)': ['Landing'],
  'Guest Room 1': ['Landing'],
  'Guest Room 2': ['Landing'],
  'Guest Room 3': ['Landing'],
  'Guest Room 4': ['Landing'],
  'Guest Room 5': ['Landing'],
  'Guest Room 6': ['Landing'],
  'Art Room': ['Gallery'],
  'Gallery': ['Landing', 'Art Room'],

  // Roof
  'Roof Terrace': ['Landing', 'Storage Shed', 'Observatory', 'Greenhouse', 'Tearoom'],
  'Storage Shed': ['Roof Terrace'],
  'Observatory': ['Roof Terrace', 'Library 2F'],
  'Greenhouse': ['Roof Terrace'],
  'Tearoom': ['Roof Terrace', 'Landing']
};

export const TRANSIT_PASS_GRAPH = {
  'Basement Hall': {
    'Hedonism Room': ['Laboratory', 'Wine Cellar', 'Garden', 'Kitchen'],
    'Laboratory': ['Hedonism Room', 'Laundry', 'Garden', 'Kitchen'],
    'Wine Cellar': ['Hedonism Room', 'Laundry', 'Pantry', 'Garden'],
    'Laundry': ['Laboratory', 'Wine Cellar', 'Pantry', 'Garden', 'Kitchen'],
    'Pantry': ['Wine Cellar', 'Laundry'],
    'Garden': ['Hedonism Room', 'Laboratory', 'Wine Cellar', 'Laundry'],
    'Kitchen': ['Hedonism Room', 'Laboratory', 'Laundry']
  },
  'Central Hall 1F': {
    'Game Parlor': ['Den', 'Bathroom (1F West)', 'Dining Room'],
    'Den': ['Game Parlor', 'Library 1F', 'Bathroom (1F West)', 'Bathroom (1F East)', 'Dining Room', 'Ballroom'],
    'Library 1F': ['Den', 'Bathroom (1F East)', 'Ballroom'],
    'Bathroom (1F West)': ['Game Parlor', 'Den', 'Dining Room'],
    'Bathroom (1F East)': ['Den', 'Library 1F', 'Ballroom'],
    'Dining Room': ['Game Parlor', 'Den', 'Bathroom (1F West)', 'Ballroom'],
    'Ballroom': ['Den', 'Library 1F', 'Bathroom (1F East)', 'Dining Room', 'Kitchen', 'Coat Check'],
    'Kitchen': ['Ballroom', 'Coat Check'],
    'Coat Check': ['Ballroom', 'Kitchen']
  },
  'Staff Hallway': {
    'Staff Bedroom 1': ['Staff Bedroom 2', 'Staff Bedroom 5', 'Staff Bedroom 6'],
    'Staff Bedroom 2': ['Staff Bedroom 1', 'Staff Bedroom 3', 'Staff Bedroom 5', 'Staff Bedroom 6', 'Staff Bedroom 7'],
    'Staff Bedroom 3': ['Staff Bedroom 2', 'Staff Bedroom 4', 'Staff Bedroom 6', 'Staff Bedroom 7', 'Staff Kitchen/Dining'],
    'Staff Bedroom 4': ['Staff Bedroom 3', 'Staff Bedroom 7', 'Staff Kitchen/Dining'],
    'Staff Bedroom 5': ['Staff Bedroom 1', 'Staff Bedroom 2', 'Staff Bedroom 6'],
    'Staff Bedroom 6': ['Staff Bedroom 1', 'Staff Bedroom 2', 'Staff Bedroom 3', 'Staff Bedroom 5', 'Staff Bedroom 7'],
    'Staff Bedroom 7': ['Staff Bedroom 2', 'Staff Bedroom 3', 'Staff Bedroom 4', 'Staff Bedroom 6', 'Staff Kitchen/Dining'],
    'Staff Kitchen/Dining': ['Staff Bedroom 3', 'Staff Bedroom 4', 'Staff Bedroom 7']
  },
  'Landing': {
    'Master Bedroom': ['Bathroom (2F NW)', 'Guest Room 1'],
    'Office': ['Library 2F', 'Bathroom (2F NW)', 'Bathroom (2F NE)', 'Guest Room 1', 'Guest Room 4'],
    'Library 2F': ['Office', 'Bathroom (2F NE)', 'Guest Room 4'],
    'Bathroom (2F NW)': ['Master Bedroom', 'Office', 'Guest Room 1', 'Guest Room 2'],
    'Bathroom (2F NE)': ['Office', 'Library 2F', 'Guest Room 4', 'Guest Room 5'],
    'Bathroom (2F SE)': ['Guest Room 5', 'Guest Room 6', 'Gallery'],
    'Guest Room 1': ['Master Bedroom', 'Office', 'Bathroom (2F NW)', 'Guest Room 2', 'Guest Room 3'],
    'Guest Room 2': ['Bathroom (2F NW)', 'Guest Room 1', 'Guest Room 3'],
    'Guest Room 3': ['Guest Room 1', 'Guest Room 2', 'Gallery'],
    'Guest Room 4': ['Office', 'Library 2F', 'Bathroom (2F NE)', 'Guest Room 5', 'Guest Room 6'],
    'Guest Room 5': ['Bathroom (2F NE)', 'Guest Room 4', 'Guest Room 6', 'Bathroom (2F SE)'],
    'Guest Room 6': ['Guest Room 4', 'Guest Room 5', 'Bathroom (2F SE)', 'Gallery'],
    'Gallery': ['Guest Room 3', 'Guest Room 6', 'Bathroom (2F SE)']
  },
  'Roof Terrace': {
    'Storage Shed': ['Observatory', 'Greenhouse', 'Tearoom'],
    'Observatory': ['Storage Shed', 'Greenhouse'],
    'Greenhouse': ['Storage Shed', 'Observatory', 'Tearoom'],
    'Tearoom': ['Storage Shed', 'Greenhouse']
  }
};

export const NPC_ROSTER = [
  {
    id: 'lord-hintz',
    name: 'Lord Reginald Hintz',
    title: 'Lord of Hintz Manor',
    role: 'Host / Victim',
    category: 'Host',
    tokenColor: '#fcc419',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The wealthy and enigmatic owner of Hintz Manor. Known for his vast art collection, hidden debt, and rumoured sudden changes to his family testament.',
    personality: 'Arrogant, secretive, and demanding.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Den', 'Office', 'Wine Cellar', 'Hedonism Room', 'Gallery']
  },
  {
    id: 'butler-higgins',
    name: 'Arthur Higgins',
    title: 'Head Butler',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#74c0fc',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Has served Hintz Manor for thirty years. Knows every secret passage, keyhole, and scandal within the estate.',
    personality: 'Impeccably formal, watchful, and fiercely loyal to the manor reputation.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Central Hall 1F', 'Dining Room', 'Wine Cellar', 'Den', 'Ballroom']
  },
  {
    id: 'housekeeper-gable',
    name: 'Mrs. Martha Gable',
    title: 'Head Housekeeper',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#c2255c',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Manages the linen, keys, and domestic affairs. Recently discovered missing silverware and forged financial ledgers.',
    personality: 'Stern, sharp-tongued, and observant.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Laundry', 'Pantry', 'Kitchen', 'Staff Kitchen/Dining', 'Landing']
  },
  {
    id: 'chef-henri',
    name: 'Chef Henri Laurent',
    title: 'Master Chef',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#94d82d',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A fiery French culinary master with a dark past. Secretly owes vast sums to underground syndicate gamblers.',
    personality: 'Passionate, volatile, and proud.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Kitchen', 'Pantry', 'Wine Cellar', 'Dining Room']
  },
  {
    id: 'maid-clara',
    name: 'Clara Vance',
    title: 'Head Parlor Maid',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#f783ac',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Quiet and unassuming, Clara hears every conversation whispered behind heavy velvet curtains.',
    personality: 'Timid on the surface, calculating underneath.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Dining Room', 'Game Parlor', 'Ballroom', 'Laundry', 'Tearoom']
  },
  {
    id: 'valet-james',
    name: 'James Sterling',
    title: 'Personal Valet',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#0ca678',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Lord Hintz’s private valet. Holds compromising love letters between high-society guests.',
    personality: 'Smooth-talking, ambitious, and stealthy.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Coat Check', 'Master Bedroom', 'Master Closet', 'Laundry', 'Hedonism Room']
  },
  {
    id: 'gardener-thomas',
    name: 'Thomas Thorn',
    title: 'Head Gardener',
    role: 'Staff',
    category: 'Staff',
    tokenColor: '#2b8a3e',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Tends the greenhouse poisons, nightshades, and estate grounds. Secretly knows who dug the midnight graves.',
    personality: 'Gruff, solitary, and quiet.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Garden', 'Greenhouse', 'Storage Shed', 'Laboratory']
  },
  {
    id: 'prof-sterling',
    name: 'Prof. Thaddeus Sterling',
    title: 'Eccentric Antiquarian',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#cc5de8',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A disgraced university professor obsessed with ancient occult artifacts allegedly buried in Hintz Manor’s cellar.',
    personality: 'Obsessive, nervous, and articulate.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Wine Cellar', 'Laboratory', 'Library 1F', 'Library 2F', 'Gallery']
  },
  {
    id: 'gen-vance',
    name: 'Gen. Alistair Vance',
    title: 'Retired Army General',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#f76707',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Decorated military officer with a crippling gambling habit and an unresolved grudge from the colonial wars.',
    personality: 'Commanding, impatient, and rigid.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Game Parlor', 'Den', 'Wine Cellar', 'Dining Room']
  },
  {
    id: 'miss-vivienne',
    name: 'Miss Vivienne Duclair',
    title: 'Glamorous Actress',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#e03131',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A famous theater star whose lavish lifestyle conceals mounting blackmail demands from an unknown extortionist.',
    personality: 'Dramatic, charming, and guarded.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Ballroom', 'Hedonism Room', 'Tearoom', 'Gallery', 'Dining Room']
  },
  {
    id: 'lawyer-blackwood',
    name: 'Julian Blackwood, Esq.',
    title: 'Family Attorney',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#7950f2',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The cunning lawyer handling Lord Hintz’s revised last will and testament. Would profit immensely from a sudden demise.',
    personality: 'Cold, precise, and persuasive.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Office', 'Den', 'Library 1F', 'Wine Cellar']
  },
  {
    id: 'lady-eleanor',
    name: 'Lady Eleanor Hintz',
    title: 'Estranged Aristocrat',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#364fc7',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Lord Hintz’s estranged sister who claims half the estate belonged to her late husband.',
    personality: 'Haughty, vindictive, and sharp.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Gallery', 'Art Room', 'Tearoom', 'Master Bedroom', 'Ballroom']
  },
  {
    id: 'dr-aris',
    name: 'Dr. Charles Aris',
    title: 'Manor Physician',
    role: 'Guest',
    category: 'Guest',
    tokenColor: '#15aabf',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The family doctor with access to lethal medical narcotics and a suspicious history of sudden patient deaths.',
    personality: 'Calm, clinical, and enigmatic.',
    startingRoom: 'Dining Room',
    preferredRooms: ['Laboratory', 'Library 2F', 'Greenhouse', 'Observatory']
  }
];
