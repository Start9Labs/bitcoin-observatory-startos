import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '1.0.0:0',
  releaseNotes: {
    en_US:
      'The first release of Bitcoin Observatory: a live dashboard of your Bitcoin node and a 3D scene of the network it knows and the chain it holds.',
    es_ES:
      'La primera versión de Bitcoin Observatory: un panel en vivo de tu nodo Bitcoin y una escena 3D de la red que conoce y la cadena que guarda.',
    de_DE:
      'Die erste Version von Bitcoin Observatory: ein Live-Dashboard Ihres Bitcoin-Nodes und eine 3D-Szene des Netzwerks, das er kennt, und der Chain, die er speichert.',
    pl_PL:
      'Pierwsze wydanie Bitcoin Observatory: panel na żywo Twojego węzła Bitcoin oraz scena 3D znanej mu sieci i przechowywanego przez niego łańcucha.',
    fr_FR:
      'La première version de Bitcoin Observatory : un tableau de bord en direct de votre nœud Bitcoin et une scène 3D du réseau qu’il connaît et de la chaîne qu’il conserve.',
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
