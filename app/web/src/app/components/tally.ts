import { DecimalPipe, PercentPipe } from '@angular/common'
import { Component, computed, input } from '@angular/core'

import { SiPipe } from '../pipes/format'

/** A bar for each named amount. */
@Component({
  selector: 'app-tally',
  template: `
    @if (label()) {
      <small class="g-secondary">{{ label() }}</small>
    }
    @for (row of rows(); track row[0]) {
      <span class="g-mono name" [title]="row[0]">{{ row[0] }}</span>
      <i
        [style.inline-size.%]="(row[1] / (whole() || 1)) * 100"
        [style.min-inline-size.px]="row[1] ? 2 : 0"
      ></i>
      <span class="g-mono value">
        @switch (format()) {
          @case ('bytes') {
            {{ row[1] | si: 'B' }}
          }
          @case ('share') {
            {{ row[1] / (whole() || 1) | percent }}
          }
          @default {
            {{ row[1] | number: '1.0-0' }}
          }
        }
      </span>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: fit-content(50%) 1fr auto;
      align-items: center;
      gap: 0.25rem 0.5rem;
      font-size: 0.75rem;
    }

    small {
      grid-column: 1 / -1;
    }

    .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    i {
      block-size: 0.375rem;
      border-radius: 0 0.25rem 0.25rem 0;
      background: var(--tui-text-secondary);
    }

    .value {
      text-align: end;
    }
  `,
  imports: [DecimalPipe, PercentPipe, SiPipe],
})
export class Tally {
  public readonly label = input('')
  public readonly items = input.required<readonly [string, number][]>()
  public readonly format = input<'bytes' | 'share' | 'count'>('count')
  /** What a full bar stands for; the sum of the amounts when 0. */
  public readonly of = input(0)
  /** Rows past this many are added up into one. */
  public readonly max = input(6)

  protected readonly whole = computed(
    () => this.of() || this.items().reduce((sum, [, n]) => sum + n, 0),
  )

  protected readonly rows = computed(
    (items = this.items(), max = this.max()): readonly [string, number][] =>
      items.length > max + 1
        ? [
            ...items.slice(0, max),
            [
              `${items.length - max} others`,
              items.slice(max).reduce((sum, [, n]) => sum + n, 0),
            ],
          ]
        : items,
  )
}
