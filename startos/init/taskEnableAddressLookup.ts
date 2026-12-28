import { enableAddressLookup } from '../actions/addressLookup'
import { addressLookupEnabled } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { manifest } from '../manifest'
import { sdk } from '../sdk'

export const taskEnableAddressLookup = sdk.setupOnInit(
  async (effects, kind) => {
    if (await addressLookupEnabled.const(effects)) {
      await sdk.action.clearTask(
        effects,
        `${manifest.id}:${enableAddressLookup.id}`,
      )
    } else if (kind === 'install') {
      await sdk.action.createOwnTask(effects, enableAddressLookup, 'optional', {
        reason: i18n(
          'Let the search box look up the balance and history of any Bitcoin address. This requires Fulcrum, installed and synced on this server.',
        ),
      })
    }
  },
)
