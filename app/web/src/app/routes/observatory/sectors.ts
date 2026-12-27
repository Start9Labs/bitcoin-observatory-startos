import { DecimalPipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { HALVING_BLOCKS, NETWORKS } from '@observatory/scene/api'
import type { Pick } from '@observatory/scene/contract'
import { TUI_BREAKPOINT, TuiButton, TuiHint } from '@taiga-ui/core'
import { TuiStatus } from '@taiga-ui/kit'

import { NetworkLabel } from '../../components/network'
import { Point } from '../../components/point'
import { BtcPipe } from '../../pipes/format'
import { FeedService } from '../../services/feed.service'
import {
  type Selected,
  SelectionService,
} from '../../services/selection.service'
import { eraColor, eraSubsidy } from '../../utils/era'

/** Names the pill that stands for a sector or the mempool. */
const key = (selected: Selected | Pick | null) =>
  selected?.kind === 'network'
    ? selected.network
    : selected?.kind === 'era'
      ? selected.era
      : selected?.kind

@Component({
  selector: 'nav[appSectors]',
  template: `
    <div aria-label="Networks and mempool" role="group">
      @for (network of networks; track network) {
        <button
          appearance="glass"
          tuiButton
          type="button"
          [appPoint]="{ kind: 'network', network }"
          [attr.aria-pressed]="active() === network"
          [class._hovered]="hovered() === network"
          [size]="size()"
          (click)="selection.select({ kind: 'network', network })"
        >
          <span [appNetwork]="network"></span>
        </button>
      }
      <button
        appearance="glass"
        tuiButton
        type="button"
        [appPoint]="{ kind: 'mempool' }"
        [attr.aria-pressed]="active() === 'mempool'"
        [class._hovered]="hovered() === 'mempool'"
        [size]="size()"
        (click)="selection.select({ kind: 'mempool' })"
      >
        <span tuiStatus="var(--tui-background-accent-1)">Mempool</span>
      </button>
    </div>
    <div aria-label="Halving eras" role="group">
      @if (size() === 'xs') {
        <small aria-hidden="true" class="g-secondary">BTC</small>
      }
      @for (era of eras(); track era) {
        <button
          appearance="glass"
          tuiButton
          type="button"
          [appPoint]="{ kind: 'era', era }"
          [attr.aria-pressed]="active() === era"
          [class._hovered]="hovered() === era"
          [size]="size()"
          [tuiHint]="hint"
          (click)="selection.select({ kind: 'era', era })"
        >
          <span [attr.aria-label]="subsidy(era) | btc" [tuiStatus]="color(era)">
            {{
              size() === 'xs'
                ? (subsidy(era) / 1e8 | number: '1.0-8')
                : (subsidy(era) | btc)
            }}
          </span>
        </button>
        <ng-template #hint>
          Blocks {{ era * halvingBlocks | number }}
          @if (era < eras().length - 1) {
            to {{ (era + 1) * halvingBlocks - 1 | number }}
          } @else {
            onwards
          }
          @if (years(era); as years) {
            <br />
            {{ years }}
          }
        </ng-template>
      }
    </div>
  `,
  styles: `
    :host,
    div {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
    }

    :host {
      flex-direction: column;
    }

    button {
      pointer-events: auto;
      border-radius: 1rem;
      font-weight: 500;

      &._hovered,
      &:hover {
        background: var(--tui-background-elevation-2);
        border-color: var(--tui-text-tertiary);
      }

      &[aria-pressed='true'] {
        background: var(--tui-background-elevation-3);
        border-color: var(--tui-text-primary);
      }
    }

    :host-context(tui-root._mobile) {
      div {
        gap: 0.1875rem;
      }

      div span {
        gap: 0.25rem;
      }
    }
  `,
  host: { 'aria-label': 'Parts of the picture' },
  imports: [
    BtcPipe,
    DecimalPipe,
    NetworkLabel,
    Point,
    TuiButton,
    TuiHint,
    TuiStatus,
  ],
})
export class Sectors {
  private readonly store = inject(FeedService)
  private readonly breakpoint = inject(TUI_BREAKPOINT)

  protected readonly selection = inject(SelectionService)
  protected readonly networks = NETWORKS
  protected readonly halvingBlocks = HALVING_BLOCKS
  protected readonly color = eraColor
  protected readonly subsidy = eraSubsidy

  protected readonly size = computed(() =>
    this.breakpoint() === 'mobile' ? 'xs' : 's',
  )

  protected readonly active = computed(() => key(this.selection.selected()))
  protected readonly hovered = computed(() => key(this.selection.hovered()))

  /** Every era that has begun. */
  protected readonly eras = computed((chain = this.store.chain()) =>
    chain ? Array.from({ length: chain.halving.era + 1 }, (_, era) => era) : [],
  )

  /** Empty where the years are not a matter of record: another chain, or a halving still to come. */
  protected years(era: number) {
    const began = [2009, 2012, 2016, 2020, 2024]
    if (this.store.chain()?.chain !== 'main' || !began[era]) return ''
    return era === this.eras().length - 1
      ? `Since ${began[era]}`
      : `${began[era]} to ${began[era + 1] ?? 'the next halving'}`
  }
}
