import { describe, expect, it } from 'vitest'
import { pageLayout } from './pageLayout'

const viewport = { width: 960, height: 640 }
const portrait = { width: 800, height: 1200 }
describe('阅读器页面布局', () => {
  it.each([0, 90, 180, 270])('双页旋转 %i 度后完整放进视口', (angle) => {
    const [a, b] = pageLayout([portrait, portrait], viewport, 'height', angle, 1)
    expect(a.width + b.width).toBeLessThanOrEqual(viewport.width)
    expect(a.height).toBeLessThanOrEqual(viewport.height)
    expect(a.height).toBe(b.height)
    expect(a.imageWidth / a.imageHeight).toBeCloseTo(2 / 3)
    expect(a.width).toBe(angle % 180 ? a.imageHeight : a.imageWidth)
  })
  it('不同尺寸的双页适宽等高，缩放作用在整体', () => {
    const pair = pageLayout([portrait, { width: 600, height: 1100 }], viewport, 'width', 90, 1.5)
    expect(pair[0].height).toBeCloseTo(pair[1].height)
    expect(pair[0].width + pair[1].width).toBeCloseTo(1440)
  })
  it('原始模式旋转后的画布包含全部像素', () => {
    expect(pageLayout([portrait], viewport, 'original', 270, 1)[0]).toEqual({
      width: 1200,
      height: 800,
      imageWidth: 800,
      imageHeight: 1200
    })
  })
})
