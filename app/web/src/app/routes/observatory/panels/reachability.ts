import { DecimalPipe } from '@angular/common'
import { Component, computed, inject } from '@angular/core'
import { TuiLink, TuiTitle } from '@taiga-ui/core'
import { TuiCopy } from '@taiga-ui/kit'

import { NetworkLabel } from '../../../components/network'
import { Point } from '../../../components/point'
import { ShortenPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-reachability',
  template: `
    @if (store.network(); as network) {
      <table>
        <thead>
          <tr>
            <th>Network</th>
            <th>Reach</th>
            <th>In</th>
            <th>Out</th>
            <th>Known</th>
          </tr>
        </thead>
        <tbody>
          @for (reach of network.reach; track reach.network) {
            <tr
              [appPoint]="{ kind: 'network', network: reach.network }"
              [class._hovered]="hovered() === reach.network"
              [class._off]="reach.state === 'off'"
              (click)="
                selection.follow({ kind: 'network', network: reach.network })
              "
            >
              <th>
                <button appearance="action-grayscale" tuiLink type="button">
                  <span [appNetwork]="reach.network"></span>
                </button>
              </th>
              <td [class.g-positive]="reach.state === 'inbound'">
                {{ states[reach.state] }}
              </td>
              <td>{{ reach.peersIn }}</td>
              <td>{{ reach.peersOut }}</td>
              <td>{{ reach.known | number }}</td>
            </tr>
          }
        </tbody>
      </table>
      @if (!network.networkActive) {
        <p class="g-warning">Networking is turned off on this node</p>
      }
      <span tuiTitle="s">Advertised addresses</span>
      @for (local of network.localAddresses; track local.address) {
        @let address =
          (local.address.includes(':')
            ? '[' + local.address + ']'
            : local.address) +
          ':' +
          local.port;
        <div class="g-between">
          <small [appNetwork]="local.network" [title]="address">
            <button
              appearance="action-grayscale"
              class="g-mono"
              tuiLink
              type="button"
              (click)="selection.follow({ kind: 'node' })"
            >
              {{ address | shorten: 20 }}
            </button>
          </small>
          <button
            size="xs"
            tuiIconButton
            type="button"
            [tuiButtonCopy]="address"
          >
            Copy
          </button>
        </div>
      } @empty {
        <p class="g-secondary">None, so no peer can find this node</p>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }

    table {
      inline-size: 100%;
      border-collapse: collapse;
      font: var(--tui-typography-body-s);
    }

    th {
      font-weight: normal;
      text-align: start;
    }

    td,
    th {
      padding: 0.25rem 0;

      &:nth-child(n + 3) {
        text-align: end;
      }
    }

    tbody tr {
      cursor: pointer;

      &._hovered,
      &:hover {
        background: var(--tui-background-neutral-1);
      }
    }

    td:nth-child(n + 3) {
      font: 0.75rem var(--tui-typography-family-mono);
    }

    thead,
    ._off {
      color: var(--tui-text-tertiary);
    }

    p {
      margin: 0;
    }
  `,
  imports: [
    DecimalPipe,
    NetworkLabel,
    Point,
    ShortenPipe,
    TuiCopy,
    TuiLink,
    TuiTitle,
  ],
})
export class Reachability {
  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly hovered = computed((pick = this.selection.hovered()) =>
    pick?.kind === 'network' ? pick.network : null,
  )
  protected readonly states = {
    inbound: 'Inbound',
    outbound: 'Out only',
    off: 'Off',
  }
}
