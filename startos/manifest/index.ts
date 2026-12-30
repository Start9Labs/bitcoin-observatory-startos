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
          'ghcr.io/start9labs/start9-bitcoin-ui:1.1.0@sha256:4499b27594afc6153f56d7d867380e3d109d42b58d6058f04a6d4430167c1a43',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
