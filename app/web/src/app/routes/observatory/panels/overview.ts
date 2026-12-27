import { DecimalPipe } from '@angular/common'
import { Component, inject } from '@angular/core'
import { TuiNotification, TuiTitle } from '@taiga-ui/core'
import { TuiProgress } from '@taiga-ui/kit'
import { TuiList } from '@taiga-ui/layout'

import { DurationPipe } from '../../../pipes/format'
import { FeedService } from '../../../services/feed.service'

@Component({
  selector: 'app-overview',
  template: `
    @if (store.chain(); as chain) {
      <div class="figures">
        <span tuiTitle="m" class="g-figure">
          {{ chain.blocks | number }}
          <span tuiSubtitle>Block height</span>
        </span>
        <span tuiTitle="m" class="g-figure">
          {{ store.sinceBlock() ?? 0 | duration }}
          <span tuiSubtitle>Since last block</span>
        </span>
      </div>
      @if (chain.initialBlockDownload) {
        <label tuiTitle="s">
          <span class="g-between">
            Verifying the chain
            <b class="g-mono">
              {{ chain.verificationProgress * 100 | number: '1.2-2' }}%
            </b>
          </span>
          <progress
            tuiProgressBar
            size="xs"
            [value]="chain.verificationProgress"
          ></progress>
        </label>
        <dl compact tuiList="s">
          <dt>Blocks</dt>
          <dd>{{ chain.blocks | number }}</dd>
          <dt>Headers</dt>
          <dd>{{ chain.headers | number }}</dd>
        </dl>
      }
      @if (chain.backgroundValidation; as background) {
        <label tuiTitle="s">
          <span class="g-between">
            Validating history
            <b class="g-mono">
              {{
                (background.blocks / background.snapshotHeight) * 100
                  | number: '1.1-1'
              }}%
            </b>
          </span>
          <progress
            tuiProgressBar
            size="xs"
            [max]="background.snapshotHeight"
            [value]="background.blocks"
          ></progress>
        </label>
      }
      <dl compact tuiList="s">
        <dt>Sync</dt>
        <dd>
          @if (chain.initialBlockDownload) {
            Syncing
          } @else if (chain.backgroundValidation) {
            At tip, validating history
          } @else {
            <span class="g-positive">Synced</span>
          }
        </dd>
        @for (index of chain.indexes; track index.name) {
          <dt>{{ names[index.name] || index.name }}</dt>
          <dd>
            @if (index.synced) {
              <span class="g-positive">Synced</span>
            } @else {
              {{ index.height | number }} / {{ chain.blocks | number }}
            }
          </dd>
        }
      </dl>
      @for (warning of chain.warnings; track warning) {
        <div appearance="warning" size="s" tuiNotification>{{ warning }}</div>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }

    .figures {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
  `,
  imports: [
    DecimalPipe,
    DurationPipe,
    TuiList,
    TuiNotification,
    TuiProgress,
    TuiTitle,
  ],
})
export class Overview {
  protected readonly store = inject(FeedService)
  protected readonly names: Record<string, string> = {
    txindex: 'Transaction index',
    'basic block filter index': 'Block filter index',
    coinstatsindex: 'Coin stats index',
    txospenderindex: 'Spender index',
  }
}
