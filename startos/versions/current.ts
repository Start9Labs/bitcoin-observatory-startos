import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '1.1.0:0',
  releaseNotes: {
    en_US: `- You can now open a transaction or address from a link, so this page can serve as the block explorer of a wallet such as Sparrow.
- While an unconfirmed transaction is open, a sound plays and the tab’s title changes when it is mined. This needs Bitcoin’s transaction index. A button on the page mutes the sound.

[Full release notes](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.1.0)`,
    es_ES: `- Ahora puedes abrir una transacción o una dirección desde un enlace, de modo que esta página puede servir como explorador de bloques de una cartera como Sparrow.
- Mientras una transacción sin confirmar está abierta, suena un aviso y cambia el título de la pestaña cuando se mina. Requiere el índice de transacciones de Bitcoin. Un botón de la página silencia el sonido.

[Notas de la versión completas](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.1.0)`,
    de_DE: `- Sie können jetzt eine Transaktion oder Adresse über einen Link öffnen, sodass diese Seite als Block-Explorer einer Wallet wie Sparrow dienen kann.
- Solange eine unbestätigte Transaktion geöffnet ist, ertönt ein Klang und der Titel des Tabs ändert sich, wenn sie gemined wird. Dafür ist der Transaktionsindex von Bitcoin nötig. Eine Schaltfläche auf der Seite schaltet den Ton stumm.

[Vollständige Versionshinweise](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.1.0)`,
    pl_PL: `- Transakcję lub adres można teraz otworzyć z linku, więc ta strona może służyć jako eksplorator bloków portfela takiego jak Sparrow.
- Gdy otwarta jest niepotwierdzona transakcja, w chwili jej wykopania rozlega się dźwięk i zmienia się tytuł karty. Wymaga to indeksu transakcji Bitcoina. Przycisk na stronie wycisza dźwięk.

[Pełne informacje o wydaniu](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.1.0)`,
    fr_FR: `- Vous pouvez désormais ouvrir une transaction ou une adresse depuis un lien : cette page peut ainsi servir d’explorateur de blocs à un portefeuille comme Sparrow.
- Tant qu’une transaction non confirmée est ouverte, un son retentit et le titre de l’onglet change lorsqu’elle est minée. Cela nécessite l’index des transactions de Bitcoin. Un bouton de la page coupe le son.

[Notes de version complètes](https://github.com/Start9Labs/start9-bitcoin-ui/releases/tag/v1.1.0)`,
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
