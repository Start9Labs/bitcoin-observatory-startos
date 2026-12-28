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
          'ghcr.io/start9labs/start9-bitcoin-ui:1.0.1@sha256:75b8c2380837f9f8aed26c673b70e555b97b62e22b4087a13179637fe36f4310',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
