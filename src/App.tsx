import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getWorkspaceSnapshot,
  isTauriEnv,
  onWorkspaceUpdated,
  setDrawerState,
  updateEarPosition,
} from './lib/api';
import { applyTheme } from './lib/theme';
import type { StickyKind, WorkspaceSnapshot } from './types';
import { DesktopPreviewStage } from './components/DesktopPreviewStage';
import { EarTab } from './components/EarTab';
import DrawerApp from './views/DrawerApp';
import StickyApp from './views/StickyApp';

function TauriEarShell() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [earY, setEarY] = useState(0.38);

  const load = useCallback(async () => {
    const next = await getWorkspaceSnapshot();
    setSnapshot(next);
    setEarY(next.deviceState.earTabYRatio);
    applyTheme(next.preferences.themePreset, next.preferences.themeMode);
  }, []);

  useEffect(() => {
    void load();
    let dispose: (() => void) | null = null;
    void onWorkspaceUpdated(() => void load()).then((fn) => {
      dispose = fn;
    });
    return () => {
      dispose?.();
    };
  }, [load]);

  const dockEdge = snapshot?.deviceState.dockEdge ?? 'right';
  const remainingCount = (snapshot?.todayTasks ?? []).filter((t) => t.status === 'todo').length;
  const triageCount = snapshot?.triageTasks.length ?? 0;

  return (
    <EarTab
      dockEdge={dockEdge}
      yRatio={earY}
      remainingCount={remainingCount}
      triageCount={triageCount}
      hoverToOpen={snapshot?.deviceState.hoverToOpen ?? false}
      standalone
      onOpen={() => void setDrawerState('open')}
      onMoveY={setEarY}
      onCommitY={(ratio) => void updateEarPosition(dockEdge, ratio)}
    />
  );
}

export default function App() {
  const route = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    const kind = params.get('kind');
    const id = params.get('id');
    return { view, kind, id };
  }, []);

  if (route.view === 'sticky' && route.id) {
    const stickyKind: StickyKind = route.kind === 'note' ? 'note' : 'task';
    return <StickyApp kind={stickyKind} id={route.id} />;
  }

  if (route.view === 'ear') {
    return <TauriEarShell />;
  }

  if (isTauriEnv()) {
    return (
      <div className="h-full w-full p-2">
        <DrawerApp />
      </div>
    );
  }

  return <DesktopPreviewStage />;
}
