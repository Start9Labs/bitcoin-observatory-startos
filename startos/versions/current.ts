import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '1.2.0:0',
  releaseNotes: {
    en_US: `- You now choose which transactions to be told about: press “Notify me when mined” on an unconfirmed transaction. A Watching panel lists them and shows which have been mined.
- The sound plays only for those transactions, so the mute button is gone.

[Full release notes](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.2.0)`,
    es_ES: `- Ahora eliges de qué transacciones quieres recibir aviso: pulsa «Notify me when mined» en una transacción sin confirmar. El panel «Watching» las enumera y muestra cuáles se han minado.
- El sonido solo suena para esas transacciones, por lo que el botón de silenciar ya no está.

[Notas de la versión completas](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.2.0)`,
    de_DE: `- Sie wählen jetzt, zu welchen Transaktionen Sie benachrichtigt werden: Klicken Sie bei einer unbestätigten Transaktion auf „Notify me when mined“. Das Feld „Watching“ listet sie auf und zeigt, welche gemined wurden.
- Der Ton erklingt nur für diese Transaktionen, daher entfällt die Schaltfläche zum Stummschalten.

[Vollständige Versionshinweise](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.2.0)`,
    pl_PL: `- Teraz wybierasz, o których transakcjach chcesz otrzymywać powiadomienia: naciśnij „Notify me when mined” przy niepotwierdzonej transakcji. Panel „Watching” wyświetla ich listę i pokazuje, które zostały wykopane.
- Dźwięk rozlega się tylko dla tych transakcji, dlatego przycisk wyciszenia zniknął.

[Pełne informacje o wydaniu](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.2.0)`,
    fr_FR: `- Vous choisissez désormais les transactions pour lesquelles être averti : cliquez sur « Notify me when mined » sur une transaction non confirmée. Le panneau « Watching » les énumère et indique celles qui ont été minées.
- Le son ne retentit que pour ces transactions ; le bouton de sourdine a donc disparu.

[Notes de version complètes](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.2.0)`,
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
