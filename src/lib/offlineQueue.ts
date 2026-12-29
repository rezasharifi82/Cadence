const STORAGE_KEY = 'cadence_offline_queue_v1';

export type OfflineAction =
  | {
      id: string;
      kind: 'complete_task';
      taskId: string;
      actualMinutes?: number;
      createdAt: string;
    }
  | {
      id: string;
      kind: 'reopen_task';
      taskId: string;
      createdAt: string;
    };

export function getOfflineQueue(): OfflineAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineAction[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(queue: OfflineAction[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors.
  }
}

export type OfflineActionInput =
  | {
      kind: 'complete_task';
      taskId: string;
      actualMinutes?: number;
    }
  | {
      kind: 'reopen_task';
      taskId: string;
    };

export function enqueueOfflineAction(action: OfflineActionInput): OfflineAction[] {
  const queue = getOfflineQueue();
  const full = {
    ...action,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  } as OfflineAction;
  const next = [...queue, full];
  saveOfflineQueue(next);
  return next;
}

export async function flushOfflineQueue(): Promise<{ synced: number; remaining: number }> {
  const queue = getOfflineQueue();
  if (queue.length === 0) return { synced: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { synced: 0, remaining: queue.length };
  }

  const remaining: OfflineAction[] = [];
  let synced = 0;

  for (const item of queue) {
    try {
      const body =
        item.kind === 'complete_task'
          ? { status: 'done', ...(item.actualMinutes ? { actual_minutes: item.actualMinutes } : {}) }
          : { status: 'open' };
      const res = await fetch(`/api/tasks/${item.taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      });
      if (res.ok) {
        synced += 1;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  saveOfflineQueue(remaining);
  return { synced, remaining: remaining.length };
}
