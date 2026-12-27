import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common'
import {
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  untracked,
} from '@angular/core'
import { EPOCH_BLOCKS, HALVING_BLOCKS } from '@observatory/scene/api'
import { eraDetail } from '@observatory/scene/feed'
import { TuiLink, TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { Sparkline } from '../../../components/sparkline'
import { BtcPipe, DurationPipe, SiPipe } from '../../../pipes/format'
import { AuthService } from '../../../services/auth.service'
import { FeedService, NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'
import { eraColor } from '../../../utils/era'

@Component({
  selector: 'app-era-card',
  template: `
    @if (halving(); as halving) {
      <label tuiTitle="s">
        <span class="g-between">
          Next halving
          <b class="g-mono">
            ~{{
              (now() + halving.blocksRemaining * 600) * 1000 | date: 'MMM y'
            }}
          </b>
        </span>
        <progress
          tuiProgressBar
          size="xs"
          [max]="halvingBlocks"
          [value]="halvingBlocks - halving.blocksRemaining"
        ></progress>
        <span tuiSubtitle class="g-secondary">
          {{ halving.blocksRemaining | number }} blocks left
        </span>
      </label>
    }
    @if (detail.error(); as error) {
      <p class="g-secondary">
        {{
          error.cause === 503
            ? error.message
            : 'The Observatory is not answering'
        }}
      </p>
    } @else if (detail.value(); as detail) {
      @let blocks = detail.lastHeight - detail.firstHeight + 1;
      <dl compact tuiList="s">
        <dt>From block</dt>
        <dd>
          {{ detail.firstTime * 1000 | date: 'd MMM y' }},
          <button tuiLink type="button" (click)="open(detail.firstHeight)">
            {{ detail.firstHeight | number }}
          </button>
        </dd>
        <dt>To block</dt>
        <dd>
          {{ detail.lastTime * 1000 | date: 'd MMM y' }},
          <button tuiLink type="button" (click)="open(detail.lastHeight)">
            {{ detail.lastHeight | number }}
          </button>
        </dd>
        <dt>Blocks</dt>
        <dd>{{ blocks | number }}</dd>
        <dt>Coins issued</dt>
        <dd>{{ detail.issued | btc }}</dd>
        <dt>Transactions</dt>
        <dd>{{ detail.txCount | number }}</dd>
        <dt>Per block, on average</dt>
        <dd>{{ detail.txCount / blocks | number: '1.0-0' }}</dd>
        <dt>Empty blocks</dt>
        <dd>
          {{ detail.emptyBlocks | number }},
          {{ detail.emptyBlocks / blocks | percent: '1.0-2' }}
        </dd>
        <dt>Mean interval</dt>
        <dd>{{ detail.meanInterval | duration }}</dd>
        <dt>Median interval</dt>
        <dd>{{ detail.medianInterval | duration }}</dd>
        <dt>Dated out of order</dt>
        <dd>{{ detail.outOfOrder | number }}</dd>
      </dl>

      <p class="g-tertiary">
        In the picture, colour is the halving era and each turn is one
        difficulty period of {{ epochBlocks | number }} blocks. The cone widens
        with difficulty, and a block sits further out the longer it took to
        find. A blue spur is a stale block.
      </p>

      @if (detail.epochs.length > 1) {
        <section>
          <h3>Difficulty, log scale</h3>
          <app-sparkline
            aria-label="Difficulty across the era, on a log scale"
            by="block"
            [log]="true"
            [series]="[{ values: difficulty(), color: color() }]"
            [xs]="starts()"
          >
            <ng-template let-at>
              {{ difficulty()[at] | si: '' : 4 }}
            </ng-template>
          </app-sparkline>
          <dl compact tuiList="s">
            @if (rise(); as rise) {
              <dt>Largest rise</dt>
              <dd>
                +{{ rise.changePct | number: '1.0-1' }}% at
                <button tuiLink type="button" (click)="open(rise.firstHeight)">
                  {{ rise.firstHeight | number }}
                </button>
              </dd>
            }
            @if (fall(); as fall) {
              <dt>Largest fall</dt>
              <dd>
                {{ fall.changePct | number: '1.0-1' }}% at
                <button tuiLink type="button" (click)="open(fall.firstHeight)">
                  {{ fall.firstHeight | number }}
                </button>
              </dd>
            }
          </dl>
        </section>
        <section>
          <h3>Transactions per block</h3>
          <app-sparkline
            aria-label="Transactions per block across the era"
            by="block"
            [series]="[{ values: perBlock(), color: color() }]"
            [xs]="starts()"
          >
            <ng-template let-at>
              {{ perBlock()[at] | number: '1.0-0' }}
            </ng-template>
          </app-sparkline>
        </section>
      }

      <section>
        <h3>Longest waits</h3>
        <dl compact tuiList="s">
          @for (block of detail.slowest; track block.height) {
            <dt>
              <button tuiLink type="button" (click)="open(block.height)">
                {{ block.height | number }}
              </button>
            </dt>
            <dd>{{ block.interval | duration }}</dd>
          }
        </dl>
      </section>
      <section>
        <h3>Fullest blocks</h3>
        <dl compact tuiList="s">
          @for (block of detail.busiest; track block.height) {
            <dt>
              <button tuiLink type="button" (click)="open(block.height)">
                {{ block.height | number }}
              </button>
            </dt>
            <dd>{{ block.txCount | number }} tx</dd>
          }
        </dl>
      </section>
    } @else if (detail.isLoading()) {
      <tui-loader />
    } @else {
      <p class="g-secondary">This era has not begun</p>
    }
    @if (stale().length) {
      <section>
        <h3>Stale blocks this node has seen</h3>
        <dl compact tuiList="s">
          @for (tip of stale(); track tip.hash) {
            <dt>
              <button
                tuiLink
                type="button"
                (click)="selection.follow({ kind: 'stale', hash: tip.hash })"
              >
                {{ tip.height | number }}
              </button>
            </dt>
            <dd>
              {{ tip.branchLen | number }}
              {{ tip.branchLen === 1 ? 'block' : 'blocks' }}
            </dd>
          }
        </dl>
      </section>
    }
  `,
  styles: `
    dt button {
      font: 0.75rem var(--tui-typography-family-mono);
    }

    app-sparkline + dl {
      margin-block-start: 0.5rem;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    BtcPipe,
    DatePipe,
    DecimalPipe,
    DurationPipe,
    PercentPipe,
    SiPipe,
    Sparkline,
    TuiLink,
    TuiList,
    TuiLoader,
    TuiProgress,
    TuiTitle,
  ],
})
export class EraCard {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)
  protected readonly epochBlocks = EPOCH_BLOCKS
  protected readonly halvingBlocks = HALVING_BLOCKS

  public readonly era = input.required<number>()

  protected readonly color = computed(() => eraColor(this.era()))

  /** Null for an era that is over. */
  protected readonly halving = computed((chain = this.store.chain()) =>
    chain?.halving.era === this.era() ? chain.halving : null,
  )

  protected readonly stale = computed(() =>
    (this.store.chain()?.staleTips ?? []).filter(
      ({ height }) => Math.floor(height / HALVING_BLOCKS) === this.era(),
    ),
  )

  protected readonly detail = resource({
    params: () => ({ era: this.era() }),
    loader: ({ params, abortSignal }) =>
      this.auth.guard(eraDetail(params.era, '', abortSignal), abortSignal),
  })

  private readonly held = computed(() =>
    this.detail.hasValue() ? this.detail.value() : null,
  )

  private readonly epochs = computed(() => this.held()?.epochs ?? [])

  protected readonly starts = computed(() =>
    this.epochs().map(({ firstHeight }) => firstHeight),
  )
  protected readonly difficulty = computed(() =>
    this.epochs().map(({ difficulty }) => difficulty),
  )
  protected readonly perBlock = computed(() =>
    this.epochs().map(({ txCount, blocks }) => txCount / blocks),
  )

  private readonly retargets = computed(() =>
    this.epochs()
      .filter(({ changePct }) => changePct)
      .sort((a, b) => a.changePct! - b.changePct!),
  )
  protected readonly rise = computed((top = this.retargets().at(-1)) =>
    top && top.changePct! > 0 ? top : null,
  )
  protected readonly fall = computed((bottom = this.retargets()[0]) =>
    bottom && bottom.changePct! < 0 ? bottom : null,
  )

  private readonly cached = computed(
    () => this.store.state()?.chainCache.height,
  )

  /** The chain cache grows with each block, and as it first loads; a finished era no longer changes. */
  protected readonly refresh = effect(() => {
    this.cached()
    untracked(() => {
      if (!this.held()?.complete) this.detail.reload()
    })
  })

  protected open(height: number) {
    this.selection.follow({ kind: 'block', height })
  }
}
