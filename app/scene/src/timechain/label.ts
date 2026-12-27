import * as THREE from 'three'

/** CSS pixels: the canvas a label is drawn on, and its lines' type. */
const WIDTH = 240
const HEIGHT = 64
const SHARPNESS = 3
const TITLE = 20
const DETAIL = 15
const FONT = 'px system-ui, sans-serif'

export interface Caption {
  title: string
  detail?: string
}

/** One caption beside whatever the pointer is over: flat to the picture, in the ink of the sky's own label. */
export function createCaption() {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * SHARPNESS
  canvas.height = HEIGHT * SHARPNESS
  const pen = canvas.getContext('2d')!
  pen.scale(SHARPNESS, SHARPNESS)
  pen.fillStyle = '#fff'
  pen.textBaseline = 'alphabetic'
  const texture = new THREE.CanvasTexture(canvas)
  texture.premultiplyAlpha = true
  texture.generateMipmaps = false
  texture.minFilter = THREE.LinearFilter

  const uniforms = {
    uText: { value: texture },
    uInk: { value: 0 },
    /** Middle and half size, in clip space. */
    uBox: { value: new THREE.Vector4() },
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform vec4 uBox;
        varying vec2 vAt;
        void main() {
          vAt = uv;
          gl_Position = vec4(uBox.xy + position.xy * uBox.zw, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uText;
        uniform float uInk;
        varying vec2 vAt;
        void main() {
          vec4 text = texture2D(uText, vAt); // white letters over a black shadow
          gl_FragColor = vec4(vec3(1.0, 0.8, 0.55) * 0.5 * text.r, text.a) * uInk;
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  )
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 10

  let written: Caption | null = null
  /** Width in CSS pixels of the text as written. */
  let wide = 0
  const write = (caption: Caption) => {
    written = caption
    pen.clearRect(0, 0, WIDTH, HEIGHT)
    wide = 0
    const lines = caption.detail
      ? ([[caption.title, 500, TITLE, 27], [caption.detail, 400, DETAIL, 49]] as const)
      : ([[caption.title, 500, DETAIL + 1, 37]] as const)
    for (const [text, weight, size] of lines) {
      pen.font = `${weight} ${size}${FONT}`
      wide = Math.max(wide, pen.measureText(text).width)
    }
    // Only the blurred shadow of this plate lands on the canvas, which is what keeps the words legible over the chain.
    const away = 1000
    pen.shadowColor = 'rgb(0 0 0 / 0.8)'
    pen.shadowBlur = 9 * SHARPNESS
    pen.shadowOffsetX = away * SHARPNESS
    const [, , tall, first] = lines[0]
    pen.fillRect(6 - away, first - tall, wide + 8, lines[lines.length - 1][3] - first + tall + 5)
    pen.shadowColor = 'transparent'
    for (const [text, weight, size, y] of lines) {
      pen.font = `${weight} ${size}${FONT}`
      pen.fillText(text, 10, y)
    }
    texture.needsUpdate = true
  }

  return {
    mesh,
    /** Between `left` and `right`, the CSS pixels the thing covers at height `y`, or over it where neither side has room. */
    update(
      caption: Caption | null,
      at: { left: number; right: number; y: number } | null,
      { width, height, dt, reducedMotion }: { width: number; height: number; dt: number; reducedMotion: boolean },
    ) {
      const ink = uniforms.uInk
      const same = () => caption?.title === written?.title && caption?.detail === written?.detail
      // From one block to the next the words change in place; a different sort of caption waits for the last to fade.
      if (caption && at && !same() && (ink.value < 0.05 || (!caption.detail && !written?.detail))) write(caption)
      const wanted = caption && at && same() ? 1 : 0
      ink.value += (wanted - ink.value) * (reducedMotion ? 1 : 1 - Math.exp(-dt * 14))
      mesh.visible = ink.value > 0.01
      if (!wanted || !at) return
      // Clear of the dashboard's side panels on a wide screen.
      const margin = width > height ? 0.22 * width : 6
      const x =
        at.right + wide < width - margin ? at.right
        : at.left - wide > margin ? at.left - wide
        : THREE.MathUtils.clamp((at.left + at.right - wide) / 2, margin, width - margin - wide)
      uniforms.uBox.value.set(
        ((x - 10 + WIDTH / 2) / width) * 2 - 1,
        1 - (at.y / height) * 2,
        WIDTH / width,
        HEIGHT / height,
      )
    },
    dispose() {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
      texture.dispose()
    },
  }
}
