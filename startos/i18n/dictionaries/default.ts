export const DEFAULT_LANG = 'en_US'

const dict = {
  // main.ts
  'Web Interface': 0,
  'The web interface is ready': 1,
  'The web interface is not ready': 2,
  'Bitcoin Connection': 3,
  'Update Bitcoin so Start9 Bitcoin UI can connect to it': 4,
  'Connected to Bitcoin': 5,
  'Connecting to Bitcoin': 6,
  'Cannot connect to Bitcoin': 7,
  'Start9 Bitcoin UI is not responding': 8,
  'In StartOS, open this service’s page and run ${action}.': 21,
  'Turn it on with the ${action} action in StartOS.': 22,
  'Check that Fulcrum is installed and running in StartOS.': 32,

  // interfaces.ts
  'The live dashboard and 3D scene of your node': 9,
  'The live dashboard and 3D scene of your node. Public access is on: anyone who can reach it needs no password.': 31,

  // actions
  'Set Password': 10,
  'Generate a new random password for the web interface.': 11,
  'Replaces the current password and signs everyone out. Start9 Bitcoin UI restarts if it is running.': 12,
  'Your Password': 13,
  'Save this password now: it cannot be shown again. If you lose it, run ${action} again to replace it.': 14,

  // init
  'Set the password you will use to open the web interface': 15,
  'Let the search box look up the balance and history of any Bitcoin address. This requires Fulcrum, installed and synced on this server.': 33,

  // actions/addressLookup.ts
  'Enable Address Lookup': 16,
  'Disable Address Lookup': 17,
  'Let the search box look up Bitcoin addresses, using Fulcrum on this server.': 18,
  'Address lookup is on: the search box looks up Bitcoin addresses using Fulcrum on this server.': 19,
  'Fulcrum becomes a dependency: it has to be installed, running and synced. Start9 Bitcoin UI restarts if it is running.': 20,
  'The search box stops looking up Bitcoin addresses, and Fulcrum is no longer needed. Start9 Bitcoin UI restarts if it is running.': 23,

  // actions/publicAccess.ts
  'Enable Public Access': 24,
  'Disable Public Access': 25,
  'Show the dashboard without a password to anyone who can reach the web interface.': 26,
  'Public access is on: anyone who can reach the web interface sees the dashboard without a password.': 27,
  'Anyone who can reach the web interface, including other services on this server, will see the whole dashboard without a password. It shows this node’s version, its advertised addresses, and its peers and their addresses. Start9 Bitcoin UI restarts if it is running.': 28,
  'The web interface asks for the password again. Start9 Bitcoin UI restarts if it is running.': 29,
  'No password is set, so Start9 Bitcoin UI stops until you run ${action}.': 30,
} as const

/**
 * Plumbing. DO NOT EDIT.
 */
export type I18nKey = keyof typeof dict
export type LangDict = Record<(typeof dict)[I18nKey], string>
export default dict
