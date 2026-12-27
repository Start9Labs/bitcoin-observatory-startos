import { Component, input } from '@angular/core'

import { FeeRatePipe } from '../pipes/format'

@Component({
  selector: 'app-fee-spread',
  template: `
    @for (rate of rates(); track $index) {
      <span>
        <b class="g-mono">{{ rate | feeRate: whole() }}</b>
        <i [style.block-size.rem]="(rate / (rates()[4] || 1)) * 3"></i>
        <small class="g-tertiary">{{ percentiles[$index] }}%</small>
      </span>
    }
    <small class="g-tertiary caption">
      Fee rate in sat/vB that each share of the block pays at most
    </small>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 0.25rem 0.5rem;
      align-items: end;
      margin-block-start: 0.75rem;
    }

    span {
      display: grid;
      justify-items: center;
      gap: 0.25rem;
    }

    b {
      font-size: 0.75rem;
      font-weight: 500;
    }

    i {
      inline-size: 100%;
      min-block-size: 2px;
      border-radius: 0.25rem 0.25rem 0 0;
      background: var(--tui-background-accent-1);
    }

    .caption {
      grid-column: 1 / -1;
      font: var(--tui-typography-body-xs);
    }
  `,
  imports: [FeeRatePipe],
})
export class FeeSpread {
  protected readonly percentiles = [10, 25, 50, 75, 90]

  /** The 10th, 25th, 50th, 75th and 90th percentiles. */
  public readonly rates = input.required<readonly number[]>()
  /** As for the `feeRate` pipe. */
  public readonly whole = input(false)
}
