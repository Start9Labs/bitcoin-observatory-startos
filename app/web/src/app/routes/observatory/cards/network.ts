import { DecimalPipe, PercentPipe } from '@angular/common'
import { Component, computed, inject, input, resource } from '@angular/core'
import type { Network, Peer } from '@observatory/scene/api'
import { networkDetail } from '@observatory/scene/feed'
import { TuiLink, TuiLoader } from '@taiga-ui/core'
import { TuiList } from '@taiga-ui/layout'

import { Copy } from '../../../components/copy'
import { Tally } from '../../../components/tally'
import { ShortenPipe, SiPipe } from '../../../pipes/format'
import { AuthService } from '../../../services/auth.service'
import { FeedService } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

const IPV4_NOTE =
  'The disc is the whole IPv4 address space. The large empty wedge is 224.0.0.0 to 255.255.255.255: multicast and reserved addresses, which no node can use. Smaller holes are private and special-purpose ranges: 0/8 and 10/8, and 127/8 as a thin arc on the inner rim. Other gaps are assigned, often as large blocks held by single organisations, but hold few or no known nodes.'

const span = (seconds: number) =>
  seconds < 86_400
    ? `${Math.round(seconds / 3600)} h`
    : `${Math.round(seconds / 86_400)} d`

@Component({
  selector: 'app-network-card',
  template: `
    @if (reach(); as reach) {
      @if (reach.state === 'off') {
        <p class="g-secondary">This node does not use this network</p>
      }
      <section>
        <dl compact tuiList="s">
          <dt>Reach</dt>
          <dd [class.g-positive]="reach.state === 'inbound'">
            {{ states[reach.state] }}
          </dd>
          <dt>Peers</dt>
          <dd>{{ reach.peersIn }} in, {{ reach.peersOut }} out</dd>
          @if (peers().length) {
            <dt>Received</dt>
            <dd>
              {{ sums().bytesRecv | si: 'B' }},
              {{ sums().recvRate | si: 'B/s' }}
            </dd>
            <dt>Sent</dt>
            <dd>
              {{ sums().bytesSent | si: 'B' }},
              {{ sums().sendRate | si: 'B/s' }}
            </dd>
            <dt>Median ping</dt>
            <dd>
              {{
                ping() === undefined ? '–' : (ping() | number: '1.0-0') + ' ms'
              }}
            </dd>
            <dt>Encrypted (v2)</dt>
            <dd>{{ sums().v2 / peers().length | percent }}</dd>
            <dt>Relaying transactions</dt>
            <dd>{{ sums().relaying / peers().length | percent }}</dd>
          }
        </dl>
      </section>
      <section>
        <h3>Advertised here</h3>
        @if (advertised().length) {
          <dl compact tuiList="s">
            @for (local of advertised(); track local.address) {
              <dt>{{ local.port ? 'Port ' + local.port : 'No port' }}</dt>
              <dd [appCopy]="local.address" [max]="24"></dd>
            }
          </dl>
        } @else {
          <p class="g-secondary">This node advertises no address here</p>
        }
      </section>
    }

    <section>
      <h3>Addresses this node knows</h3>
      @if (detail.error()) {
        <p class="g-secondary">The Observatory is not answering</p>
      } @else if (known(); as known) {
        @if (known.known) {
          <dl compact tuiList="s">
            <dt>Known</dt>
            <dd>{{ known.known | number }}</dd>
          </dl>
          <app-tally label="Last seen" [items]="seen()" [max]="99" />
          @if (ports().length) {
            <app-tally label="Port" [items]="ports()" [max]="99" />
          }
          <app-tally
            format="share"
            label="Offering each service"
            [items]="services()"
            [max]="99"
            [of]="known.known"
          />
          @if (known.blocks.length) {
            <app-tally
              label="Busiest ranges"
              [items]="ranges()"
              [max]="99"
              [of]="known.known"
            />
          }
        } @else {
          <p class="g-secondary">None on this network</p>
        }
        @if (known.tried !== null && known.fresh !== null) {
          <h3 class="table">In the node's whole address table</h3>
          <dl compact tuiList="s">
            <dt>Connected to before</dt>
            <dd>{{ known.tried | number }}</dd>
            <dt>Only heard of</dt>
            <dd>{{ known.fresh | number }}</dd>
          </dl>
        }
      } @else {
        <tui-loader />
      }
      @if (network() === 'ipv4') {
        <p class="g-secondary note">{{ note }}</p>
      }
    </section>

    @if (peers().length) {
      <section>
        <h3>Connected peers</h3>
        <app-tally label="Client" [items]="clients()" />
        <dl compact class="list" tuiList="s">
          @for (peer of peers(); track peer.id) {
            <dt>
              <button
                class="g-mono"
                tuiLink
                type="button"
                [title]="peer.addr"
                (click)="selection.follow({ kind: 'peer', id: peer.id })"
              >
                {{
                  network() === 'onion' && !peer.addr.includes('.onion')
                    ? 'Peer ' + peer.id
                    : (peer.addr | shorten: 22)
                }}
              </button>
            </dt>
            <dd>
              {{
                peer.pingMs === null
                  ? ''
                  : (peer.pingMs | number: '1.0-0') + ' ms, '
              }}{{ peer.inbound ? 'in' : 'out' }}
            </dd>
          }
        </dl>
      </section>
    } @else {
      <p class="g-secondary">No peer is connected over this network</p>
    }
  `,
  styles: `
    dt button {
      font-size: 0.75rem;
    }

    app-tally {
      margin-block-start: 0.75rem;
    }

    .table,
    .list,
    .note {
      margin-block-start: 0.75rem;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    Copy,
    DecimalPipe,
    PercentPipe,
    ShortenPipe,
    SiPipe,
    Tally,
    TuiLink,
    TuiList,
    TuiLoader,
  ],
})
export class NetworkCard {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  protected readonly selection = inject(SelectionService)
  protected readonly note = IPV4_NOTE
  protected readonly states = {
    inbound: 'Peers can connect in',
    outbound: 'Outbound only',
    off: 'Off',
  }

  public readonly network = input.required<Network>()

  protected readonly reach = computed(() =>
    this.store
      .network()
      ?.reach.find(({ network }) => network === this.network()),
  )

  protected readonly advertised = computed(
    () =>
      this.store
        .network()
        ?.localAddresses.filter(({ network }) => network === this.network()) ??
      [],
  )

  protected readonly peers = computed(() =>
    this.store.peers().filter(({ network }) => network === this.network()),
  )

  protected readonly sums = computed((peers = this.peers()) => {
    const sum = (of: (peer: Peer) => number) =>
      peers.reduce((total, peer) => total + of(peer), 0)
    return {
      bytesRecv: sum(peer => peer.bytesRecv),
      bytesSent: sum(peer => peer.bytesSent),
      recvRate: sum(peer => peer.recvRate),
      sendRate: sum(peer => peer.sendRate),
      v2: sum(peer => Number(peer.transport === 'v2')),
      relaying: sum(peer => Number(peer.relayTxes)),
    }
  })

  protected readonly ping = computed(() => {
    const pings = this.peers()
      .flatMap(({ pingMs }) => pingMs ?? [])
      .sort((a, b) => a - b)
    const middle = pings.length / 2
    return pings.length % 2
      ? pings[Math.floor(middle)]
      : pings.length
        ? (pings[middle - 1] + pings[middle]) / 2
        : undefined
  })

  protected readonly clients = computed(() => {
    const counts = new Map<string, number>()
    for (const { subver } of this.peers())
      counts.set(
        subver || 'Unnamed',
        (counts.get(subver || 'Unnamed') ?? 0) + 1,
      )
    return [...counts].sort((a, b) => b[1] - a[1])
  })

  protected readonly detail = resource({
    params: () => ({
      network: this.network(),
      version: this.version(),
    }),
    loader: ({ params, abortSignal }) =>
      this.auth.guard(
        networkDetail(params.network, '', abortSignal),
        abortSignal,
      ),
  })

  protected readonly known = computed(() =>
    this.detail.hasValue() ? this.detail.value() : null,
  )

  /** From the first band that holds anything to the last. */
  protected readonly seen = computed((bands = this.known()?.lastSeen ?? []) => {
    const held = bands.map(({ count }) => count > 0)
    return bands
      .map(({ within, count }, i): [string, number] => [
        !i
          ? `Under ${span(within ?? 0)}`
          : within === null
            ? `Over ${span(bands[i - 1].within ?? 0)}`
            : `${span(bands[i - 1].within ?? 0)} to ${span(within)}`,
        count,
      ])
      .slice(Math.max(0, held.indexOf(true)), held.lastIndexOf(true) + 1)
  })

  /** I2P has no ports, and its addresses carry a 0. */
  protected readonly ports = computed(
    (known = this.known()): [string, number][] =>
      known && (known.otherPorts || known.ports.some(({ port }) => port))
        ? [
            ...known.ports.map(({ port, count }): [string, number] => [
              port ? String(port) : 'None',
              count,
            ]),
            ...(known.otherPorts
              ? [['Others', known.otherPorts] as [string, number]]
              : []),
          ]
        : [],
  )

  /** A real address book holds a long tail of flags with no name or hardly any use. */
  protected readonly services = computed((known = this.known()) =>
    (known?.services ?? [])
      .filter(
        ({ name, count }) =>
          !name.startsWith('UNKNOWN') && count >= known!.known * 0.005,
      )
      .map(({ name, count }): [string, number] => [name, count]),
  )

  protected readonly ranges = computed(() =>
    (this.known()?.blocks ?? []).map(({ prefix, count }): [string, number] => [
      prefix,
      count,
    ]),
  )

  private readonly version = computed(() => this.store.state()?.addrs.version)
}
