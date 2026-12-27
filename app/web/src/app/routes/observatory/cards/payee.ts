import { Component, inject, input } from '@angular/core'
import { TuiLink } from '@taiga-ui/core'
import { TuiCopy } from '@taiga-ui/kit'

import { ShortenPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

/** A Bitcoin address, linked to its card while address lookup is on. */
@Component({
  selector: '[appPayee]',
  template: `
    @if (store.indexer()) {
      <button
        tuiLink
        type="button"
        (click)="
          selection.follow({
            kind: 'bitcoinAddress',
            address: address(),
          })
        "
      >
        {{ address() | shorten: 20 }}
      </button>
    } @else {
      {{ address() | shorten: 20 }}
    }
    <button size="xs" tuiIconButton type="button" [tuiButtonCopy]="address()">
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

    [tuiIconButton] {
      margin-block: -0.25rem;
    }
  `,
  host: { '[title]': 'address()' },
  imports: [ShortenPipe, TuiCopy, TuiLink],
})
export class Payee {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)

  public readonly address = input.required<string>({ alias: 'appPayee' })
}
