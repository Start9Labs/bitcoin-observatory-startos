import { Component, input } from '@angular/core'
import { TuiCopy } from '@taiga-ui/kit'

import { ShortenPipe } from '../pipes/format'

@Component({
  selector: '[appCopy]',
  template: `
    <span class="g-mono">{{ value() | shorten: max() }}</span>
    <button size="xs" tuiIconButton type="button" [tuiButtonCopy]="value()">
      Copy
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.125rem;
      white-space: nowrap;
    }

    button {
      margin-block: -0.25rem;
    }
  `,
  host: { '[title]': 'value()' },
  imports: [ShortenPipe, TuiCopy],
})
export class Copy {
  public readonly value = input.required<string>({ alias: 'appCopy' })
  public readonly max = input(20)
}
