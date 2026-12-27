import { DecimalPipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiList } from '@taiga-ui/layout'

import { SiPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'
import { Node } from '../panels/node'
import { Reachability } from '../panels/reachability'

@Component({
  selector: 'app-node-card',
  template: `
    @if (store.chain(); as chain) {
      <dl compact tuiList="s">
        <dt>Block height</dt>
        <dd>{{ chain.blocks | number }}</dd>
        @if (store.network(); as network) {
          <dt>Peers</dt>
          <dd>
            {{ network.connectionsIn }} in, {{ network.connectionsOut }} out
          </dd>
        }
        @if (store.mempool(); as mempool) {
          <dt>Mempool</dt>
          <dd>
            {{ mempool.txCount | number }} tx, {{ mempool.vbytes | si: 'vB' }}
          </dd>
        }
      </dl>
    }
    <app-node />
    <section>
      <h3>Reachability</h3>
      <app-reachability />
    </section>
  `,
  host: { class: 'g-card' },
  imports: [DecimalPipe, Node, Reachability, SiPipe, TuiList],
})
export class NodeCard {
  protected readonly store = inject(FeedService)
}
