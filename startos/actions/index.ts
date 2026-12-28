import { sdk } from '../sdk'
import { disableAddressLookup, enableAddressLookup } from './addressLookup'
import { disablePublicAccess, enablePublicAccess } from './publicAccess'
import { setPassword } from './setPassword'

export const actions = sdk.Actions.of()
  .addAction(setPassword)
  .addAction(enableAddressLookup)
  .addAction(disableAddressLookup)
  .addAction(enablePublicAccess)
  .addAction(disablePublicAccess)
