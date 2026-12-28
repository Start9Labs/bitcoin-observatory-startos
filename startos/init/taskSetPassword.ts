import { setPassword } from '../actions/setPassword'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { manifest } from '../manifest'
import { sdk } from '../sdk'

export const taskSetPassword = sdk.setupOnInit(async (effects) => {
  const needsNoPassword = await storeJson
    .read((s) => s.publicAccess || !!s.passwordHash)
    .const(effects)
  if (needsNoPassword) {
    await sdk.action.clearTask(effects, `${manifest.id}:${setPassword.id}`)
  } else {
    await sdk.action.createOwnTask(effects, setPassword, 'critical', {
      reason: i18n('Set the password you will use to open the web interface'),
    })
  }
})
