export const DEFAULT_LANG = 'en_US'

const dict = {
  // main.ts
  'Web Interface': 0,
  'The web interface is ready': 1,
  'The web interface is not ready': 2,
  'Bitcoin Connection': 3,
  'Update Bitcoin so Bitcoin Observatory can connect to it': 4,
  'Connected to Bitcoin': 5,
  'Connecting to Bitcoin': 6,
  'Cannot connect to Bitcoin': 7,
  'Bitcoin Observatory is not responding': 8,
  'In StartOS, open this service’s page and run Set Password.': 21,
  'Turn it on with the Address Lookup action in StartOS.': 22,

  // interfaces.ts
  'The live dashboard and 3D scene of your node': 9,

  // actions
  'Set Password': 10,
  'Generate a new random password for the web interface.': 11,
  'Replaces the current password and signs everyone out. Bitcoin Observatory restarts if it is running.': 12,
  'Your Password': 13,
  'Save this password now: it cannot be shown again. If you lose it, run Set Password again to replace it.': 14,

  // init
  'Set the password you will use to open the web interface': 15,

  // actions/addressLookup.ts
  'Address Lookup': 16,
  'Let the search box look up Bitcoin addresses, using an indexer on this server.': 17,
  Indexer: 18,
  'The indexer to ask. It has to be installed, running and synced.': 19,
  Off: 20,
} as const

/**
 * Plumbing. DO NOT EDIT.
 */
export type I18nKey = keyof typeof dict
export type LangDict = Record<(typeof dict)[I18nKey], string>
export default dict
