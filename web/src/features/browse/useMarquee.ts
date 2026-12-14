/**
 * 框选（rubber-band 选择）：在空白处按下并拖出矩形，矩形覆盖到的条目实时进入选择。
 *
 * 交互约定（对齐桌面文件管理器）：
 * - 只在鼠标/触控笔左键下生效；触屏继续走长按选择，避免和滚动抢手势。
 * - 按下点在条目、表单控件、表头或弹窗上时不启动，条目自身的选择/打开行为不变。
 * - 未按修饰键：每次移动都用「矩形内的条目」整体替换选择；按住 Ctrl/⌘/Shift：以起手时的
 *   已选项为基数做并集（拖回来时多余的条目会退出，不会像累积那样只增不减）。
 * - 位移不足 4px 视为空白单击：结束时调用 onClear 清空选择。
 *
 * 坐标一律使用文档坐标（client + 当前滚动量）：页面滚动时矩形锚在内容上而非视口，
 * 拖拽途中用滚轮滚动也不会跑偏。矩形对外以「相对 container 的偏移」返回，供覆盖层定位。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import {
  exceedsDragThreshold,
  marqueeRect,
  rectsIntersect,
  type MarqueePoint,
  type MarqueeRect,
} from './marquee';

/** 命中这些元素时不启动框选：条目自身交互、可点击控件、表头、弹窗层。 */
const NO_MARQUEE_SELECTOR = [
  '[data-entry-path]',
  'button',
  'a[href]',
  'input',
  'textarea',
  'select',
  'th',
  '[role="dialog"]',
  '[aria-modal="true"]',
].join(',');

/** 条目元素上承载完整路径的属性名；网格卡片与列表行都带。 */
const ENTRY_PATH_ATTR = 'data-entry-path';

interface DragState {
  /** 起手指针 id；合成事件可能没有该字段，此时不做过滤。 */
  pointerId: number | undefined;
  /** 起点（文档坐标）。滚动时保持不变，保证矩形锚在内容上。 */
  origin: MarqueePoint;
  /** 起手时的已选项，修饰键追加模式下的基数。 */
  base: ReadonlySet<string>;
  /** 最近一次指针位置（视口坐标）。滚动后用当前滚动量重新换算成文档坐标。 */
  lastClient: { x: number; y: number };
  /** 是否已越过拖拽阈值（未越过时松手按空白单击处理）。 */
  moved: boolean;
}

interface UseMarqueeOptions {
  /** 条目所在容器；矩形坐标相对它计算，命中检测也在它内部进行。 */
  containerRef: RefObject<HTMLElement | null>;
  /** 当前已选条目路径，用于修饰键追加模式。 */
  selected: ReadonlySet<string>;
  /** 矩形命中结果（已含追加基数）；调用方整体替换选择。 */
  onSelect: (paths: string[]) => void;
  /** 空白单击（未拖动）时调用，用于清空选择。 */
  onClear: () => void;
}

interface UseMarqueeResult {
  /** 覆盖层矩形（相对 container 的偏移）；未拖拽时为 null。 */
  rect: MarqueeRect | null;
  /** 是否正在拖拽框选。 */
  active: boolean;
  /** 挂到容器元素的 onPointerDown。 */
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

function scrollX(): number {
  return window.scrollX ?? 0;
}

function scrollY(): number {
  return window.scrollY ?? 0;
}

/** 视口坐标 → 文档坐标。 */
function documentPoint(clientX: number, clientY: number): MarqueePoint {
  return { x: clientX + scrollX(), y: clientY + scrollY() };
}

function preventSelection(event: Event): void {
  event.preventDefault();
}

/** 收集与矩形相交的条目路径，按 DOM 顺序（即当前排序）返回。 */
function entriesInRect(container: HTMLElement, area: MarqueeRect): string[] {
  const offsetX = scrollX();
  const offsetY = scrollY();
  const hits: string[] = [];
  for (const element of container.querySelectorAll<HTMLElement>(`[${ENTRY_PATH_ATTR}]`)) {
    const path = element.dataset.entryPath;
    if (!path) continue;
    const box = element.getBoundingClientRect();
    // 骨架屏/隐藏条目尺寸为 0，不参与命中，否则空矩形会误选一片。
    if (box.width === 0 && box.height === 0) continue;
    const entryRect = {
      left: box.left + offsetX,
      top: box.top + offsetY,
      width: box.width,
      height: box.height,
    };
    if (rectsIntersect(area, entryRect)) hits.push(path);
  }
  return hits;
}

/**
 * 浏览页框选：挂到条目容器的 onPointerDown，返回覆盖层矩形。
 *
 * 选择是视图状态而非写权限，所以任何会话都启用；只有触屏（长按选择）和
 * 表单控件/条目自身的按下会被排除。
 */
export function useMarquee({
  containerRef,
  selected,
  onSelect,
  onClear,
}: UseMarqueeOptions): UseMarqueeResult {
  const [rect, setRect] = useState<MarqueeRect | null>(null);
  const [active, setActive] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const detachRef = useRef<(() => void) | null>(null);

  // 回调随每次渲染变化，用 ref 取值，避免把 window 监听器的挂载绑在选择变化上。
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const onClearRef = useRef(onClear);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    onClearRef.current = onClear;
  }, [onClear]);

  // 组件卸载（例如切到预览页）时收尾，避免遗留全局监听器。
  useEffect(
    () => () => {
      detachRef.current?.();
      detachRef.current = null;
      dragRef.current = null;
    },
    [],
  );

  const paint = useCallback(
    (drag: DragState) => {
      const container = containerRef.current;
      if (!container) return;
      const area = marqueeRect(drag.origin, documentPoint(drag.lastClient.x, drag.lastClient.y));
      const box = container.getBoundingClientRect();
      setRect({
        left: area.left - (box.left + scrollX()),
        top: area.top - (box.top + scrollY()),
        width: area.width,
        height: area.height,
      });
      const hits = entriesInRect(container, area);
      onSelectRef.current([...new Set([...drag.base, ...hits])]);
    },
    [containerRef],
  );

  const finish = useCallback((commit: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    detachRef.current?.();
    detachRef.current = null;
    setRect(null);
    setActive(false);
    if (drag && commit && !drag.moved) onClearRef.current();
  }, []);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      // 触屏有长按选择的成熟路径，这里只服务鼠标与触控笔。
      if (event.pointerType === 'touch') return;
      const container = containerRef.current;
      const target = event.target;
      if (!container || !(target instanceof Element) || !container.contains(target)) return;
      if (target.closest(NO_MARQUEE_SELECTOR)) return;

      const drag: DragState = {
        pointerId: event.pointerId,
        origin: documentPoint(event.clientX, event.clientY),
        base:
          event.ctrlKey || event.metaKey || event.shiftKey
            ? new Set(selectedRef.current)
            : new Set<string>(),
        lastClient: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      dragRef.current = drag;

      const onMove = (moveEvent: globalThis.PointerEvent): void => {
        const state = dragRef.current;
        if (!state) return;
        // 合成事件/旧浏览器可能没有 pointerId，缺省时不做过滤。
        if (
          state.pointerId !== undefined &&
          moveEvent.pointerId !== undefined &&
          state.pointerId !== moveEvent.pointerId
        ) {
          return;
        }
        state.lastClient = { x: moveEvent.clientX, y: moveEvent.clientY };
        if (!state.moved) {
          if (
            !exceedsDragThreshold(state.origin, documentPoint(moveEvent.clientX, moveEvent.clientY))
          ) {
            return;
          }
          state.moved = true;
          setActive(true);
          // 拖拽期间禁掉文本选择，否则标题与正文会被一并刷蓝。
          document.addEventListener('selectstart', preventSelection);
        }
        paint(state);
      };

      // 拖拽中滚动页面：用当前滚动量重算矩形与命中，矩形始终跟手。
      const onScroll = (): void => {
        const state = dragRef.current;
        if (state?.moved) paint(state);
      };

      const onUp = (): void => finish(true);
      const onCancel = (): void => finish(false);

      detachRef.current?.();
      detachRef.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('scroll', onScroll);
        document.removeEventListener('selectstart', preventSelection);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('scroll', onScroll, { passive: true });
    },
    [containerRef, finish, paint],
  );

  return { rect, active, onPointerDown: handlePointerDown };
}
