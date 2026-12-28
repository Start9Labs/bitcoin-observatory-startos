import { setupManifest } from '@start9labs/start-sdk'
import { long, short } from './i18n'

export const manifest = setupManifest({
  id: 'start9-bitcoin-ui',
  title: 'Start9 Bitcoin UI',
  license: 'MIT',
  packageRepo: 'https://github.com/Start9Labs/start9-bitcoin-ui-startos',
  upstreamRepo: 'https://github.com/Start9Labs/start9-bitcoin-ui',
  marketingUrl: 'https://start9.com/',
  donationUrl: null,
  description: { short, long },
  volumes: ['main', 'startos'],
  images: {
    'bitcoin-ui': {
      source: {
        dockerTag:
          'ghcr.io/start9labs/start9-bitcoin-ui:1.0.0@sha256:c9d82ea6a288061b1dd146abfa807900b56921fa9a52c8e0c926f8d540b1aa8a',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
