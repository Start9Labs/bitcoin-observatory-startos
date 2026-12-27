import { connectFeed, type Layer, type Pick, type StreamEvents } from './index'
import { createCore } from './core/core'
import type { Pose } from './core/rig'
import { createTimechainLayer } from './timechain'

/**
 * Query parameters:
 *   still    nosky
 *   pose=y:-20,distance:40   camera pose fields (core/rig.ts) over home
 *   focus=block:500000       flies to block:<height>, blocks:<height>,<height>…, peer:<id>, address:<index>, stale:<hash>, network:<name>, era:<number>, mempool or node, once it can be found
 *   hover=era:2              lights the same, as a control outside the scene does
 *   panels                   shades where the dashboard's panels lie
 *   follow                   focuses what is clicked, as the dashboard does
 *   event=2.4                fires a synthetic block once `ready` seconds have run, then stops the clock 2.4 s in
 *   ready=6                  scene seconds before the event
 *   step=100                 scene milliseconds per drawn frame, whatever the real time taken
 */
const params = new URLSearchParams(location.search)
const step = Number(params.get('step') ?? (params.has('event') ? 50 : 0))
const ready = Number(params.get('ready') ?? 6)
const stopAt = params.has('event') ? ready + Number(params.get('event')) : Infinity

const real = connectFeed()
const blockListeners = new Set<(event: StreamEvents['block']) => void>()
const feed = Object.create(real, {
  on: {
    value: (name: keyof StreamEvents, listener: (data: any) => void) => {
      if (name !== 'block') return real.on(name, listener)
      blockListeners.add(listener)
      const off = params.has('event') ? () => {} : real.on('block', listener)
      return () => (blockListeners.delete(listener), off())
    },
  },
}) as typeof real

const fire = (txCount = 3800) => {
  const [last] = real.state!.blocks
  const block = {
    ...last,
    height: last.height + 1,
    time: last.time + 900,
    txCount,
    receivedAtMs: Date.now(),
  }
  const from = real.state!.peers.find((p) => !p.inbound)
  for (const listener of blockListeners)
    listener({
      block,
      deliveredBy: from?.id ?? null,
      mempoolTxBefore: 138_000,
      mempoolTxAfter: 138_000 - txCount,
    })
}

if (step) {
  const raf = window.requestAnimationFrame.bind(window)
  let clock = 1
  let fired = false
  window.requestAnimationFrame = (callback) =>
    raf(() => {
      const seconds = clock / 1000
      if (!fired && seconds >= ready && params.has('event')) {
        fired = true
        fire()
      }
      if (seconds < stopAt) clock += step
      else document.title = 'stopped'
      callback(clock)
    })
}

const layers: Layer[] = [
  createTimechainLayer(),
  { init: (ctx) => void Object.assign(window, { ctx }), update: () => {}, dispose: () => {} },
]
if (!params.has('nosky')) layers.unshift((await import('./sky')).createSkyLayer())
const scene = createCore(document.querySelector('canvas')!, feed, layers, {
  reducedMotion: params.has('still'),
  adaptive: params.has('adaptive'),
})
if (params.has('pose')) {
  scene.setOrbit(false)
  scene.rig.place(
    Object.fromEntries(
      params
        .get('pose')!
        .split(',')
        .map((field) => field.split(':'))
        .map(([key, value]) => [key, Number(value)]),
    ) as Partial<Pose>,
  )
}
const parse = (text: string) => {
  const [kind, id] = text.split(':')
  const key = { block: 'height', peer: 'id', address: 'index', network: 'network', era: 'era', stale: 'hash' }[kind]
  return (kind === 'blocks' ? { kind, heights: id.split(',').map(Number) }
    : key ? { kind, [key]: kind === 'network' || kind === 'stale' ? id : Number(id) }
    : { kind }) as Pick
}
if (params.has('focus')) {
  const pick = parse(params.get('focus')!)
  const timer = setInterval(() => scene.focus(pick) && clearInterval(timer), 100)
}
if (params.has('hover')) scene.hover(parse(params.get('hover')!))
if (params.has('panels'))
  for (const box of innerWidth > innerHeight
    ? ['0 auto 0 0;width:350px', '0 0 0 auto;width:350px']
    : ['0 0 auto;height:112px', '56% 0 0'])
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div style="position:fixed;pointer-events:none;background:#89a3;inset:${box}"></div>`,
    )
scene.onOrbit((on) => console.log('orbit', on))
scene.onHover((pick) => console.log('hover', JSON.stringify(pick)))
scene.onPick((pick) => {
  console.log('pick', JSON.stringify(pick))
  if (params.has('follow')) scene.focus(pick)
})
/** `ctx`, the frame context, is there too. */
Object.assign(window, { scene, feed, fire })
