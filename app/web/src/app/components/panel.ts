import { NgTemplateOutlet } from '@angular/common'
import {
  Component,
  contentChild,
  inject,
  input,
  linkedSignal,
  TemplateRef,
} from '@angular/core'
import { WA_LOCAL_STORAGE } from '@ng-web-apis/common'
import { TuiItem } from '@taiga-ui/cdk'
import { TuiExpand, TuiIcon, TuiTitle } from '@taiga-ui/core'
import { TuiChevron } from '@taiga-ui/kit'
import { TuiCardLarge } from '@taiga-ui/layout'

@Component({
  selector: 'section[appPanel]',
  template: `
    <h2>
      <button type="button" [attr.aria-expanded]="open()" (click)="toggle()">
        <span tuiTitle>{{ label() }}</span>
        <ng-content />
        <tui-icon [tuiChevron]="open()" />
      </button>
    </h2>
    <tui-expand [expanded]="open()">
      <ng-container *tuiItem>
        @if (ready()) {
          <ng-container [ngTemplateOutlet]="content()" />
        } @else {
          <p class="g-secondary">Waiting for the node</p>
        }
      </ng-container>
    </tui-expand>
  `,
  styles: `
    :host[data-space][data-space] {
      --t-space: 0;
      flex-shrink: 0;
    }

    h2 {
      margin: 0;
      font: inherit;
      transition: margin var(--tui-duration);

      &:has([aria-expanded='true']) {
        margin-block-end: 0.75rem;
      }
    }

    button {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      inline-size: 100%;
      padding: 0;
      border: 0;
      background: none;
      color: var(--tui-text-secondary);
      font: var(--tui-typography-body-s);
      text-align: start;
      cursor: pointer;

      &:hover {
        color: var(--tui-text-primary);
      }

      tui-icon {
        font-size: 1rem;
      }
    }

    [tuiTitle] {
      flex: 1;
      font: var(--tui-typography-ui-s);
      font-weight: 600;
      color: var(--tui-text-primary);
    }

    tui-expand {
      grid-template-columns: minmax(0, 1fr);
    }

    p {
      margin: 0;
    }
  `,
  hostDirectives: [TuiCardLarge],
  imports: [
    NgTemplateOutlet,
    TuiChevron,
    TuiExpand,
    TuiIcon,
    TuiItem,
    TuiTitle,
  ],
})
export class Panel {
  private readonly storage = inject(WA_LOCAL_STORAGE)

  protected readonly content =
    contentChild.required<TemplateRef<void>>('content')

  public readonly label = input.required<string>({ alias: 'appPanel' })
  public readonly ready = input(true)
  public readonly expanded = input(true)

  protected readonly open = linkedSignal(
    () =>
      (this.storage?.getItem(this.key) ?? String(this.expanded())) === 'true',
  )

  protected toggle() {
    this.open.update(open => !open)
    this.storage?.setItem(this.key, String(this.open()))
  }

  private get key() {
    return `observatory/${this.label()}`
  }
}
