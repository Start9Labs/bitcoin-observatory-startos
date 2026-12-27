import { DecimalPipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiProgress } from '@taiga-ui/kit'

import { DurationPipe, FeeRatePipe, SiPipe } from '../../../pipes/format'
import { FeedService, NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-blocks',
  template: `
    @for (block of store.blocks(); track block.hash) {
      <button
        type="button"
        (click)="selection.select({ kind: 'block', height: block.height })"
      >
        <b class="g-mono">{{ block.height | number }}</b>
        <small class="g-secondary">
          {{ now() - block.time | duration: 1 }} ago
        </small>
        <small>{{ block.txCount | number }} tx</small>
        @if (block.weight !== null) {
          <progress
            tuiProgressBar
            size="xs"
            [attr.aria-label]="'Fullness of block ' + block.height"
            [max]="maxWeight"
            [value]="block.weight"
          ></progress>
        }
        <small class="g-between g-secondary">
          @if (block.size !== null && block.weight !== null) {
            {{ block.size | si: 'B' }}
            <span>
              {{ (block.weight / maxWeight) * 100 | number: '1.0-0' }}%
            </span>
          } @else {
            Size unknown
          }
        </small>
        <small class="g-secondary">
          @if (block.txCount === 1) {
            No fees
          } @else if (block.feeRates; as rates) {
            {{ rates[0] | feeRate: true }}–{{ rates[6] | feeRate: true }}
            sat/vB
          } @else {
            Fees unknown
          }
        </small>
      </button>
    }
  `,
  styles: `
    :host {
      display: flex;
      gap: 0.5rem;
      overflow-x: auto;
      scrollbar-width: thin;
      padding-block-end: 0.25rem;
    }

    button {
      display: flex;
      flex-direction: column;
      gap: 0.125rem;
      flex: 0 0 8rem;
      box-sizing: border-box;
      padding: 0.5rem 0.625rem;
      border: 0;
      color: inherit;
      text-align: start;
      cursor: pointer;
      border-radius: var(--tui-radius-m);
      background: var(--tui-background-neutral-1);
      font: var(--tui-typography-body-s);
      white-space: nowrap;
      animation: arrive var(--tui-duration) both;

      &:hover {
        background: var(--tui-background-neutral-1-hover);
      }

      &:first-child {
        box-shadow: inset 0 0 0 1px var(--tui-background-accent-1);
      }
    }

    progress {
      margin-block: 0.25rem 0.125rem;
    }

    @keyframes arrive {
      from {
        opacity: 0;
        transform: translateX(-1rem);
      }
    }
  `,
  imports: [DecimalPipe, DurationPipe, FeeRatePipe, SiPipe, TuiProgress],
})
export class Blocks {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)
  protected readonly maxWeight = 4_000_000
}
