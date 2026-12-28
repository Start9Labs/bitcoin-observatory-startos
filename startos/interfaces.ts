import { storeJson } from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import { uiPort } from './utils'

export const setInterfaces = sdk.setupInterfaces(async ({ effects }) => {
  const publicAccess = await storeJson
    .read((s) => s.publicAccess)
    .const(effects)

  const origin = await sdk.MultiHost.of(effects, 'ui').bindPort(uiPort, {
    protocol: 'http',
    preferredExternalPort: 80,
  })

  return [
    await origin.export([
      sdk.createInterface(effects, {
        name: i18n('Web Interface'),
        id: 'ui',
        description: publicAccess
          ? i18n(
              'The live dashboard and 3D scene of your node. Public access is on: anyone who can reach it needs no password.',
            )
          : i18n('The live dashboard and 3D scene of your node'),
        type: 'ui',
        masked: false,
        schemeOverride: null,
        username: null,
        path: '',
        query: {},
      }),
    ]),
  ]
})
