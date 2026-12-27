import { sdk } from './sdk'

export const { createBackup, restoreInit } = sdk.setupBackups(async () =>
  sdk.Backups.ofVolumes('startos').addVolume('main', {
    backupOptions: { delete: true, exclude: ['/observatory/chain/'] },
  }),
)
