import { setupManifest } from '@start9labs/start-sdk'
import { long, short } from './i18n'

export const manifest = setupManifest({
  id: 'bitcoin-observatory',
  title: 'Bitcoin Observatory',
  license: 'MIT',
  packageRepo: 'https://github.com/Start9Labs/bitcoin-observatory-startos',
  upstreamRepo: 'https://github.com/Start9Labs/bitcoin-observatory-startos',
  marketingUrl: 'https://start9.com/',
  donationUrl: null,
  description: { short, long },
  volumes: ['main', 'startos'],
  images: {
    observatory: {
      source: { dockerBuild: {} },
      arch: ['x86_64', 'aarch64'],
    },
  },
})
