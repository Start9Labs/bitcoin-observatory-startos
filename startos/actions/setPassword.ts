import { utils } from '@start9labs/start-sdk'
import { storeJson } from '../fileModels/store.json'
import { i18n } from '../i18n'
import { sdk } from '../sdk'

export const setPasswordName = i18n('Set Password')

export const setPassword = sdk.Action.withoutInput(
  'set-password',
  async ({ effects }) => ({
    name: setPasswordName,
    description: i18n('Generate a new random password for the web interface.'),
    warning: (await storeJson.read((s) => s.passwordHash).const(effects))
      ? i18n(
          'Replaces the current password and signs everyone out. Bitcoin Observatory restarts if it is running.',
        )
      : null,
    allowedStatuses: 'any',
    group: null,
    visibility: 'enabled',
  }),
  async ({ effects }) => {
    const password = utils.getDefaultString({
      charset: 'a-z,A-Z,0-9',
      len: 22,
    })
    const { stdout } = await sdk.SubContainer.withTemp(
      effects,
      { imageId: 'observatory' },
      null,
      'hash-password',
      (sub) =>
        sub.execFail(['/observatory', 'hash-password'], { input: password }),
    )
    await storeJson.merge(effects, { passwordHash: stdout.toString().trim() })

    return {
      version: '1',
      title: i18n('Your Password'),
      message: i18n(
        'Save this password now: it cannot be shown again. If you lose it, run ${action} again to replace it.',
        { action: setPasswordName },
      ),
      result: {
        type: 'single',
        value: password,
        masked: true,
        copyable: true,
        qr: false,
        launchable: false,
      },
    }
  },
)
