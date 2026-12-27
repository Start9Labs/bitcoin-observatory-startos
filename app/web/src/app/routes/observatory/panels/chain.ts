import { DecimalPipe, PercentPipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { EPOCH_BLOCKS, HALVING_BLOCKS } from '@observatory/scene/api'
import { TuiIcon, TuiTitle } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { DurationPipe, SiPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-chain',
  template: `
    @if (store.chain(); as chain) {
      <label tuiTitle="s">
        <span class="g-between">
          Retarget
          @if (chain.retarget.estimatedChangePct !== null) {
            <b class="g-mono">
              {{ chain.retarget.estimatedChangePct > 0 ? '+' : ''
              }}{{ chain.retarget.estimatedChangePct | number: '1.2-2' }}%
            </b>
          }
        </span>
        <progress
          tuiProgressBar
          size="xs"
          [max]="epochBlocks"
          [value]="chain.retarget.blocksIntoEpoch"
        ></progress>
        <span tuiSubtitle class="g-between g-secondary">
          Epoch {{ chain.retarget.epoch | number }}
          <span>{{ chain.retarget.blocksRemaining | number }} blocks left</span>
        </span>
      </label>
      <button
        type="button"
        (click)="selection.select({ kind: 'era', era: chain.halving.era })"
      >
        <span tuiTitle="s">
          <span class="g-between">
            <span>
              Halving
              <tui-icon icon="@tui.chevron-right" />
            </span>
            <b class="g-mono">
              {{ chain.halving.subsidy / 1e8 | number: '1.0-8' }} BTC
            </b>
          </span>
          <progress
            tuiProgressBar
            size="xs"
            [max]="halvingBlocks"
            [value]="halvingBlocks - chain.halving.blocksRemaining"
          ></progress>
          <span tuiSubtitle class="g-between g-secondary">
            ~{{ chain.halving.blocksRemaining * 600 | duration }}
            <span>
              {{ chain.halving.blocksRemaining | number }} blocks left
            </span>
          </span>
        </span>
      </button>
      <dl compact tuiList="s">
        <dt>Difficulty</dt>
        <dd>{{ chain.difficulty | si: '' : 5 }}</dd>
        <dt>Network hashrate</dt>
        <dd>
          {{
            chain.networkHashps === null
              ? '–'
              : (chain.networkHashps | si: 'H/s')
          }}
        </dd>
        @if (chain.staleTips.length) {
          <dt>Stale blocks seen</dt>
          <dd>
            {{ chain.staleTips.length
            }}{{ chain.staleTips.length < 64 ? '' : ' or more' }}
          </dd>
        }
        <dt>Size on disk</dt>
        <dd>{{ chain.sizeOnDisk | si: 'B' }}</dd>
        <dt>Pruning</dt>
        <dd>
          @if (chain.pruned) {
            @if (chain.pruneTargetSize) {
              {{ chain.pruneTargetSize | si: 'B' }},
            }
            from {{ chain.pruneHeight | number }}
          } @else {
            Off, full archive
          }
        </dd>
      </dl>
      @for (fork of chain.deployments; track fork.name) {
        @if (fork.bip9?.signalling; as signalling) {
          <label tuiTitle="s">
            <span class="g-between">
              Soft fork: {{ fork.name }}
              <b class="g-mono">
                {{
                  signalling.elapsed
                    ? (signalling.count / signalling.elapsed | percent)
                    : '–'
                }}
              </b>
            </span>
            <span class="signalling">
              <progress
                tuiProgressBar
                size="xs"
                [max]="signalling.period"
                [value]="signalling.count"
              ></progress>
              <i
                [style.inset-inline-start.%]="
                  (signalling.threshold / signalling.period) * 100
                "
              ></i>
            </span>
            <span tuiSubtitle class="g-secondary">
              {{ signalling.count | number }} of
              {{ signalling.elapsed | number }} blocks signal for it this
              period; it needs {{ signalling.threshold | number }} of
              {{ signalling.period | number }}.
              @if (fork.bip9?.status === 'locked_in') {
                Locked in: it activates when this period ends.
              } @else if (signalling.possible) {
                It can still lock in this period.
              } @else {
                It can no longer lock in this period.
              }
            </span>
          </label>
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }

    button {
      box-sizing: border-box;
      inline-size: calc(100% + 0.75rem);
      margin: -0.375rem;
      padding: 0.375rem;
      border: 0;
      border-radius: var(--tui-radius-m);
      background: none;
      color: inherit;
      text-align: start;
      cursor: pointer;

      &:hover {
        background: var(--tui-background-neutral-1);
      }
    }

    tui-icon {
      font-size: 0.875rem;
      color: var(--tui-text-secondary);
    }

    .signalling {
      position: relative;
      display: block;
    }

    i {
      position: absolute;
      inset-block: -0.125rem;
      inline-size: 2px;
      background: var(--tui-text-primary);
    }
  `,
  imports: [
    DecimalPipe,
    DurationPipe,
    PercentPipe,
    SiPipe,
    TuiIcon,
    TuiList,
    TuiProgress,
    TuiTitle,
  ],
})
export class Chain {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly epochBlocks = EPOCH_BLOCKS
  protected readonly halvingBlocks = HALVING_BLOCKS
}
