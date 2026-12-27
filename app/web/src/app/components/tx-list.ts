import { DecimalPipe } from '@angular/common'
import { Component, computed, inject, input, linkedSignal } from '@angular/core'
import type { MempoolTx } from '@observatory/scene/api'
import { TuiLink } from '@taiga-ui/core'
import { TuiPagination } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { DurationPipe, FeeRatePipe, ShortenPipe } from '../pipes/format'
import { NOW } from '../services/feed.service'
import { SelectionService } from '../services/selection.service'

const PAGE = 20

@Component({
  selector: 'app-tx-list',
  template: `
    <dl compact tuiList="s">
      @for (tx of shown(); track tx.txid) {
        <dt>
          <button
            class="g-mono"
            tuiLink
            type="button"
            [title]="tx.txid"
            (click)="selection.follow({ kind: 'tx', txid: tx.txid })"
          >
            {{ tx.txid | shorten: 12 }}
          </button>
        </dt>
        <dd>
          @if (tx.enteredAt !== null) {
            <span class="g-tertiary">
              {{ now() - tx.enteredAt | duration: 1 }} ago,
            </span>
          }
          <span class="g-secondary">{{ tx.vsize | number }} vB,</span>
          {{ tx.feeRate | feeRate }} sat/vB
        </dd>
      }
    </dl>
    @if (pages() > 1) {
      <tui-pagination size="m" [length]="pages()" [(index)]="page" />
    }
  `,
  styles: `
    dt button {
      font-size: 0.75rem;
    }

    tui-pagination {
      justify-content: center;
      margin-block-start: 0.5rem;
    }
  `,
  imports: [
    DecimalPipe,
    DurationPipe,
    FeeRatePipe,
    ShortenPipe,
    TuiLink,
    TuiList,
    TuiPagination,
  ],
})
export class TxList {
  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)

  public readonly items = input.required<readonly MempoolTx[]>()

  protected readonly pages = computed(() =>
    Math.ceil(this.items().length / PAGE),
  )

  /** A refresh keeps the page, unless the list has grown too short for it. */
  protected readonly page = linkedSignal<number, number>({
    source: this.pages,
    computation: (pages, previous) =>
      Math.max(0, Math.min(previous?.value ?? 0, pages - 1)),
  })

  protected readonly shown = computed(() =>
    this.items().slice(this.page() * PAGE, (this.page() + 1) * PAGE),
  )
}
