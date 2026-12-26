import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import App from '../App';
import { SettingsPanel } from '../components/SettingsPanel';
import { getWorkspaceSnapshot, pasteNoteImage, resetMockWorkspace } from '../lib/api';
import StickyApp from '../views/StickyApp';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function ensureDialogPolyfill(): void {
  if (typeof HTMLDialogElement === 'undefined') return;
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

describe('EdgeNote app integration & contract tests', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ensureDialogPolyfill();
    window.localStorage.clear();
    resetMockWorkspace();
    invokeMock.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.history.replaceState({}, '', '/');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('mounts DesktopPreviewStage cleanly without console errors or React update loops', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      root.render(<App />);
    });
    await flushAsync();
    await flushAsync();

    expect(container.textContent).toContain('EdgeNote');
    expect(container.textContent).toContain('今日');
    expect(container.textContent).toContain('收集箱');
    expect(container.textContent).toContain('便签');
    expect(errorSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('renders SettingsPanel with strictly 3 V1 sections', async () => {
    const snap = await getWorkspaceSnapshot();

    await act(async () => {
      root.render(
        <SettingsPanel
          preferences={snap.preferences}
          deviceState={snap.deviceState}
          syncStatus={snap.syncStatus}
          onBack={() => {}}
          onNotify={() => {}}
          onReload={() => {}}
        />
      );
    });
    await flushAsync();

    const sections = [...container.querySelectorAll('section')];
    expect(sections).toHaveLength(3);
    const headings = sections.map((s) => s.querySelector('h3')?.textContent?.trim());
    expect(headings).toEqual(['1. 停靠与外观', '2. 同步与备份', '3. 提醒与偏好']);
  });

  it('renders standalone StickyApp for a pinned task and displays its subtasks', async () => {
    await act(async () => {
      root.render(<StickyApp kind="task" id="task-seed-today-1" />);
    });
    await flushAsync();

    expect(container.textContent).toContain('准备周一产品评审彩排');
    expect(container.textContent).toContain('步骤 1/3');
  });

  it('forwards dataUrl to Tauri paste_note_image IPC command', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockResolvedValue({
      noteId: 'note-1',
      filename: 'abc.webp',
      markdownRef: '![](assets/abc.webp)',
    });

    await pasteNoteImage('note-1', 'data:image/png;base64,iVBORw0KGgo=');
    expect(invokeMock).toHaveBeenCalledWith('paste_note_image', {
      noteId: 'note-1',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });

    await pasteNoteImage('note-1');
    expect(invokeMock).toHaveBeenLastCalledWith('paste_note_image', {
      noteId: 'note-1',
    });
  });
});
