import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

const { InputSpec, Value } = sdk
export const addressLookupName = i18n('Address Lookup')

export const addressLookup = sdk.Action.withInput(
  'address-lookup',
  {
    name: addressLookupName,
    description: i18n(
      'Let the search box look up Bitcoin addresses, using an indexer on this server.',
    ),
    warning: null,
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  },
  InputSpec.of({
    addressIndexer: Value.select({
      name: i18n('Indexer'),
      description: i18n(
        'The indexer to ask. It has to be installed, running and synced.',
      ),
      default: 'off',
      values: { off: i18n('Off'), electrs: 'Electrs', fulcrum: 'Fulcrum' },
    }),
  }),
  async () =>
    storeJson.read(({ addressIndexer }) => ({ addressIndexer })).once(),
  async ({ effects, input }) => storeJson.merge(effects, input),
)
