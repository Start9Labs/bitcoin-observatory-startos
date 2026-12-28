import { sdk } from '../sdk'
import { addressLookup } from './addressLookup'
import { publicAccess } from './publicAccess'
import { setPassword } from './setPassword'

export const actions = sdk.Actions.of()
  .addAction(setPassword)
  .addAction(addressLookup)
  .addAction(publicAccess)
