import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common'
import { Component, computed, inject, input, resource } from '@angular/core'
import { EPOCH_BLOCKS, HALVING_BLOCKS } from '@observatory/scene/api'
import { blockDetail } from '@observatory/scene/feed'
import { TuiLink, TuiLoader } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { Copy } from '../../../components/copy'
import { FeeSpread } from '../../../components/fee-spread'
import {
  BtcPipe,
  DurationPipe,
  FeeRatePipe,
  ShortenPipe,
  SiPipe,
} from '../../../pipes/format'
import { AuthService } from '../../../services/auth.service'
import { FeedService, NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'
import { Payee } from './payee'

@Component({
  selector: 'app-block-card',
  template: `
    <nav class="g-between">
      @if (height()) {
        <button
          iconStart="@tui.chevron-left"
          tuiLink
          type="button"
          (click)="open(height() - 1)"
        >
          {{ height() - 1 | number }}
        </button>
      }
      @if (height() < tip()) {
        <button
          class="next"
          iconEnd="@tui.chevron-right"
          tuiLink
          type="button"
          (click)="open(height() + 1)"
        >
          {{ height() + 1 | number }}
        </button>
      }
    </nav>
    @if (detail.error()) {
      <p class="g-secondary">The Observatory is not answering</p>
    } @else if (detail.isLoading()) {
      <tui-loader />
    } @else if (detail.value(); as block) {
      <dl compact tuiList="s">
        <dt>Hash</dt>
        <dd [appCopy]="block.hash"></dd>
        <dt>Time</dt>
        <dd>{{ block.time * 1000 | date: 'd MMM y, HH:mm:ss' }}</dd>
        <dt>Age</dt>
        <dd>{{ now() - block.time | duration }}</dd>
        <dt>Confirmations</dt>
        <dd>{{ tip() - block.height + 1 | number }}</dd>
        @if (block.interval !== null) {
          <dt>Interval</dt>
          <dd>
            {{ block.interval < 0 ? '−' : ''
            }}{{ abs(block.interval) | duration }}
          </dd>
        }
      </dl>

      @if (block.weight === null) {
        <p class="g-secondary">
          This node has pruned the block and keeps only its header
        </p>
      }

      @if (block.coinbase; as coinbase) {
        <section>
          <h3>Miner</h3>
          @if (coinbase.tag) {
            <p class="g-mono tag">{{ coinbase.tag }}</p>
          }
          <dl compact tuiList="s">
            @for (output of coinbase.outputs; track $index) {
              @if (output.value) {
                <dt>{{ output.value | btc }}</dt>
                @if (output.address; as address) {
                  <dd [appPayee]="address"></dd>
                } @else {
                  <dd>
                    {{ output.type === 'nulldata' ? 'Data' : output.type }}
                  </dd>
                }
              }
            }
            <dt>Coinbase</dt>
            <dd>
              <button
                tuiLink
                type="button"
                (click)="selection.follow({ kind: 'tx', txid: coinbase.txid })"
              >
                {{ coinbase.txid | shorten: 20 }}
              </button>
            </dd>
          </dl>
        </section>
      }

      <section>
        <h3>Contents</h3>
        @if (block.weight !== null) {
          <progress
            aria-label="Fullness"
            tuiProgressBar
            size="xs"
            [max]="maxWeight"
            [value]="block.weight"
          ></progress>
        }
        <dl compact tuiList="s">
          <dt>Transactions</dt>
          <dd>{{ block.txCount | number }}</dd>
          @if (block.weight !== null) {
            <dt>Weight</dt>
            <dd>
              {{ block.weight | number }} WU,
              {{ block.weight / maxWeight | percent: '1.0-1' }}
            </dd>
          }
          @if (block.size !== null) {
            <dt>Size</dt>
            <dd>{{ block.size | number }} B</dd>
          }
          @if (block.strippedSize !== null) {
            <dt>Without witnesses</dt>
            <dd>{{ block.strippedSize | number }} B</dd>
          }
          @if (block.stats; as stats) {
            <dt>Inputs</dt>
            <dd>{{ stats.inputs | number }}</dd>
            <dt>Outputs</dt>
            <dd>{{ stats.outputs | number }}</dd>
            <dt>Total output</dt>
            <dd>{{ stats.totalOut | btc }}</dd>
            <dt>SegWit</dt>
            <dd>
              @if (block.txCount > 1) {
                {{ stats.segwitTxs | number }} tx,
                {{ stats.segwitTxs / (block.txCount - 1) | percent: '1.0-1' }}
              } @else {
                –
              }
            </dd>
            <dt>Median transaction</dt>
            <dd>{{ stats.medianTxSize | number }} B</dd>
            <dt>Average transaction</dt>
            <dd>{{ stats.avgTxSize | number: '1.0-0' }} B</dd>
            <dt>Smallest to largest</dt>
            <dd>
              {{ stats.minTxSize | number }}–{{ stats.maxTxSize | number }} B
            </dd>
            <dt>Unspent outputs</dt>
            <dd>
              {{ sign(stats.utxoIncrease)
              }}{{ abs(stats.utxoIncrease) | number }},
              {{ sign(stats.utxoSizeIncrease)
              }}{{ abs(stats.utxoSizeIncrease) | si: 'B' }}
            </dd>
          }
        </dl>
      </section>

      @if (block.stats; as stats) {
        <section>
          <h3>Fees</h3>
          <dl compact tuiList="s">
            <dt>Total</dt>
            <dd>{{ stats.totalFee | btc }}</dd>
            <dt>Subsidy</dt>
            <dd>{{ stats.subsidy | btc }}</dd>
            @if (block.txCount > 1) {
              <dt>Average</dt>
              <dd>
                {{ stats.avgFee | number }} sat,
                {{ stats.avgFeeRate | feeRate: true }} sat/vB
              </dd>
              <dt>Median</dt>
              <dd>{{ stats.medianFee | number }} sat</dd>
              <dt>Range</dt>
              <dd>
                {{ stats.minFee | number }}–{{ stats.maxFee | number }} sat
              </dd>
              <dt>Rate range</dt>
              <dd>
                {{ stats.minFeeRate | feeRate: true }}–{{
                  stats.maxFeeRate | feeRate: true
                }}
                sat/vB
              </dd>
            }
          </dl>
          @if (block.txCount > 1) {
            <app-fee-spread [rates]="stats.feeRatePercentiles" [whole]="true" />
          }
        </section>
      }

      <section>
        <h3>Place in the chain</h3>
        <dl compact tuiList="s">
          <dt>Difficulty epoch</dt>
          <dd>{{ epoch() | number }}</dd>
          <dt>Position in it</dt>
          <dd>
            {{ (height() % epochBlocks) + 1 | number }} of
            {{ epochBlocks | number }}
          </dd>
          <dt>Halving era</dt>
          <dd>{{ era() + 1 }}, {{ 5e9 / 2 ** era() | btc }} a block</dd>
        </dl>
      </section>

      <section>
        <h3>Header</h3>
        <dl compact tuiList="s">
          <dt>Version</dt>
          <dd>0x{{ block.versionHex }}</dd>
          <dt>Bits</dt>
          <dd>{{ block.bits }}</dd>
          <dt>Difficulty</dt>
          <dd>{{ block.difficulty | si: '' : 5 }}</dd>
          <dt>Nonce</dt>
          <dd>{{ block.nonce | number }}</dd>
          <dt>Median time</dt>
          <dd>{{ block.medianTime * 1000 | date: 'd MMM y, HH:mm:ss' }}</dd>
          <dt>Merkle root</dt>
          <dd [appCopy]="block.merkleRoot"></dd>
          <dt>Chainwork</dt>
          <dd [appCopy]="block.chainwork"></dd>
          @if (block.previousHash; as hash) {
            <dt>Previous block</dt>
            <dd [appCopy]="hash"></dd>
          }
          @if (block.nextHash; as hash) {
            <dt>Next block</dt>
            <dd [appCopy]="hash"></dd>
          }
        </dl>
      </section>
    } @else {
      <p class="g-secondary">This node does not have the block yet</p>
    }
  `,
  styles: `
    .next {
      margin-inline-start: auto;
    }

    .tag {
      font-size: 0.75rem;
      overflow-wrap: anywhere;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    BtcPipe,
    Copy,
    DatePipe,
    DecimalPipe,
    DurationPipe,
    FeeRatePipe,
    FeeSpread,
    Payee,
    PercentPipe,
    ShortenPipe,
    SiPipe,
    TuiLink,
    TuiList,
    TuiLoader,
    TuiProgress,
  ],
})
export class BlockCard {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)
  protected readonly abs = Math.abs
  protected readonly maxWeight = 4_000_000
  protected readonly epochBlocks = EPOCH_BLOCKS

  public readonly height = input.required<number>()

  protected readonly tip = computed(
    () => this.store.chain()?.blocks ?? this.height(),
  )
  protected readonly epoch = computed(() =>
    Math.floor(this.height() / EPOCH_BLOCKS),
  )
  protected readonly era = computed(() =>
    Math.floor(this.height() / HALVING_BLOCKS),
  )

  protected readonly detail = resource({
    params: () => ({ height: this.height() }),
    loader: ({ params, abortSignal }) =>
      this.auth.guard(blockDetail(params.height, '', abortSignal), abortSignal),
  })

  protected open(height: number) {
    this.selection.replace({ kind: 'block', height })
  }

  protected sign(value: number) {
    return value < 0 ? '−' : '+'
  }
}
