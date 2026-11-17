/**
 * 框选几何：矩形归一化与相交判定。
 *
 * 坐标一律用「文档坐标」（clientX/clientY + 当前滚动量），因此拖拽过程中页面滚动时
 * 矩形仍锚在内容上，而不是跟着视口漂移。这两个函数是纯函数，不读 DOM，
 * 供 useMarquee 与单测共用。
 */

export interface MarqueePoint {
  /** 文档横坐标（px）。 */
  x: number;
  /** 文档纵坐标（px）。 */
  y: number;
}

export interface MarqueeRect {
  /** 文档坐标下的左上角横坐标（px）。 */
  left: number;
  /** 文档坐标下的左上角纵坐标（px）。 */
  top: number;
  /** 宽度（px，恒为非负）。 */
  width: number;
  /** 高度（px，恒为非负）。 */
  height: number;
}

/** 超过这个位移才算「拖拽」，否则按空白单击处理（与系统文件管理器的抖动容差同量级）。 */
export const MARQUEE_MIN_DRAG = 4;

/** 把「起点 + 当前点」整理成左上角为起点的正矩形，允许向任意方向拖。 */
export function marqueeRect(origin: MarqueePoint, current: MarqueePoint): MarqueeRect {
  return {
    left: Math.min(origin.x, current.x),
    top: Math.min(origin.y, current.y),
    width: Math.abs(current.x - origin.x),
    height: Math.abs(current.y - origin.y),
  };
}

/**
 * 两个矩形是否相交。半开区间语义：仅贴边（交集宽或高为 0）不算命中，
 * 避免框选边界擦过条目时误选；真正覆盖到一像素即命中。
 */
export function rectsIntersect(a: MarqueeRect, b: MarqueeRect): boolean {
  return (
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

/** 位移是否已超过拖拽阈值（任一方向）。 */
export function exceedsDragThreshold(
  origin: MarqueePoint,
  current: MarqueePoint,
  threshold = MARQUEE_MIN_DRAG,
): boolean {
  return Math.abs(current.x - origin.x) >= threshold || Math.abs(current.y - origin.y) >= threshold;
}
