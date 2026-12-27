import { Component, inject } from '@angular/core'
import { TuiChip } from '@taiga-ui/kit'
import { TuiItemGroup, TuiList } from '@taiga-ui/layout'

import { Sparkline } from '../../../components/sparkline'
import { DurationPipe, SiPipe } from '../../../pipes/format'
import { FeedService, NOW } from '../../../services/feed.service'

@Component({
  selector: 'app-node',
  template: `
    @if (store.node(); as node) {
      <dl compact tuiList="s">
        <dt>Version</dt>
        <dd>{{ node.subversion }}</dd>
        <dt>Uptime</dt>
        <dd>{{ now() - node.startedAt | duration }}</dd>
        @if (store.indexer(); as indexer) {
          <dt>Address lookup</dt>
          <dd>{{ indexer }}</dd>
        }
        <dt>Locked memory</dt>
        <dd>
          {{ node.memory.used | si: 'B' }} / {{ node.memory.total | si: 'B' }}
        </dd>
        @if (store.traffic(); as traffic) {
          <dt>Received</dt>
          <dd>{{ traffic.totalRecv | si: 'B' }}</dd>
          <dt>Sent</dt>
          <dd>{{ traffic.totalSent | si: 'B' }}</dd>
          <dt>Traffic now</dt>
          <dd>
            ↓ {{ traffic.recvRate | si: 'B/s' }} ↑
            {{ traffic.sendRate | si: 'B/s' }}
          </dd>
        }
      </dl>
      @if (store.history(); as history) {
        @if (history.t.length > 1) {
          <app-sparkline
            aria-label="Traffic over the last 24 hours, received and sent"
            [series]="[
              {
                values: history.recvRate,
                color: 'var(--tui-background-accent-1)',
              },
              { values: history.sendRate, color: 'var(--tui-text-secondary)' },
            ]"
            [xs]="history.t"
          >
            <ng-template let-at>
              <span class="recv">↓</span>
              {{ history.recvRate[at] | si: 'B/s' }} ↑
              {{ history.sendRate[at] | si: 'B/s' }}
            </ng-template>
          </app-sparkline>
        }
      }
      <div tuiItemGroup>
        @for (service of node.services; track service) {
          <span appearance="neutral" size="xxs" tuiChip>{{ service }}</span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }

    .recv {
      color: var(--tui-background-accent-1);
    }
  `,
  imports: [DurationPipe, SiPipe, Sparkline, TuiChip, TuiItemGroup, TuiList],
})
export class Node {
  protected readonly store = inject(FeedService)
  protected readonly now = inject(NOW)
}
