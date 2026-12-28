import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { setPasswordName } from './setPassword'

export const publicAccess = sdk.Action.withoutInput(
  'public-access',
  async ({ effects }) => {
    const store = await storeJson
      .read((s) => ({ on: s.publicAccess, hasPassword: !!s.passwordHash }))
      .const(effects)
    return {
      name: store?.on
        ? i18n('Disable Public Access')
        : i18n('Enable Public Access'),
      description: store?.on
        ? i18n(
            'Public access is on: anyone who can reach the web interface sees the dashboard without a password.',
          )
        : i18n(
            'Show the dashboard without a password to anyone who can reach the web interface.',
          ),
      warning: !store?.on
        ? i18n(
            'Anyone who can reach the web interface will see the whole dashboard without a password, including this node’s version, the addresses it advertises, and its peers and their addresses. StartOS still decides where the web interface can be reached. Bitcoin Observatory restarts if it is running.',
          )
        : store.hasPassword
          ? i18n(
              'The web interface asks for the password again. Bitcoin Observatory restarts if it is running.',
            )
          : i18n(
              'No password is set, so Bitcoin Observatory stops until you run ${action}.',
              { action: setPasswordName },
            ),
      allowedStatuses: 'any',
      group: null,
      visibility: 'enabled',
    }
  },
  async ({ effects }) => {
    const on = await storeJson.read((s) => s.publicAccess).once()
    await storeJson.merge(effects, { publicAccess: !on })
  },
)
