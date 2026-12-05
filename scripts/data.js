/**
 * Central configuration, room graph, floor metadata, weapons, motives, and 13-NPC roster.
 */
export const HINTZ_MANOR = {
  ID: 'hintz-manor',
  TITLE: 'Hintz Manor',
  GM_CASE_JOURNAL_NAME: 'Hintz Manor — GM Case File',
  SETTINGS: {
    PUBLIC_STATE: 'publicState',
    CO_TRAVEL_PROBABILITY: 'coTravelProbability',
    NOVELTY_WEIGHT: 'noveltyWeight',
    AUTO_EXECUTE_NPC_MOVE: 'autoExecuteNPCMove'
  },
  FLAGS: {
    NPC_ID: 'npcId',
    FLOOR_KEY: 'floorKey',
    NOTEBOOK: 'detectiveNotebook',
    CASE_DATA: 'caseData',
    TOOLS: 'acquiredTools',
    ACCUSATION: 'accusation'
  },
  DEFAULTS: {
    CO_TRAVEL_PROBABILITY: 0.5,
    NOVELTY_WEIGHT: 0.7,
    AUTO_EXECUTE_NPC_MOVE: false
  },
  STATUS: {
    SETUP: 'SETUP',
    IN_PROGRESS: 'IN_PROGRESS',
    CRIME_COMMITTED: 'CRIME_COMMITTED',
    SOLVED: 'SOLVED'
  }
};

export const WEAPONS = [
  'Candlestick',
  'Dagger',
  'Lead Pipe',
  'Revolver',
  'Rope',
  'Wrench',
  'Poison Vial'
];

export const MOTIVE_TYPES = [
  {
    motive: 'Inheritance & Will Revision',
    secret: 'Discovered {victim} quietly cut them out of the revised estate testament.'
  },
  {
    motive: 'Blackmail & Scandal Cover-up',
    secret: 'Learned {victim} locks incriminating letters inside the Study safe.'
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

export const DEFAULT_ROOMS = [
  { name: 'Study', color: '#7a3e2e', x: 400, y: 400, width: 1200, height: 1100 },
  { name: 'Library', color: '#4c5f8a', x: 1700, y: 400, width: 1200, height: 1100 },
  { name: 'Billiard Room', color: '#2e6f54', x: 3000, y: 400, width: 1200, height: 1100 },
  { name: 'Conservatory', color: '#4a7c3a', x: 4300, y: 400, width: 1300, height: 1100 },
  { name: 'Hall', color: '#8f7236', x: 400, y: 1700, width: 1600, height: 1300 },
  { name: 'Ballroom', color: '#7a5a8a', x: 2200, y: 1700, width: 1800, height: 1300 },
  { name: 'Lounge', color: '#8a4a5f', x: 4200, y: 1700, width: 1400, height: 1300 },
  { name: 'Dining Room', color: '#8a5d3b', x: 400, y: 3200, width: 1800, height: 1200 },
  { name: 'Kitchen', color: '#5c6b73', x: 2400, y: 3200, width: 1600, height: 1200 },
  { name: 'Servants Quarters', color: '#5b4e63', x: 4200, y: 3200, width: 1400, height: 1200 }
];

export const ROOM_GRAPH = {
  'Hall': ['Study', 'Lounge', 'Library', 'Ballroom', 'Dining Room'],
  'Study': ['Hall', 'Library', 'Kitchen'],
  'Library': ['Study', 'Hall', 'Billiard Room'],
  'Billiard Room': ['Library', 'Conservatory', 'Ballroom'],
  'Conservatory': ['Billiard Room', 'Ballroom', 'Lounge'],
  'Ballroom': ['Conservatory', 'Billiard Room', 'Hall', 'Kitchen', 'Dining Room'],
  'Kitchen': ['Ballroom', 'Dining Room', 'Servants Quarters', 'Study'],
  'Servants Quarters': ['Kitchen', 'Dining Room'],
  'Dining Room': ['Lounge', 'Hall', 'Ballroom', 'Kitchen', 'Servants Quarters'],
  'Lounge': ['Hall', 'Dining Room', 'Conservatory']
};

export const NPC_ROSTER = [
  {
    id: 'lord-hintz',
    name: 'Lord Reginald Hintz',
    title: 'Lord of Hintz Manor',
    role: 'Host / Victim',
    category: 'Host',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The wealthy and enigmatic owner of Hintz Manor. Known for his vast art collection, hidden debt, and rumoured sudden changes to his family testament.',
    personality: 'Arrogant, secretive, and demanding.',
    startingRoom: 'Study'
  },
  {
    id: 'butler-higgins',
    name: 'Arthur Higgins',
    title: 'Head Butler',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Has served Hintz Manor for thirty years. Knows every secret passage, keyhole, and scandal within the estate.',
    personality: 'Impeccably formal, watchful, and fiercely loyal to the manor reputation.',
    startingRoom: 'Hall'
  },
  {
    id: 'housekeeper-gable',
    name: 'Mrs. Martha Gable',
    title: 'Head Housekeeper',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Manages the linen, keys, and domestic affairs. Recently discovered missing silverware and forged financial ledgers.',
    personality: 'Stern, sharp-tongued, and observant.',
    startingRoom: 'Servants Quarters'
  },
  {
    id: 'chef-henri',
    name: 'Chef Henri Laurent',
    title: 'Master Chef',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A fiery French culinary master with a dark past. Secretly owes vast sums to underground syndicate gamblers.',
    personality: 'Passionate, volatile, and proud.',
    startingRoom: 'Kitchen'
  },
  {
    id: 'maid-clara',
    name: 'Clara Vance',
    title: 'Head Parlor Maid',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Quiet and unassuming, Clara hears every conversation whispered behind heavy velvet curtains.',
    personality: 'Timid on the surface, calculating underneath.',
    startingRoom: 'Dining Room'
  },
  {
    id: 'valet-james',
    name: 'James Sterling',
    title: 'Personal Valet',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Lord Hintz’s private valet. Holds compromising love letters between high-society guests.',
    personality: 'Smooth-talking, ambitious, and stealthy.',
    startingRoom: 'Billiard Room'
  },
  {
    id: 'gardener-thomas',
    name: 'Thomas Thorn',
    title: 'Head Gardener',
    role: 'Staff',
    category: 'Staff',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Tends the conservatory poisons, nightshades, and estate grounds. Secretly knows who dug the midnight graves.',
    personality: 'Gruff, solitary, and quiet.',
    startingRoom: 'Conservatory'
  },
  {
    id: 'prof-sterling',
    name: 'Prof. Thaddeus Sterling',
    title: 'Eccentric Antiquarian',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A disgraced university professor obsessed with ancient occult artifacts allegedly buried in Hintz Manor’s cellar.',
    personality: 'Obsessive, nervous, and articulate.',
    startingRoom: 'Library'
  },
  {
    id: 'gen-vance',
    name: 'Gen. Alistair Vance',
    title: 'Retired Army General',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Decorated military officer with a crippling gambling habit and an unresolved grudge from the colonial wars.',
    personality: 'Commanding, impatient, and rigid.',
    startingRoom: 'Lounge'
  },
  {
    id: 'miss-vivienne',
    name: 'Miss Vivienne Duclair',
    title: 'Glamorous Actress',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'A famous theater star whose lavish lifestyle conceals mounting blackmail demands from an unknown extortionist.',
    personality: 'Dramatic, charming, and guarded.',
    startingRoom: 'Ballroom'
  },
  {
    id: 'lawyer-blackwood',
    name: 'Julian Blackwood, Esq.',
    title: 'Family Attorney',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The cunning lawyer handling Lord Hintz’s revised last will and testament. Would profit immensely from a sudden demise.',
    personality: 'Cold, precise, and persuasive.',
    startingRoom: 'Study'
  },
  {
    id: 'lady-eleanor',
    name: 'Lady Eleanor Hintz',
    title: 'Estranged Aristocrat',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'Lord Hintz’s estranged sister who claims half the estate belonged to her late husband.',
    personality: 'Haughty, vindictive, and sharp.',
    startingRoom: 'Conservatory'
  },
  {
    id: 'dr-aris',
    name: 'Dr. Charles Aris',
    title: 'Manor Physician',
    role: 'Guest',
    category: 'Guest',
    avatar: 'icons/svg/mystery-man.svg',
    bio: 'The family doctor with access to lethal medical narcotics and a suspicious history of sudden patient deaths.',
    personality: 'Calm, clinical, and enigmatic.',
    startingRoom: 'Library'
  }
];
