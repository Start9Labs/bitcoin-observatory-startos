import type { manifest as bitcoinManifest } from 'bitcoin-core-startos/startos/manifest'
import {
  rpcCookieName,
  rpcHostId,
  rpcPort,
  rpcVolumeId,
} from 'bitcoin-core-startos/startos/utils'
import { electrumPort, mainHostId } from 'fulcrum-startos/startos/utils'
import { enableAddressLookupName } from './actions/addressLookup'
import { setPasswordName } from './actions/setPassword'
import { addressLookupEnabled, storeJson } from './fileModels/store.json'
import { i18n } from './i18n'
import { sdk } from './sdk'
import { uiPort } from './utils'

export const main = sdk.setupMain(async ({ effects }) => {
  // undefined while Bitcoin is not installed
  const hasRpcVolume = await sdk
    .getServiceManifest(effects, 'bitcoind', (m) =>
      m?.volumes.includes(rpcVolumeId),
    )
    .const()
  if (hasRpcVolume === false) {
    return sdk.Daemons.of(effects).addHealthCheck('bitcoin', {
      ready: {
        display: i18n('Bitcoin Connection'),
        gracePeriod: 0,
        trigger: sdk.trigger.onceTrigger,
        fn: () => ({
          result: 'failure',
          message: i18n(
            'Update Bitcoin so Start9 Bitcoin UI can connect to it',
          ),
        }),
      },
      requires: [],
    })
  }

  const rpcAddress = await sdk.host
    .getBridgeAddress(effects, {
      packageId: 'bitcoind',
      hostId: rpcHostId,
      internalPort: rpcPort,
      ssl: false,
    })
    .const()

  const lookupEnabled = await addressLookupEnabled.const(effects)
  const electrumAddress = lookupEnabled
    ? await sdk.host
        .getBridgeAddress(effects, {
          packageId: 'fulcrum',
          hostId: mainHostId,
          internalPort: electrumPort,
          ssl: false,
        })
        .const()
    : null

  const publicAccess = await storeJson
    .read((s) => s.publicAccess)
    .const(effects)

  const passwordHash = await storeJson
    .read((s) => s.passwordHash)
    .const(effects)

  const mounts = sdk.Mounts.of().mountVolume({
    volume: sdk.volumes.main,
    subpath: null,
    mountpoint: '/data',
    readonly: false,
  })

  return sdk.Daemons.of(effects)
    .addDaemon('bitcoin-ui', {
      subcontainer: sdk.SubContainer.of(
        effects,
        { imageId: 'bitcoin-ui' },
        hasRpcVolume
          ? mounts.mountDependency<typeof bitcoinManifest>({
              dependencyId: 'bitcoind',
              volumeId: rpcVolumeId,
              subpath: null,
              mountpoint: '/mnt/bitcoin',
              readonly: true,
            })
          : mounts,
        'bitcoin-ui',
      ),
      exec: {
        command: sdk.useEntrypoint(),
        env: {
          BITCOIN_UI_LISTEN: `[::]:${uiPort}`,
          BITCOIN_UI_PUBLIC: publicAccess ? 'true' : undefined,
          BITCOIN_UI_TRUSTED_PROXY: publicAccess
            ? await sdk.getOsIp(effects)
            : undefined,
          BITCOIN_UI_PASSWORD_HASH: passwordHash ?? undefined,
          BITCOIN_UI_PASSWORD_HELP: i18n(
            'In StartOS, open this service’s page and run ${action}.',
            { action: setPasswordName },
          ),
          BITCOIN_UI_ELECTRUM_ADDR: electrumAddress ?? undefined,
          BITCOIN_UI_ADDRESS_LOOKUP_HELP: lookupEnabled
            ? i18n('Check that Fulcrum is installed and running in StartOS.')
            : i18n('Turn it on with the ${action} action in StartOS.', {
                action: enableAddressLookupName,
              }),
          BITCOIN_UI_RPC_URL: rpcAddress ? `http://${rpcAddress}` : undefined,
          BITCOIN_UI_RPC_COOKIE_FILE: `/mnt/bitcoin/${rpcCookieName}`,
        },
      },
      ready: {
        display: i18n('Web Interface'),
        fn: () =>
          sdk.healthCheck.checkPortListening(effects, uiPort, {
            successMessage: i18n('The web interface is ready'),
            errorMessage: i18n('The web interface is not ready'),
          }),
      },
      requires: [],
    })
    .addHealthCheck('bitcoin', {
      ready: {
        display: i18n('Bitcoin Connection'),
        trigger: sdk.trigger.statusTrigger(30_000, {
          starting: 5_000,
          failure: 5_000,
        }),
        fn: async (signal) => {
          const health: {
            status: 'connecting' | 'ok' | 'error'
            statusMessage: string | null
          } | null = await fetch(`http://127.0.0.1:${uiPort}/api/health`, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
          })
            .then((r) => r.json())
            .catch(() => null)
          switch (health?.status) {
            case 'ok':
              return {
                result: 'success',
                message: i18n('Connected to Bitcoin'),
              }
            case 'connecting':
              return {
                result: 'starting',
                message: health.statusMessage ?? i18n('Connecting to Bitcoin'),
              }
            case 'error':
              return {
                result: 'failure',
                message:
                  health.statusMessage ?? i18n('Cannot connect to Bitcoin'),
              }
            default:
              return {
                result: 'failure',
                message: i18n('Start9 Bitcoin UI is not responding'),
              }
          }
        },
      },
      requires: ['bitcoin-ui'],
    })
})
