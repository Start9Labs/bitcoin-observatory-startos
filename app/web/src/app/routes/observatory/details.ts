import { DecimalPipe } from '@angular/common'
import { Component, effect, ElementRef, inject, viewChild } from '@angular/core'
import { TuiButton, TuiTitle } from '@taiga-ui/core'
import { TuiStatus } from '@taiga-ui/kit'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'

import { NetworkLabel } from '../../components/network'
import { BtcPipe } from '../../pipes/format'
import { SelectionService } from '../../services/selection.service'
import { eraColor, eraSubsidy } from '../../utils/era'
import { BitcoinAddressCard } from './cards/bitcoin-address'
import { BlockCard } from './cards/block'
import { EraCard } from './cards/era'
import { MempoolCard } from './cards/mempool'
import { NetworkCard } from './cards/network'
import { NetworkAddressCard } from './cards/network-address'
import { NodeCard } from './cards/node'
import { PeerCard } from './cards/peer'
import { StaleCard } from './cards/stale'
import { TxCard } from './cards/tx'

@Component({
  selector: 'aside[appDetails]',
  template: `
    @if (selection.selected(); as selected) {
      <header tuiHeader="body-m">
        @if (selection.nested()) {
          <button
            iconStart="@tui.arrow-left"
            size="xs"
            tuiIconButton
            type="button"
            (click)="selection.back()"
          >
            Back
          </button>
        }
        <h2 tuiTitle>
          @switch (selected.kind) {
            @case ('block') {
              Block {{ selected.height | number }}
            }
            @case ('tx') {
              Transaction
            }
            @case ('stale') {
              Stale block
            }
            @case ('peer') {
              Peer
            }
            @case ('address') {
              Network address
            }
            @case ('bitcoinAddress') {
              Bitcoin address
            }
            @case ('node') {
              This node
            }
            @case ('mempool') {
              Mempool
            }
            @case ('network') {
              <span [appNetwork]="selected.network"></span>
            }
            @case ('era') {
              <span [tuiStatus]="color(selected.era)">
                {{ subsidy(selected.era) | btc }}
                <span class="g-secondary">Era {{ selected.era + 1 }}</span>
              </span>
            }
          }
        </h2>
        <aside tuiAccessories>
          <button
            iconStart="@tui.x"
            size="xs"
            tuiIconButton
            type="button"
            (click)="selection.select(null)"
          >
            Close
          </button>
        </aside>
      </header>
      <div #body>
        @switch (selected.kind) {
          @case ('block') {
            <app-block-card [height]="selected.height" />
          }
          @case ('tx') {
            <app-tx-card />
          }
          @case ('peer') {
            <app-peer-card [peer]="selected.id" />
          }
          @case ('address') {
            <app-network-address-card [index]="selected.index" />
          }
          @case ('bitcoinAddress') {
            <app-bitcoin-address-card />
          }
          @case ('node') {
            <app-node-card />
          }
          @case ('mempool') {
            <app-mempool-card />
          }
          @case ('network') {
            <app-network-card [network]="selected.network" />
          }
          @case ('stale') {
            <app-stale-card [hash]="selected.hash" />
          }
          @case ('era') {
            <app-era-card [era]="selected.era" />
          }
        }
      </div>
    }
  `,
  styles: `
    :host[data-space][data-space] {
      --t-space: 0.5rem;
      flex-shrink: 1;
    }

    div {
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
    }
  `,
  hostDirectives: [TuiCardLarge],
  imports: [
    BitcoinAddressCard,
    BlockCard,
    BtcPipe,
    DecimalPipe,
    EraCard,
    MempoolCard,
    NetworkAddressCard,
    NetworkCard,
    NetworkLabel,
    NodeCard,
    PeerCard,
    StaleCard,
    TuiButton,
    TuiHeader,
    TuiStatus,
    TuiTitle,
    TxCard,
  ],
})
export class Details {
  private readonly body = viewChild<ElementRef<HTMLElement>>('body')

  protected readonly selection = inject(SelectionService)
  protected readonly color = eraColor
  protected readonly subsidy = eraSubsidy

  protected readonly top = effect(() => {
    if (this.selection.selected()) this.body()?.nativeElement.scrollTo(0, 0)
  })
}
