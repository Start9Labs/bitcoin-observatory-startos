import { Component, computed, inject, input, resource } from '@angular/core'
import { TuiLink, TuiLoader } from '@taiga-ui/core'
import { TuiChip } from '@taiga-ui/kit'
import { TuiItemGroup, TuiList } from '@taiga-ui/layout'

import { Copy } from '../../../components/copy'
import { NetworkLabel } from '../../../components/network'
import { DurationPipe } from '../../../pipes/format'
import { AuthService } from '../../../services/auth.service'
import { FeedService, NOW } from '../../../services/feed.service'
import { SelectionService } from '../../../services/selection.service'

@Component({
  selector: 'app-network-address-card',
  template: `
    @if (address.error()) {
      <p class="g-secondary">The node no longer lists this address</p>
    } @else if (address.value(); as known) {
      <dl compact tuiList="s">
        <dt>Address</dt>
        <dd [appCopy]="known.address" [max]="24"></dd>
        <dt>Port</dt>
        <dd>{{ known.port || 'None' }}</dd>
        <dt>Network</dt>
        <dd><span [appNetwork]="known.network"></span></dd>
        <dt>Last seen</dt>
        <dd>{{ now() - known.lastSeen | duration }} ago</dd>
        <dt>Connected now</dt>
        <dd>
          @for (peer of peers(); track peer.id) {
            <button
              tuiLink
              type="button"
              (click)="selection.follow({ kind: 'peer', id: peer.id })"
            >
              Yes, {{ peer.inbound ? 'inbound' : 'outbound' }}
            </button>
          } @empty {
            No
          }
        </dd>
      </dl>
      <section>
        <h3>Services</h3>
        <div tuiItemGroup>
          @for (service of known.services; track service) {
            <span appearance="neutral" size="xxs" tuiChip>{{ service }}</span>
          } @empty {
            <p class="g-secondary">None</p>
          }
        </div>
      </section>
    } @else {
      <tui-loader />
    }
  `,
  host: { class: 'g-card' },
  imports: [
    Copy,
    DurationPipe,
    NetworkLabel,
    TuiChip,
    TuiItemGroup,
    TuiLink,
    TuiList,
    TuiLoader,
  ],
})
export class NetworkAddressCard {
  private readonly auth = inject(AuthService)
  private readonly store = inject(FeedService)

  protected readonly selection = inject(SelectionService)
  protected readonly now = inject(NOW)

  public readonly index = input.required<number>()

  protected readonly address = resource({
    params: () => ({ index: this.index() }),
    loader: ({ params, abortSignal }) =>
      this.auth.guard(this.store.feed.addr(params.index), abortSignal),
  })

  /** An inbound peer connects from a port of its own, so the port does not count. */
  protected readonly peers = computed(() => {
    const known = this.address.hasValue() ? this.address.value() : null
    return this.store
      .peers()
      .filter(
        ({ addr }) =>
          addr.replace(/:\d+$/, '').replace(/[[\]]/g, '') === known?.address,
      )
  })
}
