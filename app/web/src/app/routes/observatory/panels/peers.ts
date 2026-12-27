import { DecimalPipe } from '@angular/common'
import { Component, computed, inject, signal } from '@angular/core'
import type { Network, Peer } from '@observatory/scene/api'
import {
  TuiSortDirection,
  TuiTable,
  tuiTableOptionsProvider,
} from '@taiga-ui/addon-table'
import { TuiButton, TuiLink } from '@taiga-ui/core'
import { TuiItemGroup } from '@taiga-ui/layout'

import { NetworkLabel } from '../../../components/network'
import { DurationPipe, ShortenPipe, SiPipe } from '../../../pipes/format'
import { FeedService, NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

const by =
  (value: (peer: Peer) => number | string) =>
  (a: Peer, b: Peer): number => {
    const x = value(a)
    const y = value(b)
    return x < y ? -1 : Number(x > y)
  }

@Component({
  selector: 'app-peers',
  template: `
    <div tuiItemGroup>
      <button
        tuiButton
        type="button"
        [appearance]="network() ? 'flat-grayscale' : 'secondary-grayscale'"
        [attr.aria-pressed]="!network()"
        (click)="network.set(null)"
      >
        All {{ store.peers().length }}
      </button>
      @for (reach of store.network()?.reach; track reach.network) {
        <button
          tuiButton
          type="button"
          [appearance]="
            network() === reach.network
              ? 'secondary-grayscale'
              : 'flat-grayscale'
          "
          [attr.aria-pressed]="network() === reach.network"
          (click)="network.set(reach.network)"
        >
          <span [appNetwork]="reach.network"></span>
          @let count = counts()[reach.network];
          {{ count?.in ?? 0 }} in, {{ count?.out ?? 0 }} out
        </button>
      }
    </div>
    <div class="scroll">
      <table size="s" tuiTable [(direction)]="direction" [(sorter)]="sorter">
        <thead>
          <tr>
            @for (column of columns; track column.label) {
              <th tuiTh [sorter]="column.sorter" [requiredSort]="true">
                {{ column.label }}
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @for (peer of shown() | tuiTableSort; track peer.id) {
            <tr
              class="peer"
              (click)="selection.select({ kind: 'peer', id: peer.id })"
            >
              <td tuiTd data-label="Address" [title]="peer.addr">
                <button appearance="action-grayscale" tuiLink type="button">
                  {{
                    peer.network === 'onion' && !peer.addr.includes('.onion')
                      ? 'via onion service'
                      : (peer.addr | shorten)
                  }}
                </button>
              </td>
              <td tuiTd data-label="Network">
                <span [appNetwork]="peer.network"></span>
              </td>
              <td tuiTd data-label="Direction">
                {{ peer.inbound ? 'Inbound' : 'Outbound' }}
              </td>
              <td tuiTd data-label="Type">
                {{ types[peer.connectionType] || peer.connectionType }}
              </td>
              <td tuiTd data-label="Transport">{{ peer.transport }}</td>
              <td tuiTd data-label="Connected">
                {{ now() - peer.connectedAt | duration }}
              </td>
              <td tuiTd data-label="Ping">
                {{
                  peer.pingMs === null
                    ? '–'
                    : (peer.pingMs | number: '1.0-0') + ' ms'
                }}
              </td>
              <td
                tuiTd
                data-label="Client"
                class="client"
                [title]="peer.subver"
              >
                {{ peer.subver || '–' }}
              </td>
              <td tuiTd data-label="Version">{{ peer.version }}</td>
              <td tuiTd data-label="Sent">{{ peer.bytesSent | si: 'B' }}</td>
              <td tuiTd data-label="Received">
                {{ peer.bytesRecv | si: 'B' }}
              </td>
              <td tuiTd data-label="Send rate">
                {{ peer.sendRate | si: 'B/s' }}
              </td>
              <td tuiTd data-label="Receive rate">
                {{ peer.recvRate | si: 'B/s' }}
              </td>
            </tr>
          } @empty {
            <tr>
              <td tuiTd class="g-secondary" [attr.colspan]="columns.length">
                No peers here
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .scroll {
      margin-block-start: 0.5rem;
      max-block-size: 34vh;
      overflow: auto;
      scrollbar-width: thin;
    }

    table {
      inline-size: 100%;
      font-variant-numeric: tabular-nums;
    }

    table[tuiTable] th[tuiTh],
    table[tuiTable] td[tuiTd] {
      border: 0;
      padding-inline: 0.375rem;
      white-space: nowrap;
    }

    table[tuiTable] th[tuiTh] {
      background: var(--tui-background-base);
      position: sticky;
      z-index: 1;
      font: 500 0.75rem var(--tui-typography-family-text);
    }

    table[tuiTable] td[tuiTd] {
      block-size: 1.75rem;
      padding-block: 0;
      font: 0.75rem var(--tui-typography-family-text);
      background: transparent;
      border-block-end: 1px solid var(--tui-border-normal);
    }

    .peer {
      cursor: pointer;
    }

    .peer:hover {
      background: var(--tui-background-neutral-1);
    }

    .client {
      max-inline-size: 11rem;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    :host-context(tui-root._mobile) {
      .scroll {
        max-block-size: none;
      }

      table,
      tbody {
        display: block;
      }

      thead {
        display: block;

        tr {
          display: flex;
          overflow-x: auto;
          scrollbar-width: none;
        }
      }

      tbody tr {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 0.125rem 1rem;
        padding-block: 0.625rem;
        border-block-end: 1px solid var(--tui-border-normal);
      }

      table[tuiTable] td[tuiTd] {
        display: flex;
        justify-content: space-between;
        gap: 0.5rem;
        block-size: auto;
        padding: 0;
        border: 0;
        overflow: hidden;

        &::before {
          content: attr(data-label);
          color: var(--tui-text-tertiary);
        }

        &:first-child,
        &.client,
        &:last-child {
          grid-column: 1 / -1;
          max-inline-size: none;
        }
      }
    }
  `,
  providers: [
    tuiTableOptionsProvider({
      sortIcons: { asc: '@tui.chevron-up', desc: '@tui.chevron-down', off: '' },
    }),
  ],
  imports: [
    DecimalPipe,
    DurationPipe,
    NetworkLabel,
    ShortenPipe,
    SiPipe,
    TuiButton,
    TuiItemGroup,
    TuiLink,
    TuiTable,
  ],
})
export class Peers {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)
  protected readonly network = signal<Network | null>(null)

  protected readonly shown = computed((network = this.network()) =>
    this.store.peers().filter(peer => !network || peer.network === network),
  )

  protected readonly counts = computed(() => {
    const counts: Partial<Record<Network, { in: number; out: number }>> = {}
    for (const { network, inbound } of this.store.peers())
      (counts[network] ??= { in: 0, out: 0 })[inbound ? 'in' : 'out']++
    return counts
  })

  protected readonly columns = [
    { label: 'Address', sorter: by(peer => peer.addr) },
    { label: 'Network', sorter: by(peer => peer.network) },
    { label: 'Direction', sorter: by(peer => Number(peer.inbound)) },
    { label: 'Type', sorter: by(peer => peer.connectionType) },
    { label: 'Transport', sorter: by(peer => peer.transport) },
    { label: 'Connected', sorter: by(peer => -peer.connectedAt) },
    { label: 'Ping', sorter: by(peer => peer.pingMs ?? Infinity) },
    { label: 'Client', sorter: by(peer => peer.subver) },
    { label: 'Version', sorter: by(peer => peer.version) },
    { label: 'Sent', sorter: by(peer => peer.bytesSent) },
    { label: 'Received', sorter: by(peer => peer.bytesRecv) },
    { label: 'Send rate', sorter: by(peer => peer.sendRate) },
    { label: 'Receive rate', sorter: by(peer => peer.recvRate) },
  ]

  protected readonly sorter = signal(this.columns[5].sorter)
  protected readonly direction = signal<TuiSortDirection>(TuiSortDirection.Desc)

  protected readonly types: Record<string, string> = {
    'outbound-full-relay': 'Full relay',
    'block-relay-only': 'Blocks only',
    inbound: 'Inbound',
    manual: 'Manual',
    feeler: 'Feeler',
    'addr-fetch': 'Address fetch',
  }
}
