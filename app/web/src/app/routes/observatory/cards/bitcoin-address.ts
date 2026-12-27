import { DatePipe, DecimalPipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { TuiLink, TuiLoader } from '@taiga-ui/core'
import { TuiStatus } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { Copy } from '../../../components/copy'
import { BtcPipe, ShortenPipe } from '../../../pipes/format'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-bitcoin-address-card',
  template: `
    @if (selection.address.error(); as error) {
      <p class="g-secondary">
        {{
          error.cause === 503
            ? error.message
            : 'The Observatory is not answering'
        }}
      </p>
    } @else if (selection.address.value(); as known) {
      <dl compact tuiList="s">
        <dt>Address</dt>
        <dd [appCopy]="known.address" [max]="24"></dd>
        <dt>Type</dt>
        <dd>{{ types[known.type] || known.type }}</dd>
        @if (known.txCount) {
          <dt>Balance</dt>
          <dd>{{ known.balance | btc }}</dd>
          @if (known.unconfirmed) {
            <dt>Unconfirmed</dt>
            <dd>
              {{ known.unconfirmed > 0 ? '+' : '−'
              }}{{ abs(known.unconfirmed) | btc }}
            </dd>
          }
          <dt>Transactions</dt>
          <dd>{{ known.txCount | number }}</dd>
          <dt>First used</dt>
          <dd>
            @if (first(); as time) {
              {{ time * 1000 | date: 'd MMM y, HH:mm' }}
            } @else if (
              known.heights.length && known.heights.length < maxHeights
            ) {
              <button tuiLink type="button" (click)="open(known.heights[0])">
                Block {{ known.heights[0] | number }}
              </button>
            } @else {
              –
            }
          </dd>
          <dt>Last used</dt>
          <dd>
            @if (known.history[0]?.time; as time) {
              {{ time * 1000 | date: 'd MMM y, HH:mm' }}
            } @else {
              Now, in the mempool
            }
          </dd>
        }
      </dl>
      @if (known.txCount) {
        <section>
          <h3>History</h3>
          <dl compact tuiList="s">
            @for (tx of known.history; track tx.txid) {
              <dt>
                <button
                  class="g-mono"
                  tuiLink
                  type="button"
                  [title]="tx.txid"
                  (click)="selection.follow({ kind: 'tx', txid: tx.txid })"
                >
                  {{ tx.txid | shorten: 12 }}
                </button>
              </dt>
              <dd>
                @if (tx.height === null) {
                  <span tuiStatus="var(--tui-background-accent-1)">
                    In the mempool
                  </span>
                } @else {
                  @if (tx.time !== null) {
                    {{ tx.time * 1000 | date: 'd MMM y, HH:mm' }}
                  }
                  <button tuiLink type="button" (click)="open(tx.height)">
                    {{ tx.height | number }}
                  </button>
                }
              </dd>
            }
          </dl>
          @if (known.txCount > known.history.length) {
            <p class="g-secondary">
              and {{ known.txCount - known.history.length | number }} more
            </p>
          }
        </section>
      } @else {
        <p class="g-secondary">
          This address has never been used on the blockchain
        </p>
      }
    } @else if (selection.address.isLoading()) {
      <tui-loader />
    } @else {
      <p class="g-secondary">This is not an address on this network</p>
    }
  `,
  styles: `
    dt .g-mono {
      font-size: 0.75rem;
    }

    dd button {
      margin-inline-start: 0.5rem;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    BtcPipe,
    Copy,
    DatePipe,
    DecimalPipe,
    ShortenPipe,
    TuiLink,
    TuiList,
    TuiLoader,
    TuiStatus,
  ],
})
export class BitcoinAddressCard {
  protected readonly selection = inject(SelectionService)
  protected readonly abs = Math.abs
  protected readonly maxHeights = 5000
  protected readonly types: Record<string, string> = {
    pubkeyhash: 'Legacy (P2PKH)',
    scripthash: 'Script (P2SH)',
    witness_v0_keyhash: 'SegWit (P2WPKH)',
    witness_v0_scripthash: 'SegWit script (P2WSH)',
    witness_v1_taproot: 'Taproot (P2TR)',
    anchor: 'Anchor (P2A)',
    witness_unknown: 'Future SegWit version',
  }

  /** Null when the history listed stops short of the first transaction. */
  protected readonly first = computed(() => {
    const known = this.selection.address.hasValue()
      ? this.selection.address.value()
      : null
    return known?.history.length === known?.txCount
      ? known?.history.at(-1)?.time
      : null
  })

  protected open(height: number) {
    this.selection.follow({ kind: 'block', height })
  }
}
