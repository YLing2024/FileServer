import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MouseEvent } from 'react';
import type { BrowseEntry } from './types';
import { useSelection } from './useSelection';

function entry(name: string): BrowseEntry {
  return {
    name,
    fullPath: name,
    is_dir: false,
    size: 1,
    mtime: 1,
    ext: '',
    kind: 'other',
  };
}

function mouse(
  detail: number,
  modifiers: { ctrl?: boolean; shift?: boolean } = {},
): MouseEvent<HTMLElement> {
  return {
    detail,
    ctrlKey: Boolean(modifiers.ctrl),
    metaKey: false,
    shiftKey: Boolean(modifiers.shift),
  } as unknown as MouseEvent<HTMLElement>;
}

/** 模拟触屏设备（pointer: coarse）；默认 setup 里 matchMedia 恒为 false。 */
function stubCoarsePointer(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: true,
      media: '(pointer: coarse)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe('useSelection', () => {
  // 只读会话没有独立的开关：选择是视图状态，默认就应该可用。
  it('单击只选中、Ctrl 增减、Shift 连选、全选与清空', () => {
    const entries = [entry('a'), entry('b'), entry('c')];
    const { result } = renderHook(() => useSelection(entries, ''));

    act(() => {
      expect(result.current.handleClick(entries[0]!, mouse(1))).toBe('select');
    });
    expect([...result.current.selected]).toEqual(['a']);

    act(() => {
      expect(result.current.handleClick(entries[1]!, mouse(1, { ctrl: true }))).toBe('select');
    });
    expect([...result.current.selected].sort()).toEqual(['a', 'b']);

    act(() => {
      expect(result.current.handleClick(entries[0]!, mouse(1, { ctrl: true }))).toBe('select');
    });
    expect([...result.current.selected]).toEqual(['b']);

    act(() => {
      expect(result.current.handleClick(entries[2]!, mouse(1, { shift: true }))).toBe('select');
    });
    // 锚点是上一步 Ctrl 点击的 a（toggle 也会更新锚点），区间 a..c 与已选并集。
    expect([...result.current.selected].sort()).toEqual(['a', 'b', 'c']);

    act(() => result.current.clear());
    expect(result.current.count).toBe(0);

    act(() => result.current.selectAll());
    expect([...result.current.selected].sort()).toEqual(['a', 'b', 'c']);

    act(() => result.current.clear());
    expect(result.current.count).toBe(0);
  });

  it('双击返回 open，并把选择收敛到双击项', () => {
    const entries = [entry('a'), entry('b')];
    const { result } = renderHook(() => useSelection(entries, ''));

    act(() => {
      result.current.handleClick(entries[0]!, mouse(1, { ctrl: true }));
      result.current.handleClick(entries[1]!, mouse(1, { ctrl: true }));
    });
    expect(result.current.count).toBe(2);

    act(() => {
      expect(result.current.handleDoubleClick(entries[1]!)).toBe('open');
    });
    expect([...result.current.selected]).toEqual(['b']);
  });

  it('键盘激活（detail=0）返回 open，不进入选择模式', () => {
    const entries = [entry('a')];
    const { result } = renderHook(() => useSelection(entries, ''));
    act(() => {
      expect(result.current.handleClick(entries[0]!, mouse(0))).toBe('open');
    });
    expect(result.current.count).toBe(0);
  });

  it('触屏保持旧语义：无选择时轻点打开，进入选择后轻点切换', () => {
    stubCoarsePointer();
    const entries = [entry('a'), entry('b')];
    const { result } = renderHook(() => useSelection(entries, ''));

    act(() => {
      expect(result.current.handleClick(entries[0]!, mouse(1))).toBe('open');
    });
    expect(result.current.count).toBe(0);

    act(() => result.current.setOnly('a'));
    act(() => {
      expect(result.current.handleClick(entries[1]!, mouse(1))).toBe('select');
    });
    expect([...result.current.selected].sort()).toEqual(['a', 'b']);

    act(() => {
      expect(result.current.handleDoubleClick(entries[0]!)).toBe('none');
    });
  });
});
