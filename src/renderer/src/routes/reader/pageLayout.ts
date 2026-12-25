import type { ReaderFit } from '@/stores/reader'

type Size = { width: number; height: number }

/** 先交换旋转后的长宽，再分配版面。相邻页等高、共用缩放倍率，原始模式保留像素尺寸。 */
export function pageLayout(
  sizes: Size[],
  viewport: Size,
  fit: ReaderFit,
  rotation: number,
  zoom: number
) {
  const swap = rotation % 180 !== 0
  const oriented = sizes.map(({ width, height }) =>
    swap ? { width: height, height: width } : { width, height }
  )
  const totalRatio = oriented.reduce((sum, size) => sum + size.width / size.height, 0)
  const byWidth = viewport.width / totalRatio
  const height = fit === 'width' ? byWidth : Math.min(viewport.height, byWidth)
  return oriented.map((size) => {
    const scale = (fit === 'original' ? 1 : height / size.height) * zoom
    const width = size.width * scale
    const h = size.height * scale
    return { width, height: h, imageWidth: swap ? h : width, imageHeight: swap ? width : h }
  })
}
