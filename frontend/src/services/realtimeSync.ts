/**
 * realtimeSync.ts
 *
 * Manages genuine Cloud Firestore onSnapshot listeners for:
 *  1. Owned tasks (`userId == uid`)
 *  2. Shared tasks (`collaboratorIds array-contains uid`)
 *  3. Incoming task invitations (`inviteeId == uid`)
 *  4. Outgoing task invitations (`ownerId == uid`)
 *  5. User notifications (`recipientId == uid`)
 *
 * Guarantees single subscription per user session and clean teardown on logout/switch.
 */

import { collection, query, where, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { auth, db, isFirebaseConfigured } from './firebase';
import { RealtimeSyncStatus, TaskInvitation } from '../types/sharing';
import { NotificationItem } from '../types';

export interface RealtimeListenersCallbacks {
  onTasksSnapshot: (rawOwned: any[], rawShared: any[], meta: { fromCache: boolean }) => void;
  onInvitationsSnapshot: (incoming: TaskInvitation[], outgoing: TaskInvitation[]) => void;
  onNotificationsSnapshot: (items: NotificationItem[]) => void;
  onStatusChange: (status: RealtimeSyncStatus, errorMessage?: string | null) => void;
}

export function subscribeUserRealtimeData(
  userId: string,
  callbacks: RealtimeListenersCallbacks
): () => void {
  // Firestore client rules require an authenticated Firebase client session matching userId
  if (!isFirebaseConfigured || !db || !auth?.currentUser || auth.currentUser.uid !== userId) {
    callbacks.onStatusChange(navigator.onLine ? 'offline' : 'offline', null);
    return () => {};
  }

  callbacks.onStatusChange('connecting', null);

  let ownedDocs: any[] = [];
  let sharedDocs: any[] = [];
  let incomingInvs: TaskInvitation[] = [];
  let outgoingInvs: TaskInvitation[] = [];

  let ownedLoaded = false;
  let sharedLoaded = false;
  let unsubscribed = false;

  const unsubs: Unsubscribe[] = [];

  const emitTasks = (fromCache: boolean) => {
    if (unsubscribed) return;
    if (ownedLoaded || sharedLoaded) {
      callbacks.onStatusChange(navigator.onLine ? 'connected' : 'offline', null);
    }
    callbacks.onTasksSnapshot(ownedDocs, sharedDocs, { fromCache });
  };

  const emitInvitations = () => {
    if (unsubscribed) return;
    callbacks.onInvitationsSnapshot(incomingInvs, outgoingInvs);
  };

  const handleListenerError = (scope: string) => (err: any) => {
    if (unsubscribed) return;
    console.warn(`Firestore realtime listener warning (${scope}):`, err?.message || err);
    callbacks.onStatusChange('error', err?.message || `Realtime sync error (${scope})`);
  };

  // 1. Owned tasks
  try {
    const ownedQ = query(collection(db, 'tasks'), where('userId', '==', userId));
    unsubs.push(
      onSnapshot(
        ownedQ,
        (snap) => {
          ownedLoaded = true;
          ownedDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          emitTasks(snap.metadata.fromCache);
        },
        handleListenerError('ownedTasks')
      )
    );
  } catch (err) {
    handleListenerError('ownedTasks')(err);
  }

  // 2. Shared tasks where current user is in collaboratorIds
  try {
    const sharedQ = query(
      collection(db, 'tasks'),
      where('collaboratorIds', 'array-contains', userId)
    );
    unsubs.push(
      onSnapshot(
        sharedQ,
        (snap) => {
          sharedLoaded = true;
          sharedDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          emitTasks(snap.metadata.fromCache);
        },
        handleListenerError('sharedTasks')
      )
    );
  } catch (err) {
    handleListenerError('sharedTasks')(err);
  }

  // 3. Incoming invitations
  try {
    const incomingQ = query(
      collection(db, 'taskInvitations'),
      where('inviteeId', '==', userId)
    );
    unsubs.push(
      onSnapshot(
        incomingQ,
        (snap) => {
          incomingInvs = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }) as TaskInvitation)
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          emitInvitations();
        },
        handleListenerError('incomingInvitations')
      )
    );
  } catch (err) {
    handleListenerError('incomingInvitations')(err);
  }

  // 4. Outgoing invitations
  try {
    const outgoingQ = query(
      collection(db, 'taskInvitations'),
      where('ownerId', '==', userId)
    );
    unsubs.push(
      onSnapshot(
        outgoingQ,
        (snap) => {
          outgoingInvs = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as any) }) as TaskInvitation)
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          emitInvitations();
        },
        handleListenerError('outgoingInvitations')
      )
    );
  } catch (err) {
    handleListenerError('outgoingInvitations')(err);
  }

  // 5. Persistent notifications
  try {
    const notifQ = query(
      collection(db, 'notifications'),
      where('recipientId', '==', userId)
    );
    unsubs.push(
      onSnapshot(
        notifQ,
        (snap) => {
          if (unsubscribed) return;
          const items: NotificationItem[] = snap.docs
            .map((d) => {
              const data = d.data() as any;
              return {
                id: d.id,
                title: data.title || 'Notification',
                message: data.message || '',
                type: data.type || 'system',
                timestamp: data.timestamp || data.createdAt || new Date().toISOString(),
                read: Boolean(data.read),
                taskId: data.taskId || undefined,
                invitationId: data.invitationId || undefined,
                actorName: data.actorName || undefined,
              };
            })
            .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
          callbacks.onNotificationsSnapshot(items);
        },
        handleListenerError('notifications')
      )
    );
  } catch (err) {
    handleListenerError('notifications')(err);
  }

  return () => {
    unsubscribed = true;
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore unsubscribe errors on teardown
      }
    });
  };
}
