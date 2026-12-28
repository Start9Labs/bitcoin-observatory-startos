import { addressLookupEnabled, storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const enableAddressLookupName = i18n('Enable Address Lookup')

export const enableAddressLookup = sdk.Action.withoutInput(
  'enable-address-lookup',
  async ({ effects }) => ({
    name: enableAddressLookupName,
    description: i18n(
      'Let the search box look up Bitcoin addresses, using Fulcrum on this server.',
    ),
    warning: i18n(
      'Fulcrum becomes a dependency: it has to be installed, running and synced. Bitcoin Observatory restarts if it is running.',
    ),
    allowedStatuses: 'any',
    group: null,
    visibility: (await addressLookupEnabled.const(effects))
      ? 'hidden'
      : 'enabled',
  }),
  async ({ effects }) => {
    await storeJson.merge(effects, { addressIndexer: 'fulcrum' })
  },
)

export const disableAddressLookup = sdk.Action.withoutInput(
  'disable-address-lookup',
  async ({ effects }) => ({
    name: i18n('Disable Address Lookup'),
    description: i18n(
      'Address lookup is on: the search box looks up Bitcoin addresses using Fulcrum on this server.',
    ),
    warning: i18n(
      'The search box stops looking up Bitcoin addresses, and Fulcrum is no longer needed. Bitcoin Observatory restarts if it is running.',
    ),
    allowedStatuses: 'any',
    group: null,
    visibility: (await addressLookupEnabled.const(effects))
      ? 'enabled'
      : 'hidden',
  }),
  async ({ effects }) => {
    await storeJson.merge(effects, { addressIndexer: 'off' })
  },
)
