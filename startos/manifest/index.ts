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
          'ghcr.io/start9labs/start9-bitcoin-ui:1.2.0@sha256:d3d40c77d5c6716171ac374438c46912debc956dd3913dd293c10ac310984f18',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
