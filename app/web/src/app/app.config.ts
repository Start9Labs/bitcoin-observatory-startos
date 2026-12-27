import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core'
import { provideRouter, withComponentInputBinding } from '@angular/router'
import {
  provideTaiga,
  TUI_MEDIA,
  tuiButtonOptionsProvider,
  tuiHintOptionsProvider,
} from '@taiga-ui/core'
import { tuiCardOptionsProvider } from '@taiga-ui/layout'

import { routes } from './app.routes'
import { AuthService } from './services/auth.service'

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideBrowserGlobalErrorListeners(),
    provideAppInitializer(() => inject(AuthService).load()),
    provideRouter(routes, withComponentInputBinding()),
    provideTaiga({ mode: 'dark', scrollbars: 'native' }),
    tuiButtonOptionsProvider({ size: 's', appearance: 'flat-grayscale' }),
    tuiHintOptionsProvider({ appearance: 'glass' }),
    tuiCardOptionsProvider({ space: '', appearance: 'glass' }),
    // Two side rails and a usable scene need 960px.
    {
      provide: TUI_MEDIA,
      useValue: { mobile: 960, desktopSmall: 1280, desktopLarge: Infinity },
    },
  ],
}
