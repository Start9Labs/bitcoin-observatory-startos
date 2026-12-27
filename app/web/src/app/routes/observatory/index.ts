import { DecimalPipe, NgTemplateOutlet } from '@angular/common'
import {
  Component,
  computed,
  inject,
  input,
  DOCUMENT,
  viewChild,
} from '@angular/core'
import { Router } from '@angular/router'
import { TuiButton, TuiHint, TuiNotification, TuiTitle } from '@taiga-ui/core'
import { TuiStatus } from '@taiga-ui/kit'

import { Panel } from '../../components/panel'
import { DurationPipe, SiPipe } from '../../pipes/format'
import { AuthService } from '../../services/auth.service'
import { FeedService } from '../../services/feed.service'
import { SelectionService } from '../../services/selection.service'
import { isPressing, isTyping } from '../../utils/typing'
import { Details } from './details'
import { Blocks } from './panels/blocks'
import { Chain } from './panels/chain'
import { Mempool } from './panels/mempool'
import { Node } from './panels/node'
import { Overview } from './panels/overview'
import { Peers } from './panels/peers'
import { Reachability } from './panels/reachability'
import { Scene } from './scene'
import { Search } from './search'
import { Sectors } from './sectors'

@Component({
  template: `
    <canvas
      #scene="scene"
      appScene
      [focus]="selection.pick()"
      [hover]="selection.pointed()"
      (hovered)="selection.hovered.set($event)"
      (picked)="selection.choose($event)"
    ></canvas>
    <ng-template #orbit>
      @if (scene.handle()) {
        <button
          appearance="glass"
          class="orbit"
          tuiIconButton
          type="button"
          [iconStart]="scene.orbiting() ? '@tui.pause' : '@tui.play'"
          [tuiHint]="
            scene.orbiting() ? 'Stop turning (Space)' : 'Turn slowly (Space)'
          "
          (click)="scene.toggleOrbit()"
        >
          {{ scene.orbiting() ? 'Pause' : 'Play' }}
        </button>
      }
    </ng-template>
    @if (cinema()) {
      <footer>
        @if (store.chain(); as chain) {
          <span tuiTitle="l" class="g-figure">
            {{ chain.blocks | number }}
            <span tuiSubtitle>Block height</span>
          </span>
        }
        @if (store.sinceBlock() !== null) {
          <span tuiTitle="l" class="g-figure">
            {{ store.sinceBlock()! | duration }}
            <span tuiSubtitle>Since last block</span>
          </span>
        }
        <span tuiTitle="l" class="g-figure">
          {{ store.peers().length }}
          <span tuiSubtitle>Peers</span>
        </span>
        @if (store.mempool(); as mempool) {
          <span tuiTitle="l" class="g-figure">
            {{ mempool.vbytes | si: 'vB' }}
            <span tuiSubtitle>Mempool</span>
          </span>
        }
        <div class="corner">
          <ng-container [ngTemplateOutlet]="orbit" />
          <button
            iconStart="@tui.minimize"
            tuiIconButton
            type="button"
            (click)="toggleCinema()"
          >
            Leave cinema mode
          </button>
        </div>
      </footer>
      @if (selection.selected()) {
        <aside appDetails class="details"></aside>
      }
    } @else {
      <main [class._plain]="scene.failed()">
        <header>
          <div>
            <h1>
              <button title="The whole picture" type="button" (click)="home()">
                <img alt="" src="logo.svg" />
                Bitcoin Observatory
              </button>
            </h1>
            <span [tuiStatus]="link().color">{{ link().label }}</span>
          </div>
          <div class="tools">
            <app-search />
          </div>
          <div>
            @if (store.chain(); as chain) {
              <b class="g-mono height">{{ chain.blocks | number }}</b>
            }
            @if (scene.handle()) {
              <button
                iconStart="@tui.maximize"
                title="Cinema mode (F)"
                tuiIconButton
                type="button"
                (click)="toggleCinema()"
              >
                Cinema mode
              </button>
            }
            <button
              iconStart="@tui.log-out"
              title="Log out"
              tuiIconButton
              type="button"
              (click)="auth.logout()"
            >
              Log out
            </button>
          </div>
        </header>

        <div class="centre">
          <nav appSectors></nav>
          @if (store.state(); as state) {
            @if (state.status !== 'ok') {
              <div
                size="m"
                tuiNotification
                [appearance]="state.status === 'error' ? 'warning' : 'info'"
              >
                <span tuiTitle>
                  {{
                    state.status === 'error'
                      ? 'Bitcoin is not answering'
                      : 'Bitcoin is starting'
                  }}
                  @if (state.statusMessage) {
                    <span tuiSubtitle>{{ state.statusMessage }}</span>
                  }
                </span>
              </div>
            }
          }
          <ng-container [ngTemplateOutlet]="orbit" />
        </div>

        <div class="start">
          <section appPanel="Overview" [ready]="!!store.chain()">
            <ng-template #content><app-overview /></ng-template>
          </section>
          <section appPanel="Mempool" [ready]="!!store.mempool()">
            @if (store.mempool(); as mempool) {
              {{ mempool.txCount | number }} tx
            }
            <ng-template #content><app-mempool /></ng-template>
          </section>
          <section appPanel="Node" [expanded]="false" [ready]="!!store.node()">
            @if (store.traffic(); as traffic) {
              ↓ {{ traffic.recvRate | si: 'B/s' }}
            }
            <ng-template #content><app-node /></ng-template>
          </section>
        </div>

        <div class="end">
          <section appPanel="Reachability" [ready]="!!store.network()">
            <ng-template #content><app-reachability /></ng-template>
          </section>
          <section appPanel="Chain" [ready]="!!store.chain()">
            @if (store.chain(); as chain) {
              {{ chain.sizeOnDisk | si: 'B' }}
            }
            <ng-template #content><app-chain /></ng-template>
          </section>
        </div>

        @if (selection.selected()) {
          <aside appDetails class="details"></aside>
        }

        <section
          appPanel="Blocks"
          class="blocks"
          [ready]="!!store.blocks().length"
        >
          <ng-template #content><app-blocks /></ng-template>
        </section>

        <section
          appPanel="Peers"
          class="peers"
          [expanded]="scene.failed()"
          [ready]="!!store.network()"
        >
          @if (store.network(); as network) {
            {{ network.connectionsIn }} in, {{ network.connectionsOut }} out
          }
          <ng-template #content><app-peers /></ng-template>
        </section>
      </main>
    }
  `,
  styles: `
    :host {
      display: block;
      block-size: 100%;
    }

    canvas {
      position: fixed;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      opacity: 0;
      transition: opacity 1.5s;

      &._ready {
        opacity: 1;
      }
    }

    main {
      position: relative;
      display: grid;
      grid-template:
        'header header header' auto
        'start centre end' 1fr
        'start blocks end' auto
        'peers peers peers' auto / clamp(18rem, 21vw, 22rem) minmax(0, 1fr)
        clamp(18rem, 21vw, 22rem);
      gap: 0.75rem;
      box-sizing: border-box;
      block-size: 100%;
      padding: 0.75rem;
      pointer-events: none;

      > header,
      [tuiCardLarge],
      [tuiNotification],
      .orbit {
        pointer-events: auto;
      }
    }

    main._plain {
      grid-template:
        'header header' max-content
        'centre centre' max-content
        'blocks blocks' max-content
        'start end' max-content
        'peers peers' max-content / 1fr 1fr;
      align-content: start;
      max-inline-size: 88rem;
      margin-inline: auto;
      overflow-y: auto;
      pointer-events: auto;

      .start,
      .end {
        min-block-size: auto;
        overflow: visible;
      }
    }

    header {
      grid-area: header;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 1rem;
      margin: -0.75rem -0.75rem -1.25rem;
      padding: 0.75rem 0.75rem 1.25rem;
      background: linear-gradient(var(--tui-background-base) 45%, transparent);
      font: var(--tui-typography-body-s);

      > div {
        display: flex;
        align-items: center;
        gap: 1rem;
      }

      > :last-child {
        grid-column: 3;
        justify-content: flex-end;
      }
    }

    h1 {
      margin: 0;
      font: var(--tui-typography-ui-m);
      font-weight: 600;

      button {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
    }

    img {
      block-size: 1.75rem;
    }

    .height {
      font-size: 1.125rem;
      color: var(--tui-background-accent-1);
    }

    .start,
    .end,
    .centre {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-block-size: 0;
      overflow-y: auto;
      scrollbar-width: none;
    }

    .start {
      grid-area: start;
    }

    .end {
      grid-area: end;
    }

    .centre {
      grid-area: centre;
      align-items: center;
    }

    .blocks {
      grid-area: blocks;
    }

    .peers {
      grid-area: peers;
    }

    .centre [tuiNotification] {
      background: var(--tui-background-elevation-3);
    }

    .centre .orbit {
      margin-block-start: auto;
      margin-inline-start: auto;
    }

    .details {
      position: fixed;
      inset: 3.75rem 0.75rem auto auto;
      z-index: 1;
      inline-size: 22rem;
      max-block-size: calc(100dvh - 12rem);
    }

    main:not(._plain) {
      .details {
        position: static;
        grid-area: end;
        align-self: start;
        inline-size: auto;
        max-block-size: 100%;
      }

      &:has(.details) {
        grid-template-columns:
          clamp(18rem, 21vw, 22rem) minmax(0, 1fr)
          clamp(21rem, 21vw, 22rem);

        .end {
          display: none;
        }
      }
    }

    footer {
      position: fixed;
      inset: auto 0 0;
      display: flex;
      align-items: end;
      gap: 3rem;
      padding: 4rem 2rem 2rem;
      background: linear-gradient(transparent, var(--tui-background-base));
      pointer-events: none;

      .corner {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        margin-inline-start: auto;
        pointer-events: auto;
      }
    }

    :host-context(tui-root._mobile) {
      main {
        display: flex;
        flex-direction: column;
        overflow-y: auto;
      }

      main:not(._plain) {
        .centre {
          min-block-size: 42vh;
        }

        .centre .orbit {
          margin-block-start: 0;
        }

        &:has(.details) .end {
          display: flex;
        }
      }

      .details.details,
      main:not(._plain) .details {
        position: fixed;
        inset: auto 0.75rem 0.75rem;
        inline-size: auto;
        max-block-size: 44dvh;
      }

      header {
        grid-template-columns: 1fr auto;

        .tools {
          grid-area: 2 / 1 / 3 / 3;
        }

        app-search {
          flex: 1;
          inline-size: auto;
        }

        .height {
          display: none;
        }

        > :last-child {
          grid-column: 2;
        }
      }

      main > *,
      .start,
      .end {
        flex-shrink: 0;
        overflow: visible;
      }

      footer {
        flex-wrap: wrap;
        gap: 1rem 2rem;
        padding: 4rem 1rem 1rem;
      }
    }
  `,
  host: {
    '(document:keydown.f)': 'isTyping($event) || toggleCinema()',
    '(document:keydown.escape)': 'escape($event)',
    '(document:keydown.space)': 'space($event)',
    '(document:fullscreenchange)': 'onFullscreen()',
  },
  providers: [FeedService, SelectionService],
  imports: [
    Blocks,
    Chain,
    NgTemplateOutlet,
    DecimalPipe,
    Details,
    DurationPipe,
    Mempool,
    Node,
    Overview,
    Panel,
    Peers,
    Reachability,
    Scene,
    Search,
    Sectors,
    SiPipe,
    TuiButton,
    TuiHint,
    TuiNotification,
    TuiStatus,
    TuiTitle,
  ],
})
export default class Observatory {
  private readonly router = inject(Router)
  private readonly document = inject(DOCUMENT)
  private readonly scene = viewChild.required(Scene)

  protected readonly store = inject(FeedService)
  protected readonly selection = inject(SelectionService)
  protected readonly auth = inject(AuthService)
  protected readonly isTyping = isTyping
  protected readonly links = {
    connecting: { label: 'Connecting', color: 'var(--tui-status-warning)' },
    ok: { label: 'Live', color: 'var(--tui-status-positive)' },
    error: { label: 'Node not answering', color: 'var(--tui-status-negative)' },
    lost: { label: 'Reconnecting', color: 'var(--tui-status-warning)' },
  }

  public readonly cinema = input('')

  protected readonly link = computed(() => this.links[this.store.link()])

  /** Going home before the card closes keeps the camera from first going back to where it was. */
  protected home() {
    this.scene().home()
    this.selection.select(null)
  }

  protected go(queryParams: Record<string, string | null>) {
    void this.router.navigate([], {
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    })
  }

  protected escape(event: Event) {
    if (isTyping(event)) return
    if (this.selection.selected()) this.selection.select(null)
    else if (this.cinema()) this.toggleCinema()
  }

  protected space(event: Event) {
    if (isTyping(event) || isPressing(event)) return
    event.preventDefault()
    this.scene().toggleOrbit()
  }

  protected toggleCinema() {
    if (this.cinema()) {
      if (this.document.fullscreenElement) void this.document.exitFullscreen()
    } else {
      this.document.documentElement.requestFullscreen?.().catch(() => {})
    }
    this.go({ cinema: this.cinema() ? null : '1' })
  }

  protected onFullscreen() {
    if (!this.document.fullscreenElement && this.cinema())
      this.go({ cinema: null })
  }
}
