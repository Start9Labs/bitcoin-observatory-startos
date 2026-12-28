import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const enableAddressLookupName = i18n('Enable Address Lookup')

export const addressLookup = sdk.Action.withoutInput(
  'address-lookup',
  async ({ effects }) => {
    const on =
      (await storeJson.read((s) => s.addressIndexer).const(effects)) ===
      'fulcrum'
    return {
      name: on ? i18n('Disable Address Lookup') : enableAddressLookupName,
      description: on
        ? i18n(
            'Address lookup is on: the search box looks up Bitcoin addresses using Fulcrum on this server.',
          )
        : i18n(
            'Let the search box look up Bitcoin addresses, using Fulcrum on this server.',
          ),
      warning: on
        ? i18n(
            'The search box stops looking up Bitcoin addresses, and Fulcrum is no longer needed. Bitcoin Observatory restarts if it is running.',
          )
        : i18n(
            'Fulcrum becomes a dependency: it has to be installed, running and synced. Bitcoin Observatory restarts if it is running.',
          ),
      allowedStatuses: 'any',
      group: null,
      visibility: 'enabled',
    }
  },
  async ({ effects }) => {
    const indexer = await storeJson.read((s) => s.addressIndexer).once()
    await storeJson.merge(effects, {
      addressIndexer: indexer === 'fulcrum' ? 'off' : 'fulcrum',
    })
  },
)
