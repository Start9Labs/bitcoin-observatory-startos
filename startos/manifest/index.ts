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
          'ghcr.io/start9labs/bitcoin-observatory:1.0.0@sha256:9a7d7944e876a8496a6750d8bd7851496d3bd53a2425b15f4772bcc8560fa069',
      },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
