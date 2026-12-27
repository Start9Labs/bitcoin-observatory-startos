import { DecimalPipe, PercentPipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'
import { timer } from 'rxjs'

import { FeeSpread } from '../../../components/fee-spread'
import { Tally } from '../../../components/tally'
import { TxList } from '../../../components/tx-list'
import {
  BtcPipe,
  DurationPipe,
  FeeRatePipe,
  SiPipe,
} from '../../../pipes/format'
import { NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

const REFRESH_MS = 30_000

@Component({
  selector: 'app-mempool-card',
  template: `
    @if (selection.mempool.error(); as error) {
      <p class="g-secondary">
        {{
          error.cause === 503
            ? error.message
            : 'The Observatory is not answering'
        }}
      </p>
    } @else if (selection.mempool.value(); as mempool) {
      @if (!mempool.loaded) {
        <p class="g-warning">
          The node is still loading its mempool from disk, so these figures are
          partial
        </p>
      }
      <section>
        <dl compact tuiList="s">
          <dt>Transactions</dt>
          <dd>{{ mempool.txCount | number }}</dd>
          <dt>Virtual size</dt>
          <dd>{{ mempool.vbytes | si: 'vB' }}</dd>
          <dt>Total fees</dt>
          <dd>{{ mempool.totalFee | btc }}</dd>
          <dt>Not yet broadcast</dt>
          <dd>{{ mempool.unbroadcast | number }}</dd>
          @if (mempool.fullRbf !== null) {
            <dt>Full replace-by-fee</dt>
            <dd>{{ mempool.fullRbf ? 'On' : 'Off' }}</dd>
          }
          <dt>Memory</dt>
          <dd>
            {{ mempool.memoryUsage | si: 'B' }} of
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
        <small class="g-tertiary">
          Updated {{ now() - mempool.atMs / 1000 | duration }} ago
        </small>
      </section>
      <section>
        <h3>Fee rates</h3>
        <div class="estimates">
          @for (estimate of mempool.estimates; track estimate.blocks) {
            <span tuiTitle="s" class="g-figure">
              {{
                estimate.feeRate === null ? '–' : (estimate.feeRate | feeRate)
              }}
              <span tuiSubtitle>{{ targets[estimate.blocks] }}</span>
            </span>
          }
        </div>
        <small class="g-tertiary">
          Estimated sat/vB to confirm within that time
        </small>
        <dl compact tuiList="s">
          <dt>Minimum to enter</dt>
          <dd>{{ mempool.minFeeRate | feeRate }} sat/vB</dd>
          <dt>Minimum to relay</dt>
          <dd>{{ mempool.relayFeeRate | feeRate }} sat/vB</dd>
          <dt>Step to replace</dt>
          <dd>{{ mempool.incrementalFeeRate | feeRate }} sat/vB</dd>
        </dl>
      </section>
      <section>
        <h3>Transactions by fee rate</h3>
        @if (mempool.sample.size) {
          <app-tally [items]="bands()" [max]="99" />
          <small class="g-tertiary">
            sat/vB, estimated from a sample of
            {{ mempool.sample.size | number }}
          </small>
        } @else {
          <p class="g-secondary">The mempool is empty</p>
        }
      </section>
      <section>
        <h3>Next block</h3>
        @if (mempool.nextBlock; as block) {
          <p class="g-secondary">
            What this node would mine now, besides the coinbase
          </p>
          <dl compact tuiList="s">
            <dt>Transactions</dt>
            <dd>{{ block.txCount | number }}</dd>
            <dt>Total fees</dt>
            <dd>{{ block.totalFee | btc }}</dd>
            <dt>Rate range</dt>
            <dd>
              {{ block.feeRates[0] | feeRate }}–{{
                block.feeRates[6] | feeRate
              }}
              sat/vB
            </dd>
            <dt>Weight</dt>
            <dd>
              {{ block.weight | number }} WU,
              {{ block.weight / maxWeight | percent: '1.0-1' }}
            </dd>
          </dl>
          <progress
            aria-label="Fullness of the next block"
            tuiProgressBar
            size="xs"
            [max]="maxWeight"
            [value]="block.weight"
          ></progress>
          @if (block.txCount) {
            <app-fee-spread [rates]="block.feeRates.slice(1, 6)" />
            <h3 class="list">
              @if (block.transactions.length < block.txCount) {
                Top {{ block.transactions.length | number }} by fee rate
              } @else {
                Its transactions, by fee rate
              }
            </h3>
            <app-tx-list [items]="block.transactions" />
          }
        } @else {
          <p class="g-secondary">
            This node cannot build a block right now, so there is no next block
            to show
          </p>
        }
      </section>
      @if (mempool.sample.transactions.length) {
        <section>
          <h3>Recent arrivals</h3>
          <p class="g-secondary">
            {{ mempool.sample.transactions.length | number }} from the sample,
            newest first, not every transaction
          </p>
          <app-tx-list [items]="mempool.sample.transactions" />
        </section>
      }
    } @else {
      <tui-loader />
    }
  `,
  styles: `
    .estimates {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 0.5rem;
    }

    progress {
      margin-block-start: 0.375rem;
    }

    small {
      display: block;
      margin-block-start: 0.375rem;
    }

    .list {
      margin-block-start: 1rem;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    BtcPipe,
    DecimalPipe,
    DurationPipe,
    FeeRatePipe,
    FeeSpread,
    PercentPipe,
    SiPipe,
    Tally,
    TuiList,
    TuiLoader,
    TuiProgress,
    TuiTitle,
    TxList,
  ],
})
export class MempoolCard {
  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)
  protected readonly maxWeight = 4_000_000
  protected readonly targets: Record<number, string> = {
    1: '1 block',
    2: '2 blocks',
    3: '3 blocks',
    6: '~1 hour',
    12: '~2 hours',
    24: '~4 hours',
    144: '~1 day',
    1008: '~1 week',
  }

  private readonly held = computed(() =>
    this.selection.mempool.hasValue() ? this.selection.mempool.value() : null,
  )

  /** Up to the highest band that holds anything. */
  protected readonly bands = computed((mempool = this.held()) =>
    mempool
      ? mempool.sample.bands
          .map(({ upTo, txCount }, i, bands): [string, number] => [
            !i
              ? `under ${upTo}`
              : upTo === null
                ? `${bands[i - 1].upTo}+`
                : `${bands[i - 1].upTo}–${upTo}`,
            (txCount * mempool.txCount) / (mempool.sample.size || 1),
          ])
          .slice(
            0,
            mempool.sample.bands
              .map(({ txCount }) => txCount > 0)
              .lastIndexOf(true) + 1,
          )
      : [],
  )

  /** The first refresh is due when what a previous opening left has aged enough. */
  protected readonly refresh = timer(
    Math.min(
      REFRESH_MS,
      Math.max(0, REFRESH_MS - Date.now() + (this.held()?.atMs ?? Infinity)),
    ),
    REFRESH_MS,
  )
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.selection.mempool.reload())
}
