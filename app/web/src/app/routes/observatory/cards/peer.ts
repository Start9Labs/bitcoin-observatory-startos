import { DecimalPipe } from '@angular/common'
import { Component, computed, inject, input, resource } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { peerDetail } from '@observatory/scene/feed'
import { TuiChip } from '@taiga-ui/kit'
import { TuiItemGroup, TuiList } from '@taiga-ui/layout'
import { interval } from 'rxjs'

import { Copy } from '../../../components/copy'
import { NetworkLabel } from '../../../components/network'
import { Tally } from '../../../components/tally'
import { DurationPipe, FeeRatePipe, SiPipe } from '../../../pipes/format'
import { AuthService } from '../../../services/auth.service'
import { FeedService, NOW } from '../../../services/feed.service'

@Component({
  selector: 'app-peer-card',
  template: `
    @if (!live()) {
      <p class="g-secondary">This peer has disconnected</p>
    }
    @if (peer(); as peer) {
      <dl compact tuiList="s">
        <dt>Address</dt>
        <dd [appCopy]="peer.addr" [max]="24"></dd>
        <dt>Network</dt>
        <dd><span [appNetwork]="peer.network"></span></dd>
        <dt>Client</dt>
        <dd class="wrap">{{ peer.subver || '–' }}</dd>
        <dt>Protocol version</dt>
        <dd>{{ peer.version }}</dd>
        <dt>Direction</dt>
        <dd>{{ peer.inbound ? 'Inbound' : 'Outbound' }}</dd>
        <dt>Type</dt>
        <dd>{{ peer.connectionType }}</dd>
        <dt>Transport</dt>
        <dd>
          {{ peer.transport }}{{ peer.transport === 'v2' ? ', encrypted' : '' }}
        </dd>
        <dt>Connected</dt>
        <dd>{{ now() - peer.connectedAt | duration }}</dd>
        <dt>Ping</dt>
        <dd>
          @if (peer.pingMs === null) {
            –
          } @else {
            {{ peer.pingMs | number: '1.0-0' }} ms{{
              peer.minPingMs === null
                ? ''
                : ', best ' + (peer.minPingMs | number: '1.0-0') + ' ms'
            }}
          }
        </dd>
      </dl>
      <section>
        <h3>Traffic</h3>
        <dl compact tuiList="s">
          <dt>Received</dt>
          <dd>
            {{ peer.bytesRecv | si: 'B' }}, {{ peer.recvRate | si: 'B/s' }}
          </dd>
          <dt>Sent</dt>
          <dd>
            {{ peer.bytesSent | si: 'B' }}, {{ peer.sendRate | si: 'B/s' }}
          </dd>
          @if (more(); as more) {
            <dt>Last received</dt>
            <dd>{{ now() - more.lastRecv | duration }} ago</dd>
            <dt>Last sent</dt>
            <dd>{{ now() - more.lastSend | duration }} ago</dd>
          }
        </dl>
        @if (more(); as more) {
          <app-tally
            format="bytes"
            label="Received by message"
            [items]="more.recvByMessage"
          />
          <app-tally
            format="bytes"
            label="Sent by message"
            [items]="more.sentByMessage"
          />
        }
      </section>
      <section>
        <h3>Relay</h3>
        <dl compact tuiList="s">
          <dt>Transactions</dt>
          <dd>{{ peer.relayTxes ? 'Relayed' : 'Not relayed' }}</dd>
          <dt>Last transaction</dt>
          <dd>
            {{
              peer.lastTransaction
                ? (now() - peer.lastTransaction | duration) + ' ago'
                : 'Never'
            }}
          </dd>
          <dt>Last block</dt>
          <dd>
            {{
              peer.lastBlock
                ? (now() - peer.lastBlock | duration) + ' ago'
                : 'Never'
            }}
          </dd>
          <dt>Compact blocks</dt>
          <dd>
            @if (peer.hbTo && peer.hbFrom) {
              Fast, both ways
            } @else if (peer.hbTo) {
              Fast from it
            } @else if (peer.hbFrom) {
              Fast to it
            } @else {
              On request
            }
          </dd>
          <dt>Minimum fee it accepts</dt>
          <dd>{{ peer.minFeeFilter | feeRate }} sat/vB</dd>
          <dt>Headers in common</dt>
          <dd>
            {{ peer.syncedHeaders < 0 ? '–' : (peer.syncedHeaders | number) }}
          </dd>
          <dt>Blocks in common</dt>
          <dd>
            {{ peer.syncedBlocks < 0 ? '–' : (peer.syncedBlocks | number) }}
          </dd>
          @if (more(); as more) {
            @if (more.inflight.length) {
              <dt>Fetching blocks</dt>
              <dd class="wrap">{{ more.inflight.join(', ') }}</dd>
            }
            <dt>Addresses</dt>
            <dd>
              @if (more.addrRelayEnabled) {
                {{ more.addrProcessed | number }} taken,
                {{ more.addrRateLimited | number }} refused
              } @else {
                Not relayed
              }
            </dd>
          }
        </dl>
      </section>
      @if (more(); as more) {
        <section>
          <h3>Connection</h3>
          <dl compact tuiList="s">
            @if (more.addrBind; as address) {
              <dt>This node's end</dt>
              <dd [appCopy]="address" [max]="24"></dd>
            }
            @if (more.addrLocal; as address) {
              <dt>It sees this node as</dt>
              <dd [appCopy]="address" [max]="24"></dd>
            }
            @if (more.mappedAs !== null) {
              <dt>Autonomous system</dt>
              <dd>AS{{ more.mappedAs }}</dd>
            }
            <dt>Clock offset</dt>
            <dd>{{ more.timeOffset > 0 ? '+' : '' }}{{ more.timeOffset }} s</dd>
            <dt>Permissions</dt>
            <dd class="wrap">{{ more.permissions.join(', ') || 'None' }}</dd>
          </dl>
        </section>
      }
      <section>
        <h3>Services</h3>
        <div tuiItemGroup>
          @for (service of peer.services; track service) {
            <span appearance="neutral" size="xxs" tuiChip>{{ service }}</span>
          }
        </div>
      </section>
    }
  `,
  styles: `
    app-tally {
      margin-block-start: 0.75rem;
    }
  `,
  host: { class: 'g-card' },
  imports: [
    Copy,
    DecimalPipe,
    DurationPipe,
    FeeRatePipe,
    NetworkLabel,
    SiPipe,
    Tally,
    TuiChip,
    TuiItemGroup,
    TuiList,
  ],
})
export class PeerCard {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  protected readonly now = inject(NOW)

  public readonly id = input.required<number>({ alias: 'peer' })

  protected readonly live = computed(() =>
    this.store.peers().find(({ id }) => id === this.id()),
  )

  protected readonly detail = resource({
    params: () => ({ id: this.id() }),
    loader: ({ params, abortSignal }) =>
      this.auth.guard(peerDetail(params.id, '', abortSignal), abortSignal),
  })

  protected readonly more = computed(() =>
    this.detail.hasValue() ? this.detail.value() : null,
  )

  protected readonly peer = computed(() => this.live() ?? this.more())

  protected readonly refresh = interval(10_000)
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.live() && this.detail.reload())
}
