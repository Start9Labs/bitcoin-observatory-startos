import { Component, ElementRef, inject, signal, viewChild } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { login } from '@observatory/scene/feed'
import { TuiAutoFocus } from '@taiga-ui/cdk'
import { TuiButton, TuiError, TuiIcon, TuiInput } from '@taiga-ui/core'
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit'

import { AuthService } from '../../services/auth.service'

@Component({
  template: `
    <img alt="" class="nebula" src="logo.svg" />
    <hgroup>
      <img alt="" src="logo.svg" />
      <h1>Bitcoin Observatory</h1>
    </hgroup>
    @if (!auth.session()) {
      <p>The Observatory is not answering</p>
      <button
        appearance="secondary-grayscale"
        size="m"
        tuiButton
        type="button"
        [loading]="busy()"
        (click)="retry()"
      >
        Try again
      </button>
    } @else if (auth.session()?.passwordSet) {
      <form (submit.prevent)="submit()">
        <tui-textfield tuiTextfieldSize="m" [tuiTextfieldCleaner]="false">
          <input
            #field
            aria-label="Password"
            autocomplete="current-password"
            name="password"
            placeholder="Password"
            tuiInput
            type="password"
            [invalid]="!!error()"
            [tuiAutoFocus]="!mobile"
            [(ngModel)]="password"
            (ngModelChange)="error.set('')"
          />
          <tui-icon tuiPassword />
        </tui-textfield>
        <button appearance="primary" size="m" tuiButton [loading]="busy()">
          Log in
        </button>
        <tui-error [error]="error() || null" />
      </form>
    } @else {
      <p>
        No password has been set yet. In StartOS, open this service's page and
        run the
        <b>Set Password</b>
        action.
      </p>
      <button
        appearance="secondary-grayscale"
        size="m"
        tuiButton
        type="button"
        [loading]="busy()"
        (click)="retry()"
      >
        Check again
      </button>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2rem;
      box-sizing: border-box;
      block-size: 100%;
      padding: 1rem;
      overflow: hidden;
    }

    hgroup {
      position: relative;
      display: grid;
      justify-items: center;
      gap: 1.25rem;
    }

    .nebula {
      position: absolute;
      inset: 0;
      inline-size: 32vmax;
      block-size: 32vmax;
      margin: auto;
      opacity: 0.32;
      filter: blur(0.12vmax);
      mask-image: radial-gradient(closest-side, transparent 10%, black 75%);
      scale: 3.6;
      pointer-events: none;
    }

    @media (prefers-reduced-motion: no-preference) {
      .nebula {
        animation: turn 600s linear infinite;
      }
    }

    @keyframes turn {
      to {
        rotate: 1turn;
      }
    }

    hgroup img {
      block-size: 6rem;
    }

    h1 {
      margin: 0;
      font: var(--tui-typography-heading-h5);
      font-weight: 600;
    }

    form,
    p,
    button {
      position: relative;
    }

    form {
      display: grid;
      gap: 0.75rem;
      inline-size: min(100%, 18rem);
    }

    tui-error {
      min-block-size: 1.5rem;
    }

    p {
      max-inline-size: 22rem;
      margin: 0;
      color: var(--tui-text-secondary);
      text-align: center;
      text-wrap: balance;
    }
  `,
  imports: [
    FormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiIcon,
    TuiInput,
    TuiPassword,
  ],
})
export default class Login {
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field')

  protected readonly auth = inject(AuthService)
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly password = signal('')
  protected readonly error = signal('')
  protected readonly busy = signal(false)

  protected async submit() {
    if (this.busy()) return
    this.busy.set(true)
    const result = await login(this.password()).catch(
      () => 'unreachable' as const,
    )
    if (result === 'ok') await this.auth.enter()
    else {
      this.error.set(
        {
          wrong: 'Wrong password',
          throttled: 'Too many attempts. Wait a while, then try again',
          unreachable: 'The Observatory is not answering',
        }[result],
      )
      this.field()?.nativeElement.select()
    }
    this.busy.set(false)
  }

  protected async retry() {
    this.busy.set(true)
    await this.auth.enter()
    this.busy.set(false)
  }
}
