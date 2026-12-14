import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SelectionBar } from './SelectionBar';

const READ_ONLY_ACTIONS = ['下载', '分享', '退出'];
const WRITE_ACTIONS = ['重命名', '移动', '复制', '删除'];

function renderBar(manage: boolean, count = 2): void {
  render(
    <SelectionBar
      count={count}
      manage={manage}
      onDownload={vi.fn()}
      onShare={vi.fn()}
      onRename={vi.fn()}
      onMove={vi.fn()}
      onCopy={vi.fn()}
      onDelete={vi.fn()}
      onExit={vi.fn()}
    />,
  );
}

describe('SelectionBar', () => {
  it('只读会话只渲染下载/分享/退出，写操作整块隐藏而不是禁用', () => {
    renderBar(false);
    expect(screen.getByTestId('selection-count').textContent).toBe('已选 2 项');
    for (const name of READ_ONLY_ACTIONS) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    for (const name of WRITE_ACTIONS) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('管理会话渲染下载/分享/重命名/移动/复制/删除与退出', () => {
    renderBar(true);
    for (const name of [...READ_ONLY_ACTIONS, ...WRITE_ACTIONS]) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
  });

  it('未选中任何条目时不渲染操作栏', () => {
    renderBar(true, 0);
    expect(screen.queryByTestId('selection-bar')).toBeNull();
  });
});
