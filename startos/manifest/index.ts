import { setupManifest } from '@start9labs/start-sdk'
import { long, short } from './i18n'

export const manifest = setupManifest({
  id: 'bitcoin-observatory',
  title: 'Bitcoin Observatory',
  license: 'MIT',
  packageRepo: 'https://github.com/Start9Labs/bitcoin-observatory-startos',
  upstreamRepo: 'https://github.com/Start9Labs/bitcoin-observatory',
  marketingUrl: 'https://start9.com/',
  donationUrl: null,
  description: { short, long },
  volumes: ['main', 'startos'],
  images: {
    observatory: {
      source: {
        dockerTag:
          'ghcr.io/start9labs/bitcoin-observatory:1.0.0@sha256:f4907ee6942c8ec29479778aacd37ad04c3cba20979b2a2bdadeb6116b15a77e',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
