import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useMarquee } from './useMarquee';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function domRect(box: Box): DOMRect {
  return {
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box,
  } as DOMRect;
}

/** 造一个容器：子元素带 data-entry-path 并按给定文档坐标返回矩形。 */
function makeContainer(boxes: Record<string, Box>): HTMLElement {
  const container = document.createElement('div');
  for (const [path, box] of Object.entries(boxes)) {
    const item = document.createElement('div');
    item.dataset.entryPath = path;
    item.getBoundingClientRect = () => domRect(box);
    container.append(item);
  }
  document.body.append(container);
  return container;
}

function downEvent(
  target: Element,
  point: { x: number; y: number },
  modifiers: { ctrl?: boolean; shift?: boolean; pointerType?: string } = {},
): ReactPointerEvent<HTMLElement> {
  return {
    button: 0,
    pointerId: 1,
    pointerType: modifiers.pointerType ?? 'mouse',
    target,
    clientX: point.x,
    clientY: point.y,
    ctrlKey: Boolean(modifiers.ctrl),
    metaKey: false,
    shiftKey: Boolean(modifiers.shift),
  } as unknown as ReactPointerEvent<HTMLElement>;
}

function move(clientX: number, clientY: number): void {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
  });
}

function up(): void {
  act(() => {
    window.dispatchEvent(new MouseEvent('pointerup'));
  });
}

const BOXES: Record<string, Box> = {
  a: { left: 10, top: 10, width: 40, height: 40 },
  b: { left: 60, top: 10, width: 40, height: 40 },
  c: { left: 400, top: 400, width: 40, height: 40 },
};

function setup(options: { enabled?: boolean; selected?: string[] } = {}) {
  const container = makeContainer(BOXES);
  const onSelect = vi.fn();
  const onClear = vi.fn();
  const selected = new Set(options.selected ?? []);
  const hook = renderHook(() =>
    useMarquee({
      enabled: options.enabled ?? true,
      containerRef: { current: container },
      selected,
      onSelect,
      onClear,
    }),
  );
  return { container, hook, onSelect, onClear };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('useMarquee', () => {
  it('空白处拖拽命中矩形覆盖的条目，松手后覆盖层消失且不清空选择', () => {
    const { container, hook, onSelect, onClear } = setup();

    act(() => hook.result.current.onPointerDown(downEvent(container, { x: 0, y: 0 })));
    move(120, 120);

    expect(hook.result.current.active).toBe(true);
    expect(hook.result.current.rect).toEqual({ left: 0, top: 0, width: 120, height: 120 });
    expect(onSelect).toHaveBeenLastCalledWith(['a', 'b']);

    up();
    expect(hook.result.current.rect).toBeNull();
    expect(hook.result.current.active).toBe(false);
    expect(onClear).not.toHaveBeenCalled();
  });

  it('拖回来时多余条目退出选择（整体替换而不是累积）', () => {
    const { container, hook, onSelect } = setup();

    act(() => hook.result.current.onPointerDown(downEvent(container, { x: 0, y: 0 })));
    move(120, 120);
    expect(onSelect).toHaveBeenLastCalledWith(['a', 'b']);

    move(55, 60);
    expect(onSelect).toHaveBeenLastCalledWith(['a']);
    up();
  });

  it('按住 Ctrl 时以已选项为基数做并集', () => {
    const { container, hook, onSelect } = setup({ selected: ['c'] });

    act(() => hook.result.current.onPointerDown(downEvent(container, { x: 0, y: 0 }, { ctrl: true })));
    move(120, 120);

    expect(onSelect).toHaveBeenLastCalledWith(['c', 'a', 'b']);
    up();
  });

  it('位移不足阈值按空白单击处理：调用 onClear 且不产生覆盖层', () => {
    const { container, hook, onSelect, onClear } = setup({ selected: ['a'] });

    act(() => hook.result.current.onPointerDown(downEvent(container, { x: 130, y: 130 })));
    move(132, 131);
    expect(hook.result.current.rect).toBeNull();
    up();

    expect(onSelect).not.toHaveBeenCalled();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('从条目上按下不启动框选（条目自身的点击/长按不受影响）', () => {
    const { container, hook, onSelect } = setup();
    const item = container.querySelector('[data-entry-path]');
    expect(item).not.toBeNull();

    act(() => hook.result.current.onPointerDown(downEvent(item!, { x: 20, y: 20 })));
    move(300, 300);

    expect(hook.result.current.active).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('触屏与无管理权限时不启动', () => {
    const touch = setup();
    act(() => touch.hook.result.current.onPointerDown(downEvent(touch.container, { x: 0, y: 0 }, { pointerType: 'touch' })));
    move(200, 200);
    expect(touch.hook.result.current.active).toBe(false);
    up();

    const disabled = setup({ enabled: false });
    act(() => disabled.hook.result.current.onPointerDown(downEvent(disabled.container, { x: 0, y: 0 })));
    move(200, 200);
    expect(disabled.hook.result.current.active).toBe(false);
    expect(disabled.onSelect).not.toHaveBeenCalled();
  });
});
