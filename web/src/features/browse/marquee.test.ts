import { describe, expect, it } from 'vitest';
import { exceedsDragThreshold, marqueeRect, rectsIntersect } from './marquee';

describe('marquee 几何', () => {
  it('从右下往左上拖也得到正矩形', () => {
    expect(marqueeRect({ x: 100, y: 80 }, { x: 40, y: 20 })).toEqual({
      left: 40,
      top: 20,
      width: 60,
      height: 60,
    });
  });

  it('零位移得到零尺寸矩形（尚无拖拽）', () => {
    const rect = marqueeRect({ x: 10, y: 10 }, { x: 10, y: 10 });
    expect(rect.width).toBe(0);
    expect(rect.height).toBe(0);
  });

  it('相交判定按半开区间：仅贴边不算命中，覆盖一像素即命中', () => {
    const target = { left: 100, top: 100, width: 50, height: 50 };
    expect(rectsIntersect({ left: 0, top: 0, width: 100, height: 200 }, target)).toBe(false);
    expect(rectsIntersect({ left: 0, top: 0, width: 101, height: 200 }, target)).toBe(true);
    // 完全包住
    expect(rectsIntersect({ left: 0, top: 0, width: 400, height: 400 }, target)).toBe(true);
    // 只碰到上边线
    expect(rectsIntersect({ left: 100, top: 50, width: 50, height: 50 }, target)).toBe(false);
  });

  it('拖拽阈值按任一方向判断', () => {
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(false);
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(true);
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 0, y: -9 })).toBe(true);
  });
});
