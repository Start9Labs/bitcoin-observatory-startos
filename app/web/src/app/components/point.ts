import { DestroyRef, Directive, inject, input } from '@angular/core'
import type { Pick } from '@observatory/scene/contract'

import { SelectionService } from '../services/selection.service'

/** Lights a thing in the scene while the pointer or the keyboard is on the control that stands for it. */
@Directive({
  selector: '[appPoint]',
  host: {
    '(pointerenter)': 'enter($event)',
    '(pointerleave)': 'leave()',
    '(focusin)': 'focus($event)',
    '(focusout)': 'leave()',
  },
})
export class Point {
  private readonly selection = inject(SelectionService)

  public readonly pick = input.required<Pick>({ alias: 'appPoint' })

  constructor() {
    inject(DestroyRef).onDestroy(() => this.leave())
  }

  protected enter({ pointerType }: PointerEvent) {
    if (pointerType !== 'touch') this.selection.pointed.set(this.pick())
  }

  /** A click focuses its control too, which is not pointing at it. */
  protected focus({ target }: FocusEvent) {
    if ((target as Element).matches(':focus-visible'))
      this.selection.pointed.set(this.pick())
  }

  protected leave() {
    if (this.selection.pointed() === this.pick())
      this.selection.pointed.set(null)
  }
}
