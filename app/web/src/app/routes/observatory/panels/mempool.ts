import { DecimalPipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiButton, TuiTitle } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { Sparkline } from '../../../components/sparkline'
import { FeeRatePipe, SiPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-mempool',
  template: `
    @if (store.mempool(); as mempool) {
      <div class="fees">
        @for (fee of fees; track fee.key) {
          <span tuiTitle class="g-figure">
            {{
              mempool.estimates[fee.key] === null
                ? '–'
                : (mempool.estimates[fee.key]! | feeRate)
            }}
            <span tuiSubtitle>{{ fee.label }}</span>
          </span>
        }
      </div>
      <small class="g-tertiary">Fee estimates, sat/vB</small>
      <dl compact tuiList="s">
        <dt>Transactions</dt>
        <dd>{{ mempool.txCount | number }}</dd>
        <dt>Virtual size</dt>
        <dd>{{ mempool.vbytes | si: 'vB' }}</dd>
        <dt>Minimum fee</dt>
        <dd>{{ mempool.minFeeRate | feeRate }} sat/vB</dd>
        <dt>Memory</dt>
        <dd>
          {{ mempool.memoryUsage | si: 'B' }} /
          {{ mempool.maxMemory | si: 'B' }}
        </dd>
      </dl>
      <progress
        aria-label="Mempool memory used"
        tuiProgressBar
        size="xs"
        [max]="mempool.maxMemory"
        [value]="mempool.memoryUsage"
      ></progress>
      @if (!mempool.loaded) {
        <small class="g-secondary">Still loading from disk</small>
      }
      @if (store.history(); as history) {
        @if (history.t.length > 1) {
          <app-sparkline
            aria-label="Mempool size over the last 24 hours"
            [series]="[
              {
                values: history.mempoolVbytes,
                color: 'var(--tui-background-accent-1)',
              },
            ]"
            [xs]="history.t"
          >
            <ng-template let-at>
              {{ history.mempoolVbytes[at] | si: 'vB' }}
            </ng-template>
          </app-sparkline>
        }
      }
      <button
        appearance="secondary-grayscale"
        iconEnd="@tui.chevron-right"
        tuiButton
        type="button"
        (click)="selection.select({ kind: 'mempool' })"
      >
        Look inside the mempool
      </button>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.625rem;
    }

    .fees {
      display: grid;
      grid-template-columns: repeat(3, 1fr);

      + small {
        margin-block-start: -0.375rem;
      }
    }
  `,
  imports: [
    DecimalPipe,
    FeeRatePipe,
    SiPipe,
    Sparkline,
    TuiButton,
    TuiList,
    TuiProgress,
    TuiTitle,
  ],
})
export class Mempool {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly fees = [
    { key: 'fast', label: 'Next block' },
    { key: 'medium', label: '~1 hour' },
    { key: 'slow', label: '~1 day' },
  ] as const
}
