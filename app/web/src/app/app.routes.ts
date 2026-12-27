import { inject } from '@angular/core'
import { Routes } from '@angular/router'

import { AuthService } from './services/auth.service'

export const routes: Routes = [
  {
    path: '',
    canMatch: [() => !!inject(AuthService).session()?.authenticated],
    loadComponent: () => import('./routes/observatory'),
  },
  { path: '', loadComponent: () => import('./routes/login') },
  { path: '**', redirectTo: '' },
]
