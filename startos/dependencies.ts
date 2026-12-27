import { storeJson } from './fileModels/store.json'
import { bitcoinDescription, indexerDescription } from './manifest/i18n'
import { sdk } from './sdk'

const bitcoin = sdk.Dependency.required('bitcoind', {
  description: bitcoinDescription,
  metadata: {
    title: 'Bitcoin',
    icon: 'https://raw.githubusercontent.com/Start9Labs/bitcoin-core-startos/feec0b1dae42961a257948fe39b40caf8672fce1/dep-icon.svg',
  },
  versionRange:
    '(>=28.4:42 && <29) || (>=29.5:4 && <30) || (>=30.4:4 && <31) || >=31.2:4 || >=#knotsprerdts:29.3:33 || >=#roots:29.4:1',
  kind: 'running',
  healthChecks: ['bitcoind'],
})

const electrs = sdk.Dependency.optional('electrs', {
  description: indexerDescription,
  metadata: {
    title: 'Electrs',
    icon: 'https://raw.githubusercontent.com/Start9Labs/electrs-startos/759a52bb0f72b422d92fd1230c3567d532806677/icon.svg',
  },
  versionRange: '>=0.11.1:2',
  kind: 'running',
  healthChecks: ['sync'],
  enabled: async ({ effects }) =>
    (await storeJson.read((s) => s.addressIndexer).const(effects)) ===
    'electrs',
})

const fulcrum = sdk.Dependency.optional('fulcrum', {
  description: indexerDescription,
  metadata: {
    title: 'Fulcrum',
    icon: 'https://raw.githubusercontent.com/Start9Labs/fulcrum-startos/226b89a8880f942bbea2e9777545469c260258f0/icon.png',
  },
  versionRange: '>=2.1.0:8',
  kind: 'running',
  healthChecks: ['sync-progress'],
  enabled: async ({ effects }) =>
    (await storeJson.read((s) => s.addressIndexer).const(effects)) ===
    'fulcrum',
})

export const dependencies = sdk.Dependencies.of()
  .addDependency(bitcoin)
  .addDependency(electrs)
  .addDependency(fulcrum)
