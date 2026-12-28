import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'
import { setPasswordName } from './setPassword'

export const enablePublicAccess = sdk.Action.withoutInput(
  'enable-public-access',
  async ({ effects }) => {
    const on = await storeJson.read((s) => s.publicAccess).const(effects)
    return {
      name: i18n('Enable Public Access'),
      description: i18n(
        'Show the dashboard without a password to anyone who can reach the web interface.',
      ),
      warning: i18n(
        'Anyone who can reach the web interface, including other services on this server, will see the whole dashboard without a password. It shows this node’s version, its advertised addresses, and its peers and their addresses. Bitcoin Observatory restarts if it is running.',
      ),
      allowedStatuses: 'any',
      group: null,
      visibility: on ? 'hidden' : 'enabled',
    }
  },
  async ({ effects }) => {
    await storeJson.merge(effects, { publicAccess: true })
  },
)

export const disablePublicAccess = sdk.Action.withoutInput(
  'disable-public-access',
  async ({ effects }) => {
    const store = await storeJson
      .read((s) => ({ on: s.publicAccess, hasPassword: !!s.passwordHash }))
      .const(effects)
    return {
      name: i18n('Disable Public Access'),
      description: i18n(
        'Public access is on: anyone who can reach the web interface sees the dashboard without a password.',
      ),
      warning: store?.hasPassword
        ? i18n(
            'The web interface asks for the password again. Bitcoin Observatory restarts if it is running.',
          )
        : i18n(
            'No password is set, so Bitcoin Observatory stops until you run ${action}.',
            { action: setPasswordName },
          ),
      allowedStatuses: 'any',
      group: null,
      visibility: store?.on ? 'enabled' : 'hidden',
    }
  },
  async ({ effects }) => {
    await storeJson.merge(effects, { publicAccess: false })
  },
)
