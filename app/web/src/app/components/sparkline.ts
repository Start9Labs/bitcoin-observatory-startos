import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common'
import {
  Component,
  computed,
  contentChild,
  input,
  signal,
  TemplateRef,
} from '@angular/core'

@Component({
  selector: 'app-sparkline',
  template: `
    <small class="g-between g-secondary">
      {{
        by() === 'time'
          ? (xs()[at()] * 1000 | date: 'HH:mm')
          : 'From block ' + (xs()[at()] | number)
      }}
      <span class="g-mono">
        <ng-container
          [ngTemplateOutlet]="caption()"
          [ngTemplateOutletContext]="{ $implicit: at() }"
        />
      </span>
    </small>
    <svg
      (pointermove)="hover($event)"
      (pointerleave)="hovered.set(null)"
      preserveAspectRatio="none"
      viewBox="0 0 100 100"
    >
      @for (line of lines(); track $index) {
        @if (lines().length === 1 && !log()) {
          <path
            class="area"
            [attr.d]="line.d + area()"
            [style.fill]="line.color"
          />
        }
        <path
          vector-effect="non-scaling-stroke"
          [attr.d]="line.d"
          [style.stroke]="line.color"
        />
      }
      @if (hovered() !== null) {
        <line
          y1="0"
          y2="100"
          vector-effect="non-scaling-stroke"
          [attr.x1]="x(at())"
          [attr.x2]="x(at())"
        />
      }
    </svg>
    <small class="g-between g-tertiary">
      @if (by() === 'time') {
        {{ xs()[0] * 1000 | date: 'HH:mm' }}
        <span>now</span>
      } @else {
        {{ xs()[0] | number }}
        <span>{{ xs()[xs().length - 1] | number }}</span>
      }
    </small>
  `,
  styles: `
    :host {
      display: block;
    }

    svg {
      display: block;
      inline-size: 100%;
      block-size: 3.5rem;
      margin-block: 0.25rem;
      border-block-end: 1px solid var(--tui-border-hover);
      touch-action: pan-y;
    }

    path {
      fill: none;
      stroke-width: 1.5;
      stroke-linejoin: round;

      &.area {
        opacity: 0.16;
      }
    }

    line {
      stroke: var(--tui-text-secondary);
    }
  `,
  host: { role: 'img' },
  imports: [DatePipe, DecimalPipe, NgTemplateOutlet],
})
export class Sparkline {
  protected readonly hovered = signal<number | null>(null)

  protected readonly caption =
    contentChild.required<TemplateRef<{ $implicit: number }>>(TemplateRef)

  /** Where each sample stands along the chart: unix seconds, or block heights. */
  public readonly xs = input.required<readonly number[]>()
  public readonly by = input<'time' | 'block'>('time')
  /** Fits a log scale to the values, which then have no zero to be measured from. */
  public readonly log = input(false)
  public readonly series =
    input.required<readonly { values: readonly number[]; color: string }[]>()

  protected readonly at = computed(() =>
    Math.min(this.hovered() ?? Infinity, this.xs().length - 1),
  )

  protected readonly lines = computed(() => {
    const all = this.series().flatMap(({ values }) => values)
    const scale = this.log() ? Math.log : (value: number) => value
    const low = this.log() ? scale(Math.min(...all)) : 0
    const high = this.log() ? scale(Math.max(...all)) : Math.max(1, ...all)
    const span = (high - low || 1) * 1.05
    return this.series().map(({ values, color }) => ({
      color,
      d: values
        .map(
          (v, i) =>
            `${i ? 'L' : 'M'}${this.x(i).toFixed(2)} ${(100 - ((scale(v) - low) / span) * 100).toFixed(2)}`,
        )
        .join(''),
    }))
  })

  protected readonly area = computed(
    () => `L${this.x(this.xs().length - 1)} 100L0 100Z`,
  )

  protected x(index: number, xs = this.xs()) {
    return ((xs[index] - xs[0]) / Math.max(1, xs[xs.length - 1] - xs[0])) * 100
  }

  protected hover({ clientX, currentTarget }: PointerEvent) {
    const { left, width } = (currentTarget as Element).getBoundingClientRect()
    const target = ((clientX - left) / width) * 100
    const index = this.xs().findIndex((_, i) => this.x(i) >= target)
    this.hovered.set(index < 0 ? this.xs().length - 1 : index)
  }
}
