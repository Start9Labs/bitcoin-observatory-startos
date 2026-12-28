import { FileHelper, z } from '@start9labs/start-sdk'
import { sdk } from '../sdk'

export const storeJson = FileHelper.json(
  { base: sdk.volumes.startos, subpath: 'store.json' },
  z.looseObject({
    passwordHash: z.string().optional().catch(undefined),
    addressIndexer: z.enum(['off', 'fulcrum']).catch('off'),
    publicAccess: z.boolean().catch(false),
  }),
)

export const addressLookupEnabled = storeJson.read(
  (s) => s.addressIndexer === 'fulcrum',
)
