import { IMPOSSIBLE, VersionInfo } from '@start9labs/start-sdk'

export const current = VersionInfo.of({
  version: '1.0.1:0',
  releaseNotes: {
    en_US:
      'While the history of the chain is first being read from your node, the page now shows its progress. A new install now suggests turning on address lookup.',
    es_ES:
      'Mientras se lee por primera vez el historial de la cadena desde tu nodo, la página muestra ahora el progreso. Una instalación nueva sugiere ahora activar la consulta de direcciones.',
    de_DE:
      'Während der Verlauf der Chain zum ersten Mal von Ihrem Node gelesen wird, zeigt die Seite jetzt den Fortschritt an. Eine Neuinstallation schlägt jetzt vor, die Adresssuche einzuschalten.',
    pl_PL:
      'Podczas pierwszego odczytu historii łańcucha z Twojego węzła strona pokazuje teraz postęp. Nowa instalacja sugeruje teraz włączenie wyszukiwania adresów.',
    fr_FR:
      'Pendant la première lecture de l’historique de la chaîne depuis votre nœud, la page affiche désormais la progression. Une nouvelle installation propose désormais d’activer la recherche d’adresses.',
  },
  migrations: {
    up: async ({ effects }) => {},
    down: IMPOSSIBLE,
  },
})
