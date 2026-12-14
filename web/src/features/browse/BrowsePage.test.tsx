import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListEntry, ListResponse } from '../../api/list';
import type { SearchResponse } from '../../api/search';
import { ToastProvider } from '../../components/Toast';
import { BrowsePage } from './BrowsePage';

function entry(name: string, isDir: boolean, size = 0, kind = 'other'): ListEntry {
  return {
    name,
    is_dir: isDir,
    size,
    mtime: 1_700_000_000,
    ext: '',
    kind: isDir ? 'dir' : kind,
  };
}

function domRect(box: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box,
  } as DOMRect;
}

/** jsdom 里所有元素尺寸都是 0：按需把条目/容器钉在给定文档坐标上。 */
function stubRect(
  element: Element,
  box: { left: number; top: number; width: number; height: number },
): void {
  element.getBoundingClientRect = () => domRect(box);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function listResponse(path: string, entries: ListEntry[], truncated = false): Response {
  const body: ListResponse = { path, entries, total: entries.length, truncated };
  return json(body);
}

function renderPage() {
  return render(
    <ToastProvider>
      <BrowsePage />
    </ToastProvider>,
  );
}

afterEach(() => {
  window.history.replaceState(null, '', '/v2/');
});

describe('BrowsePage', () => {
  it('渲染目录条目，点击目录后更新 ?path= 并加载子目录', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/info')) {
        return Promise.resolve(json({ ffmpeg: false, hls: false, list_limit: 300 }));
      }
      if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
      if (url.includes('path=videos')) {
        return Promise.resolve(listResponse('videos', [entry('sample.mp4', false, 2048)]));
      }
      return Promise.resolve(
        listResponse('', [entry('videos', true), entry('readme.txt', false, 12)]),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    const dirButton = await screen.findByRole('button', { name: 'videos' });
    expect(screen.getByText('readme.txt')).toBeTruthy();
    // 单击只选中，双击才进入目录（对所有会话一致）。
    fireEvent.doubleClick(dirButton);

    await waitFor(() => {
      expect(window.location.search).toBe('?path=videos');
    });
    expect(await screen.findByText('sample.mp4')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/list?path=&sort=name&order=asc&limit=300'),
      expect.anything(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/list?path=videos&sort=name&order=asc&limit=300'),
      expect.anything(),
    );
  });

  it('接口失败时显示错误与重试按钮', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/info')) return Promise.resolve(json({ ffmpeg: false, hls: false }));
      if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
      return Promise.resolve(json({ error: '路径不存在' }, 404));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('路径不存在');
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  });

  it('网格/列表切换后保留目录条目', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/info'))
          return Promise.resolve(json({ ffmpeg: false, hls: false }));
        if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
        return Promise.resolve(
          listResponse('', [entry('photos', true), entry('readme.txt', false, 12)]),
        );
      }),
    );

    renderPage();
    await screen.findByTestId('grid');

    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(await screen.findByTestId('list')).toBeTruthy();
    expect(screen.getByText('readme.txt')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '网格视图' }));
    expect(await screen.findByTestId('grid')).toBeTruthy();
  });

  it('只读会话（manage=false）单击只选中、双击才打开，选择条不含写操作', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/info'))
          return Promise.resolve(json({ ffmpeg: false, hls: false, manage: false }));
        if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
        if (url.startsWith('/api/file')) {
          return Promise.resolve(new Response('hello', { status: 200 }));
        }
        if (url.includes('path=videos')) {
          return Promise.resolve(listResponse('videos', [entry('clip.txt', false, 12, 'text')]));
        }
        return Promise.resolve(
          listResponse('', [entry('videos', true), entry('readme.txt', false, 12, 'text')]),
        );
      }),
    );

    renderPage();
    const folder = await screen.findByRole('button', { name: 'videos' });
    // detail=1 表示真实鼠标点击；detail=0 被当作键盘激活、直接打开。
    fireEvent.click(folder, { detail: 1 });

    await waitFor(() => {
      expect(screen.getByTestId('selection-count').textContent).toBe('已选 1 项');
    });
    expect(window.location.search).toBe('');
    expect(screen.queryByRole('button', { name: '重命名' })).toBeNull();

    fireEvent.doubleClick(folder);
    await waitFor(() => expect(window.location.search).toBe('?path=videos'));

    const file = await screen.findByRole('button', { name: 'clip.txt' });
    fireEvent.click(file, { detail: 1 });
    await waitFor(() => {
      expect(screen.getByTestId('selection-count').textContent).toBe('已选 1 项');
    });
    expect(window.location.search).toBe('?path=videos');

    fireEvent.doubleClick(file);
    expect(await screen.findByRole('button', { name: '返回浏览' })).toBeTruthy();
    expect(window.location.search).toBe('?view=videos%2Fclip.txt');
  });

  it('只读会话可在空白处拖框选中多个条目，空白短按清空', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('/api/info'))
          return Promise.resolve(json({ ffmpeg: false, hls: false, manage: false }));
        if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
        return Promise.resolve(
          listResponse('', [
            entry('a.txt', false, 1, 'text'),
            entry('b.txt', false, 1, 'text'),
            entry('c.txt', false, 1, 'text'),
          ]),
        );
      }),
    );

    renderPage();
    await screen.findByTestId('grid');
    const cards = screen.getAllByTestId('entry-card');
    const boxes = [
      { left: 10, top: 10, width: 40, height: 40 },
      { left: 60, top: 10, width: 40, height: 40 },
      { left: 400, top: 400, width: 40, height: 40 },
    ];
    cards.forEach((card, index) => stubRect(card, boxes[index]!));
    const main = screen.getByRole('main');
    stubRect(main, { left: 0, top: 0, width: 800, height: 600 });

    fireEvent.pointerDown(main, {
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 120, clientY: 120 });

    expect(await screen.findByTestId('marquee')).toBeTruthy();
    expect(screen.getByTestId('selection-count').textContent).toBe('已选 2 项');

    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(screen.queryByTestId('marquee')).toBeNull();
    expect(screen.getByTestId('selection-count').textContent).toBe('已选 2 项');
    // 只读会话的批量操作只保留下载/分享/退出。
    expect(screen.getByRole('button', { name: '下载' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();

    // 位移不足 4px 的空白短按视为空白单击，清空选择。
    fireEvent.pointerDown(main, {
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 700,
      clientY: 500,
    });
    fireEvent.pointerUp(window, { pointerId: 1 });
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull());
  });

  it('搜索 250ms 防抖后请求 /api/search 并高亮命中', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/info')) {
        return Promise.resolve(json({ ffmpeg: false, hls: false, search_limit: 2000 }));
      }
      if (url.startsWith('/api/health')) return Promise.resolve(json({ ok: true }));
      if (url.startsWith('/api/search')) {
        const body: SearchResponse = {
          query: 'mp4',
          results: [
            {
              path: '/videos/sample.mp4',
              name: 'sample.mp4',
              is_dir: false,
              size: 2048,
              mtime: 1_700_000_000,
              kind: 'video',
            },
          ],
        };
        return Promise.resolve(json(body));
      }
      return Promise.resolve(listResponse('', [entry('readme.txt', false, 12)]));
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();
    await screen.findByTestId('grid');

    fireEvent.change(screen.getByRole('textbox', { name: '搜索文件' }), {
      target: { value: 'mp4' },
    });

    expect(await screen.findByRole('button', { name: 'sample.mp4' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/search?q=mp4&path=&limit=2000'),
      expect.anything(),
    );
    expect(document.querySelector('mark')?.textContent).toBe('mp4');
  });
});
