import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Task,
  TaskStatus,
  TaskPriority,
  TaskCategory,
  User,
  NotificationItem,
  ActivityLog,
} from '../types';
import {
  SharePermission,
  TaskInvitation,
  SyncEventInfo,
  RealtimeSyncStatus,
  CollaboratorCandidate,
} from '../types/sharing';
import { api, ApiError } from '../services/api';
import { auth } from '../services/firebase';
import { subscribeUserRealtimeData } from '../services/realtimeSync';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface TaskContextType {
  tasks: Task[];
  ownedTasks: Task[];
  sharedWithMeTasks: Task[];
  users: User[];
  categories: { id: string; name: string }[];
  notifications: NotificationItem[];
  activityLogs: ActivityLog[];
  unreadNotificationCount: number;
  isLoadingTasks: boolean;

  // Collaboration, Invitations & Real-Time Sync State
  incomingInvitations: TaskInvitation[];
  outgoingInvitations: TaskInvitation[];
  pendingIncomingCount: number;
  syncStatus: RealtimeSyncStatus;
  syncError: string | null;
  lastSyncEvent: SyncEventInfo | null;

  // Filter & Search
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  selectedPriority: string;
  setSelectedPriority: (prio: string) => void;
  selectedStatus: string;
  setSelectedStatus: (status: string) => void;
  sortBy: 'dueDate' | 'priority' | 'createdAt' | 'title';
  setSortBy: (sort: 'dueDate' | 'priority' | 'createdAt' | 'title') => void;
  sortOrder: 'asc' | 'desc';
  setSortOrder: (order: 'asc' | 'desc') => void;

  // Task Operations
  addTask: (data: Omit<Task, 'id' | 'createdAt' | 'ownerId' | 'ownerName'>) => Promise<Task | null>;
  updateTask: (taskId: string, updates: Partial<Task>, forceOverwrite?: boolean) => Promise<boolean>;
  deleteTask: (taskId: string) => Promise<void>;
  duplicateTask: (taskId: string) => Promise<void>;
  toggleTaskComplete: (taskId: string) => Promise<void>;
  moveTaskStatus: (taskId: string, newStatus: TaskStatus) => Promise<void>;
  refreshTasks: () => Promise<void>;

  // Task Sharing & Collaboration Operations
  lookupUserByEmail: (email: string) => Promise<CollaboratorCandidate>;
  shareTask: (taskId: string, recipientEmail: string, permission: SharePermission) => Promise<boolean>;
  acceptInvitation: (invitationId: string) => Promise<boolean>;
  declineInvitation: (invitationId: string) => Promise<boolean>;
  revokeInvitation: (invitationId: string) => Promise<boolean>;
  removeSharedUser: (taskId: string, userId: string) => Promise<boolean>;
  updatePermission: (taskId: string, userId: string, permission: SharePermission) => Promise<boolean>;
  getTaskPermission: (task: Task, userId?: string) => 'owner' | 'edit' | 'view' | null;

  // Category Operations
  addCategory: (name: string) => Promise<void>;

  // Admin User Operations
  addUser: (userData: Omit<User, 'id' | 'registeredDate' | 'totalTasks' | 'completedTasks'>) => void;
  updateUser: (userId: string, updates: Partial<User>) => void;
  deleteUser: (userId: string) => void;

  // Notification Operations
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;

  // Real Computed Statistics (strictly derived from live tasks)
  stats: {
    total: number;
    completed: number;
    pending: number;
    overdue: number;
    completionRate: number;
  };
  todayTasks: Task[];
  upcomingTasks: Task[];
  overdueTasks: Task[];
  filteredTasks: Task[];
  isTaskOverdue: (task: { status: string; dueDate?: any; dueTime?: string | null }) => boolean;
}

const TaskContext = createContext<TaskContextType | undefined>(undefined);

// Helper to convert Firestore Timestamp / Date to YYYY-MM-DD (local-safe)
function formatDueDate(raw: any): string {
  if (!raw) return '';
  if (typeof raw === 'string') {
    if (raw.includes('T')) return raw.split('T')[0];
    return raw;
  }
  const toLocalDateStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  if (raw && typeof raw.toDate === 'function') {
    return toLocalDateStr(raw.toDate());
  }
  if (raw._seconds !== undefined) {
    return toLocalDateStr(new Date(raw._seconds * 1000));
  }
  if (raw.seconds !== undefined) {
    return toLocalDateStr(new Date(raw.seconds * 1000));
  }
  if (raw instanceof Date) {
    return toLocalDateStr(raw);
  }
  return '';
}

function toISOStringSafe(raw: any): string {
  if (!raw) return new Date().toISOString();
  if (typeof raw === 'string') return raw;
  if (typeof raw.toDate === 'function') return raw.toDate().toISOString();
  if (raw._seconds !== undefined) return new Date(raw._seconds * 1000).toISOString();
  if (raw.seconds !== undefined) return new Date(raw.seconds * 1000).toISOString();
  if (raw instanceof Date) return raw.toISOString();
  return new Date().toISOString();
}

function mapRawTask(t: any, currentUser: User | null): Task {
  let status: TaskStatus = 'To Do';
  if (t.status === 'Completed') status = 'Completed';
  else if (t.status === 'In Progress') status = 'In Progress';
  else if (t.status === 'In Review') status = 'In Review';
  else if (t.status === 'To Do' || t.status === 'Pending') status = 'To Do';

  let priority: TaskPriority = 'Medium';
  if (['Low', 'Medium', 'High', 'Urgent'].includes(t.priority)) {
    priority = t.priority;
  }

  const dueDateStr = formatDueDate(t.dueDate);
  const ownerId = t.userId || t.ownerId || currentUser?.id || '';
  const ownerName =
    t.ownerName ||
    (ownerId === currentUser?.id ? currentUser?.name : null) ||
    (t.ownerEmail ? t.ownerEmail.split('@')[0] : 'Owner');

  return {
    id: t.id,
    title: t.title || 'Untitled Task',
    description: t.description || '',
    category: (t.category || (t.categoryId ? 'Development' : 'Productivity')) as TaskCategory,
    priority,
    status,
    dueDate: dueDateStr,
    dueTime:
      t.dueTime ||
      (t.dueDate &&
      typeof t.dueDate === 'string' &&
      t.dueDate.includes('T') &&
      !t.dueDate.includes('T00:00') &&
      !t.dueDate.includes('T23:59')
        ? t.dueDate.split('T')[1].slice(0, 5)
        : ''),
    tags: Array.isArray(t.tags) ? t.tags : [],
    createdAt: toISOStringSafe(t.createdAt),
    completedAt: t.completedAt ? toISOStringSafe(t.completedAt) : undefined,
    ownerId,
    ownerName,
    ownerEmail: t.ownerEmail || (ownerId === currentUser?.id ? currentUser?.email : undefined),
    assignedTo: t.assignedTo || ownerName,
    estimatedHours: t.estimatedHours || 2,
    collaboratorIds: Array.isArray(t.collaboratorIds) ? t.collaboratorIds : [],
    collaboratorPermissions: t.collaboratorPermissions || {},
    sharedWith: Array.isArray(t.sharedWith) ? t.sharedWith : [],
    lastUpdatedBy: t.lastUpdatedBy || ownerName,
    lastUpdatedAt: t.lastUpdatedAt ? toISOStringSafe(t.lastUpdatedAt) : toISOStringSafe(t.updatedAt || t.createdAt),
    version: typeof t.version === 'number' ? t.version : 1,
    activity: Array.isArray(t.activity) ? t.activity : [],
  };
}

/**
 * parseTaskDeadline — extracts a JavaScript Date and determines whether it's date-only
 */
export function parseTaskDeadline(task: {
  dueDate?: any;
  dueTime?: string | null;
}): { deadline: Date | null; isDateOnly: boolean } {
  if (!task || !task.dueDate) return { deadline: null, isDateOnly: true };

  const raw = task.dueDate;
  let dateObj: Date | null = null;
  let isDateOnly = false;

  if (raw instanceof Date) {
    dateObj = new Date(raw.getTime());
  } else if (raw && typeof raw.toDate === 'function') {
    dateObj = raw.toDate();
  } else if (raw && typeof raw._seconds === 'number') {
    dateObj = new Date(raw._seconds * 1000 + (raw._nanoseconds ? raw._nanoseconds / 1e6 : 0));
  } else if (raw && typeof raw.seconds === 'number') {
    dateObj = new Date(raw.seconds * 1000);
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      isDateOnly = true;
      const [year, month, day] = trimmed.split('-').map(Number);
      dateObj = new Date(year, month - 1, day, 23, 59, 59, 999);
    } else {
      const parsed = new Date(trimmed);
      if (!isNaN(parsed.getTime())) {
        dateObj = parsed;
      }
    }
  }

  if (!dateObj || isNaN(dateObj.getTime())) {
    return { deadline: null, isDateOnly: true };
  }

  if (task.dueTime && /^\d{2}:\d{2}/.test(task.dueTime.trim())) {
    const [hours, minutes] = task.dueTime.trim().split(':').map(Number);
    const y = dateObj.getFullYear();
    const m = dateObj.getMonth();
    const d = dateObj.getDate();
    dateObj = new Date(y, m, d, hours, minutes, 0, 0);
    isDateOnly = false;
  }

  return { deadline: dateObj, isDateOnly };
}

/**
 * isTaskOverdue — robust overdue detection
 */
export function isTaskOverdue(task: {
  status: string;
  dueDate?: any;
  dueTime?: string | null;
}): boolean {
  if (!task) return false;
  if (task.status === 'Completed' || task.status === 'Done') return false;
  if (!task.dueDate) return false;

  const { deadline } = parseTaskDeadline(task);
  if (!deadline || isNaN(deadline.getTime())) return false;

  return deadline.getTime() < Date.now();
}

export const TaskProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [localNotifications, setLocalNotifications] = useState<NotificationItem[]>([]);
  const [dbNotifications, setDbNotifications] = useState<NotificationItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [isLoadingTasks, setIsLoadingTasks] = useState<boolean>(false);

  const [incomingInvitations, setIncomingInvitations] = useState<TaskInvitation[]>([]);
  const [outgoingInvitations, setOutgoingInvitations] = useState<TaskInvitation[]>([]);
  const [syncStatus, setSyncStatus] = useState<RealtimeSyncStatus>('offline');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncEvent, setLastSyncEvent] = useState<SyncEventInfo | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedPriority, setSelectedPriority] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');
  const [sortBy, setSortBy] = useState<'dueDate' | 'priority' | 'createdAt' | 'title'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Track previous tasks version map so remote realtime updates generate sync events cleanly
  const prevVersionMapRef = useRef<Map<string, number>>(new Map());
  const prevIncomingPendingIdsRef = useRef<Set<string>>(new Set());
  const initialRealtimePassRef = useRef<boolean>(true);

  const triggerEntryAlerts = useCallback(
    (mappedTasks: Task[]) => {
      const entryAlertFired = sessionStorage.getItem('taskflow_entry_alert_fired');
      if (entryAlertFired || mappedTasks.length === 0) return;
      sessionStorage.setItem('taskflow_entry_alert_fired', 'true');

      const overdue = mappedTasks.filter((t) => isTaskOverdue(t));
      const highPriority = mappedTasks.filter(
        (t) => t.status !== 'Completed' && (t.priority === 'High' || t.priority === 'Urgent')
      );

      const entryNotifications: NotificationItem[] = [];

      if (overdue.length > 0) {
        showToast(
          'Overdue Tasks Alert',
          `You have ${overdue.length} overdue task${overdue.length > 1 ? 's' : ''} requiring immediate attention.`,
          'warning'
        );
        entryNotifications.push({
          id: `entry-overdue-${Date.now()}`,
          title: 'Overdue Tasks Alert',
          message: `You have ${overdue.length} overdue task${overdue.length > 1 ? 's' : ''} past their deadline.`,
          type: 'overdue',
          timestamp: new Date().toISOString(),
          read: false,
        });
      }

      if (highPriority.length > 0) {
        setTimeout(() => {
          showToast(
            'High Priority Notice',
            `You have ${highPriority.length} high priority or urgent task${highPriority.length > 1 ? 's' : ''} pending.`,
            'info'
          );
        }, overdue.length > 0 ? 1200 : 0);

        entryNotifications.push({
          id: `entry-prio-${Date.now() + 1}`,
          title: 'High Priority Tasks Pending',
          message: `You have ${highPriority.length} high priority / urgent task${highPriority.length > 1 ? 's' : ''} awaiting action.`,
          type: 'deadline',
          timestamp: new Date().toISOString(),
          read: false,
        });
      }

      if (entryNotifications.length > 0) {
        setLocalNotifications((prev) => [...entryNotifications, ...prev]);
      }
    },
    [showToast]
  );

  // Load live tasks, invitations, notifications and categories from backend API
  const refreshTasks = useCallback(async () => {
    if (!isAuthenticated || !currentUser) {
      setTasks([]);
      setCategories([]);
      setIncomingInvitations([]);
      setOutgoingInvitations([]);
      setDbNotifications([]);
      setLocalNotifications([]);
      setSyncStatus('offline');
      return;
    }

    setIsLoadingTasks(true);
    try {
      const [taskRes, catRes, invRes, notifRes] = await Promise.allSettled([
        api.getTasks(),
        api.getCategories(),
        api.getShareInvitations(),
        api.getNotifications(),
      ]);

      if (catRes.status === 'fulfilled' && catRes.value.success) {
        const loadedCats = (catRes.value.data || []).map((c: any) => ({
          id: c.id,
          name: c.categoryName || c.name || 'General',
        }));
        setCategories(loadedCats);
      }

      if (taskRes.status === 'fulfilled' && taskRes.value.success) {
        const mappedTasks = (taskRes.value.data || []).map((t: any) => mapRawTask(t, currentUser));
        const nextMap = new Map<string, number>();
        mappedTasks.forEach((t) => nextMap.set(t.id, t.version || 1));
        prevVersionMapRef.current = nextMap;
        setTasks(mappedTasks);
        triggerEntryAlerts(mappedTasks);
      }

      if (invRes.status === 'fulfilled' && invRes.value.success && invRes.value.data) {
        const incoming = invRes.value.data.incoming || [];
        const outgoing = invRes.value.data.outgoing || [];
        setIncomingInvitations(incoming);
        setOutgoingInvitations(outgoing);
        prevIncomingPendingIdsRef.current = new Set(
          incoming.filter((i) => i.status === 'pending').map((i) => i.id)
        );
      }

      if (notifRes.status === 'fulfilled' && notifRes.value.success) {
        const items: NotificationItem[] = (notifRes.value.data || []).map((n: any) => ({
          id: n.id,
          title: n.title || 'Notification',
          message: n.message || '',
          type: n.type || 'system',
          timestamp: n.timestamp || n.createdAt || new Date().toISOString(),
          read: Boolean(n.read),
          taskId: n.taskId || undefined,
          invitationId: n.invitationId || undefined,
          actorName: n.actorName || undefined,
        }));
        setDbNotifications(items);
      }

      if (currentUser?.role === 'admin' || currentUser?.isSuperAdmin) {
        try {
          const userRes = await api.getAdminUsers();
          if (userRes.success && Array.isArray(userRes.data)) {
            const mappedUsers: User[] = userRes.data.map((u: any) => ({
              id: u.id,
              name: u.name || 'User',
              email: u.email || '',
              role: u.role || 'user',
              isSuperAdmin:
                Boolean(u.isSuperAdmin) ||
                u.email?.toLowerCase().trim() === 'omkarghangale36@gmail.com',
              status: u.status || 'Active',
              avatar:
                u.avatar ||
                `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(u.name || 'User')}`,
              department: u.department || 'Workspace',
              registeredDate: u.createdAt
                ? new Date(u.createdAt._seconds ? u.createdAt._seconds * 1000 : u.createdAt)
                    .toISOString()
                    .split('T')[0]
                : new Date().toISOString().split('T')[0],
              totalTasks: 0,
              completedTasks: 0,
            }));
            setUsers(mappedUsers);
          }
        } catch {
          // Ignore if non-admin
        }
      }
    } catch (err) {
      console.error('Failed to load tasks from backend:', err);
    } finally {
      setIsLoadingTasks(false);
    }
  }, [isAuthenticated, currentUser, triggerEntryAlerts]);

  useEffect(() => {
    refreshTasks();
  }, [refreshTasks]);

  // ── Genuine Cloud Firestore Real-Time Synchronization ─────────────────────
  useEffect(() => {
    if (!isAuthenticated || !currentUser?.id) {
      setSyncStatus('offline');
      setSyncError(null);
      return;
    }

    initialRealtimePassRef.current = true;

    const unsubscribe = subscribeUserRealtimeData(currentUser.id, {
      onTasksSnapshot: (rawOwned, rawShared) => {
        const byId = new Map<string, Task>();
        [...rawOwned, ...rawShared].forEach((raw) => {
          if (!byId.has(raw.id)) {
            byId.set(raw.id, mapRawTask(raw, currentUser));
          }
        });

        const merged = Array.from(byId.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        );

        // Detect live remote changes on shared tasks for sync indicator banner
        if (!initialRealtimePassRef.current) {
          for (const t of merged) {
            const prevV = prevVersionMapRef.current.get(t.id);
            const currV = t.version || 1;
            const isSharedTask =
              (t.sharedWith || []).length > 0 || t.ownerId !== currentUser.id;
            if (isSharedTask && prevV !== undefined && currV > prevV) {
              setLastSyncEvent({
                taskId: t.id,
                actorName: t.lastUpdatedBy || t.ownerName,
                summary: `Updated "${t.title}"`,
                timestamp: t.lastUpdatedAt || new Date().toISOString(),
              });
            }
          }
        }

        const nextVersionMap = new Map<string, number>();
        merged.forEach((t) => nextVersionMap.set(t.id, t.version || 1));
        prevVersionMapRef.current = nextVersionMap;
        initialRealtimePassRef.current = false;

        setTasks(merged);
      },
      onInvitationsSnapshot: (incoming, outgoing) => {
        const newPending = incoming.filter(
          (i) => i.status === 'pending' && !prevIncomingPendingIdsRef.current.has(i.id)
        );
        if (!initialRealtimePassRef.current && newPending.length > 0) {
          const latest = newPending[0];
          showToast(
            'New Collaboration Invite',
            `${latest.ownerName} invited you to collaborate on "${latest.taskTitle}".`,
            'info'
          );
        }
        prevIncomingPendingIdsRef.current = new Set(
          incoming.filter((i) => i.status === 'pending').map((i) => i.id)
        );
        setIncomingInvitations(incoming);
        setOutgoingInvitations(outgoing);
      },
      onNotificationsSnapshot: (items) => {
        setDbNotifications(items);
      },
      onStatusChange: (status, errMsg) => {
        setSyncStatus(status);
        setSyncError(errMsg || null);
      },
    });

    const handleOnline = () => {
      if (auth?.currentUser) setSyncStatus('connected');
      refreshTasks();
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isAuthenticated, currentUser, refreshTasks, showToast]);

  // ── Overdue recalculation: re-render every minute + on tab focus ──────────
  const [, setTick] = useState(0);
  useEffect(() => {
    const intervalId = setInterval(() => setTick((n) => n + 1), 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') setTick((n) => n + 1);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Log activity helper
  const addLog = useCallback(
    (action: string, target: string, type: 'task' | 'user' | 'auth' | 'system' = 'task') => {
      const newLog: ActivityLog = {
        id: 'log-' + Date.now(),
        timestamp: new Date().toISOString(),
        actor: currentUser?.name || 'Current User',
        actorAvatar: currentUser?.avatar,
        action,
        target,
        type,
      };
      setActivityLogs((prev) => [newLog, ...prev.slice(0, 19)]);
    },
    [currentUser]
  );

  // Permission resolver
  const getTaskPermission = useCallback(
    (task: Task, userId: string = currentUser?.id || ''): 'owner' | 'edit' | 'view' | null => {
      if (!task || !userId) return null;
      if (task.ownerId === userId) return 'owner';
      if (task.collaboratorPermissions && task.collaboratorPermissions[userId]) {
        return task.collaboratorPermissions[userId];
      }
      const collab = (task.sharedWith || []).find((c) => c.userId === userId);
      return collab ? collab.permission : null;
    },
    [currentUser?.id]
  );

  // Add Task
  const addTask = async (
    data: Omit<Task, 'id' | 'createdAt' | 'ownerId' | 'ownerName'>
  ): Promise<Task | null> => {
    try {
      let dueDateISO: string | null = null;
      if (data.dueDate) {
        const time = data.dueTime && /^\d{2}:\d{2}$/.test(data.dueTime) ? data.dueTime : '23:59';
        dueDateISO = `${data.dueDate}T${time}:00`;
      }
      const payload = {
        title: data.title,
        description: data.description,
        priority: data.priority,
        status: data.status === 'To Do' ? 'Pending' : data.status,
        dueDate: dueDateISO,
        dueTime: data.dueTime || null,
        category: data.category,
        tags: data.tags,
        assignedTo: data.assignedTo,
        estimatedHours: data.estimatedHours,
        ownerName: currentUser?.name || 'Me',
      };

      const res = await api.createTask(payload);
      if (res.success && res.data) {
        const newTask: Task = {
          ...data,
          id: res.data.id,
          createdAt: new Date().toISOString(),
          ownerId: currentUser?.id || '',
          ownerName: currentUser?.name || 'Me',
          ownerEmail: currentUser?.email || '',
          collaboratorIds: [],
          collaboratorPermissions: {},
          sharedWith: [],
          lastUpdatedBy: currentUser?.name || 'Me',
          lastUpdatedAt: new Date().toISOString(),
          version: 1,
          activity: res.data.activity || [],
        };
        prevVersionMapRef.current.set(newTask.id, 1);
        setTasks((prev) => (prev.some((t) => t.id === newTask.id) ? prev : [newTask, ...prev]));
        addLog('created task', newTask.title);
        showToast('Task Created', `"${newTask.title}" has been saved.`, 'success');
        return newTask;
      }
      return null;
    } catch (err: any) {
      console.error('Add task error:', err);
      showToast('Error', err.message || 'Failed to create task.', 'error');
      return null;
    }
  };

  // Update Task (supports shared tasks, permissions, activity log, and optimistic version conflict check)
  const updateTask = async (
    taskId: string,
    updates: Partial<Task>,
    forceOverwrite: boolean = false
  ): Promise<boolean> => {
    const existing = tasks.find((t) => t.id === taskId);
    if (existing) {
      const perm = getTaskPermission(existing);
      if (perm === 'view') {
        showToast(
          'View Only Permission',
          'You only have View Only access to this shared task.',
          'error'
        );
        return false;
      }
    }

    try {
      const payload: any = {};
      if (updates.title !== undefined) payload.title = updates.title;
      if (updates.description !== undefined) payload.description = updates.description;
      if (updates.priority !== undefined) payload.priority = updates.priority;
      if (updates.status !== undefined) {
        payload.status = updates.status === 'To Do' ? 'Pending' : updates.status;
      }
      if (updates.dueDate !== undefined) {
        let dueDateISO: string | null = null;
        if (updates.dueDate) {
          const effectiveDueTime =
            updates.dueTime !== undefined ? updates.dueTime : existing?.dueTime;
          const time =
            effectiveDueTime && /^\d{2}:\d{2}$/.test(effectiveDueTime)
              ? effectiveDueTime
              : '23:59';
          dueDateISO = `${updates.dueDate}T${time}:00`;
        }
        payload.dueDate = dueDateISO;
      }
      if (updates.dueTime !== undefined) payload.dueTime = updates.dueTime || null;
      if (updates.category !== undefined) payload.category = updates.category;
      if (updates.tags !== undefined) payload.tags = updates.tags;
      if (updates.assignedTo !== undefined) payload.assignedTo = updates.assignedTo;
      if (updates.estimatedHours !== undefined) payload.estimatedHours = updates.estimatedHours;
      if (updates.completedAt !== undefined) payload.completedAt = updates.completedAt || null;

      const actorName = currentUser?.name || currentUser?.email?.split('@')[0] || 'Collaborator';
      payload.lastUpdatedBy = actorName;

      if (!forceOverwrite && existing?.version !== undefined) {
        payload.expectedVersion = existing.version;
      }

      if (existing) {
        const changeNotes: string[] = [];
        if (updates.status && updates.status !== existing.status) {
          changeNotes.push(
            updates.status === 'Completed'
              ? 'marked the task as Completed.'
              : `changed status to ${updates.status}.`
          );
        }
        if (updates.priority && updates.priority !== existing.priority) {
          changeNotes.push(`changed priority to ${updates.priority}.`);
        }
        if (updates.dueDate && updates.dueDate !== existing.dueDate) {
          changeNotes.push(`updated deadline to ${updates.dueDate}.`);
        }
        if (updates.title && updates.title !== existing.title) {
          changeNotes.push(`updated title to "${updates.title}".`);
        }
        if (updates.description !== undefined && updates.description !== existing.description) {
          changeNotes.push('updated task description.');
        }

        payload.activityItem = {
          actorName,
          action: changeNotes.length > 0 ? changeNotes.join(' ') : 'updated task details.',
        };
      }

      const res = await api.updateTask(taskId, payload);
      const savedVersion = res.data?.version || (existing?.version || 1) + 1;
      prevVersionMapRef.current.set(taskId, savedVersion);

      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                ...updates,
                version: savedVersion,
                lastUpdatedBy: actorName,
                lastUpdatedAt: new Date().toISOString(),
                activity: res.data?.activity || t.activity,
              }
            : t
        )
      );

      if (existing) {
        addLog('updated task', existing.title);
      }
      showToast('Task Updated', 'Changes saved and synchronized.', 'info');
      return true;
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.latestTask) {
        const latestMapped = mapRawTask(err.data.latestTask, currentUser);
        prevVersionMapRef.current.set(taskId, latestMapped.version || 1);
        setTasks((prev) => prev.map((t) => (t.id === taskId ? latestMapped : t)));
        showToast(
          'Edit Conflict Detected',
          `This task was just updated by ${latestMapped.lastUpdatedBy}. Latest version loaded — please review before saving again.`,
          'warning'
        );
        throw err;
      }
      console.error('Update task error:', err);
      showToast('Error', err.message || 'Failed to update task.', 'error');
      return false;
    }
  };

  // Delete Task (Owner only)
  const deleteTask = async (taskId: string) => {
    const target = tasks.find((t) => t.id === taskId);
    if (target && target.ownerId !== currentUser?.id) {
      showToast(
        'Permission Denied',
        'Only the task owner can permanently delete this task.',
        'error'
      );
      return;
    }
    try {
      await api.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      if (target) {
        addLog('deleted task', target.title);
      }
      showToast('Task Deleted', 'The task has been permanently removed.', 'info');
    } catch (err: any) {
      console.error('Delete task error:', err);
      showToast('Error', err.message || 'Failed to delete task.', 'error');
    }
  };

  // Duplicate Task
  const duplicateTask = async (taskId: string) => {
    const existing = tasks.find((t) => t.id === taskId);
    if (!existing) return;
    await addTask({
      title: `${existing.title} (Copy)`,
      description: existing.description,
      category: existing.category,
      priority: existing.priority,
      status: 'To Do',
      dueDate: existing.dueDate,
      dueTime: existing.dueTime,
      tags: [...existing.tags],
      assignedTo: currentUser?.name || existing.assignedTo,
      estimatedHours: existing.estimatedHours,
    });
  };

  // Toggle Task Complete
  const toggleTaskComplete = async (taskId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const isNowCompleted = task.status !== 'Completed';
    const newStatus: TaskStatus = isNowCompleted ? 'Completed' : 'To Do';

    const ok = await updateTask(taskId, {
      status: newStatus,
      completedAt: isNowCompleted ? new Date().toISOString() : undefined,
    });

    if (ok && isNowCompleted) {
      try {
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.8 },
        });
      } catch {}
      showToast('Task Completed', `Great work on "${task.title}"!`, 'success');
    }
  };

  // Move Task Status
  const moveTaskStatus = async (taskId: string, newStatus: TaskStatus) => {
    await updateTask(taskId, {
      status: newStatus,
      completedAt: newStatus === 'Completed' ? new Date().toISOString() : undefined,
    });
  };

  // ── Task Sharing & Collaboration Handlers ─────────────────────────────────

  const lookupUserByEmail = useCallback(async (email: string): Promise<CollaboratorCandidate> => {
    const res = await api.lookupUserByEmail(email);
    return res.data;
  }, []);

  const shareTask = useCallback(
    async (
      taskId: string,
      recipientEmail: string,
      permission: SharePermission
    ): Promise<boolean> => {
      try {
        const res = await api.sendShareInvitation({ taskId, recipientEmail, permission });
        if (res.success && res.data) {
          setOutgoingInvitations((prev) => [res.data, ...prev.filter((i) => i.id !== res.data.id)]);
          addLog('sent invitation', `${recipientEmail} (${permission})`);
          showToast('Invitation Sent', res.message || `Invitation sent to ${recipientEmail}.`, 'success');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Share Failed', err.message || 'Could not send invitation.', 'error');
        throw err;
      }
    },
    [addLog, showToast]
  );

  const acceptInvitation = useCallback(
    async (invitationId: string): Promise<boolean> => {
      try {
        const res = await api.acceptShareInvitation(invitationId);
        if (res.success && res.data) {
          setIncomingInvitations((prev) =>
            prev.map((i) => (i.id === invitationId ? res.data.invitation : i))
          );
          if (res.data.task) {
            const mapped = mapRawTask(res.data.task, currentUser);
            prevVersionMapRef.current.set(mapped.id, mapped.version || 1);
            setTasks((prev) => [mapped, ...prev.filter((t) => t.id !== mapped.id)]);
          }
          addLog('accepted collaboration', res.data.invitation.taskTitle);
          showToast('Invitation Accepted', res.message || 'Task added to Shared With Me.', 'success');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Error', err.message || 'Could not accept invitation.', 'error');
        await refreshTasks();
        return false;
      }
    },
    [currentUser, addLog, showToast, refreshTasks]
  );

  const declineInvitation = useCallback(
    async (invitationId: string): Promise<boolean> => {
      try {
        const res = await api.declineShareInvitation(invitationId);
        if (res.success && res.data) {
          setIncomingInvitations((prev) =>
            prev.map((i) => (i.id === invitationId ? res.data : i))
          );
          showToast('Invitation Declined', 'You declined the collaboration invitation.', 'info');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Error', err.message || 'Could not decline invitation.', 'error');
        return false;
      }
    },
    [showToast]
  );

  const revokeInvitation = useCallback(
    async (invitationId: string): Promise<boolean> => {
      try {
        const res = await api.revokeShareInvitation(invitationId);
        if (res.success && res.data) {
          setOutgoingInvitations((prev) =>
            prev.map((i) => (i.id === invitationId ? res.data : i))
          );
          showToast('Invitation Revoked', 'Pending invitation has been revoked.', 'info');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Error', err.message || 'Could not revoke invitation.', 'error');
        return false;
      }
    },
    [showToast]
  );

  const updatePermission = useCallback(
    async (
      taskId: string,
      userId: string,
      permission: SharePermission
    ): Promise<boolean> => {
      try {
        const res = await api.updateCollaboratorPermission(taskId, userId, permission);
        if (res.success && res.data) {
          const mapped = mapRawTask(res.data, currentUser);
          prevVersionMapRef.current.set(mapped.id, mapped.version || 1);
          setTasks((prev) => prev.map((t) => (t.id === taskId ? mapped : t)));
          showToast('Permission Updated', res.message || 'Collaborator permission updated.', 'success');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Error', err.message || 'Failed to update permission.', 'error');
        return false;
      }
    },
    [currentUser, showToast]
  );

  const removeSharedUser = useCallback(
    async (taskId: string, userId: string): Promise<boolean> => {
      try {
        const res = await api.removeCollaborator(taskId, userId);
        if (res.success && res.data) {
          if (userId === currentUser?.id) {
            // Current user left the shared task
            setTasks((prev) => prev.filter((t) => t.id !== taskId));
          } else {
            const mapped = mapRawTask(res.data, currentUser);
            prevVersionMapRef.current.set(mapped.id, mapped.version || 1);
            setTasks((prev) => prev.map((t) => (t.id === taskId ? mapped : t)));
          }
          showToast('Sharing Updated', res.message || 'Collaborator removed.', 'info');
          return true;
        }
        return false;
      } catch (err: any) {
        showToast('Error', err.message || 'Failed to remove collaborator.', 'error');
        return false;
      }
    },
    [currentUser, showToast]
  );

  // Add Category
  const addCategory = async (name: string) => {
    try {
      const res = await api.createCategory(name);
      if (res.success && res.data) {
        setCategories((prev) => [...prev, { id: res.data.id, name: res.data.categoryName || name }]);
        showToast('Category Created', `"${name}" added.`, 'success');
      }
    } catch (err: any) {
      showToast('Error', err.message || 'Could not create category.', 'error');
    }
  };

  // Admin user stubs
  const addUser = (userData: Omit<User, 'id' | 'registeredDate' | 'totalTasks' | 'completedTasks'>) => {
    const newUser: User = {
      ...userData,
      id: 'usr-' + Date.now(),
      registeredDate: new Date().toISOString().split('T')[0],
      totalTasks: 0,
      completedTasks: 0,
    };
    setUsers((prev) => [newUser, ...prev]);
    showToast('Member Added', `${newUser.name} added.`, 'success');
  };

  const updateUser = (userId: string, updates: Partial<User>) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, ...updates } : u)));
    showToast('Member Updated', 'User details saved.', 'info');
  };

  const deleteUser = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    showToast('Member Removed', 'User removed from workspace.', 'info');
  };

  // Notifications (merge session-local + persisted Firestore notifications)
  const notifications = useMemo(() => {
    const combined = [...dbNotifications, ...localNotifications];
    combined.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
    return combined;
  }, [dbNotifications, localNotifications]);

  const markNotificationRead = (id: string) => {
    setLocalNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (dbNotifications.some((n) => n.id === id)) {
      setDbNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      api.markNotificationReadApi(id).catch(() => {});
    }
  };

  const markAllNotificationsRead = () => {
    setLocalNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setDbNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    api.markAllNotificationsReadApi().catch(() => {});
  };

  const clearNotifications = () => {
    setLocalNotifications([]);
    setDbNotifications([]);
    api.clearNotificationsApi().catch(() => {});
  };

  const unreadNotificationCount = notifications.filter((n) => !n.read).length;

  const ownedTasks = useMemo(
    () => tasks.filter((t) => t.ownerId === currentUser?.id),
    [tasks, currentUser?.id]
  );

  const sharedWithMeTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.ownerId !== currentUser?.id &&
          ((t.collaboratorIds || []).includes(currentUser?.id || '') ||
            (t.sharedWith || []).some((c) => c.userId === currentUser?.id))
      ),
    [tasks, currentUser?.id]
  );

  const pendingIncomingCount = useMemo(
    () => incomingInvitations.filter((i) => i.status === 'pending').length,
    [incomingInvitations]
  );

  const todayStr = new Date().toISOString().split('T')[0];

  const stats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === 'Completed').length;
    const pending = total - completed;
    const overdue = tasks.filter((t) => isTaskOverdue(t)).length;
    const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

    return { total, completed, pending, overdue, completionRate };
  }, [tasks]);

  const todayTasks = useMemo(() => {
    return tasks.filter((t) => t.dueDate === todayStr);
  }, [tasks, todayStr]);

  const upcomingTasks = useMemo(() => {
    const now = new Date();
    return tasks.filter((t) => {
      if (t.status === 'Completed' || !t.dueDate) return false;
      const deadline = new Date(`${t.dueDate}T23:59:59`);
      return deadline > now;
    });
  }, [tasks]);

  const overdueTasks = useMemo(() => {
    return tasks.filter((t) => isTaskOverdue(t));
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    return ownedTasks
      .filter((t) => {
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matches =
            t.title.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q) ||
            t.tags.some((tag) => tag.toLowerCase().includes(q));
          if (!matches) return false;
        }
        if (selectedCategory !== 'All' && t.category !== selectedCategory) return false;
        if (selectedPriority !== 'All' && t.priority !== selectedPriority) return false;
        if (selectedStatus !== 'All' && t.status !== selectedStatus) return false;
        return true;
      })
      .sort((a, b) => {
        let comparison = 0;
        if (sortBy === 'dueDate') {
          comparison = (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
        } else if (sortBy === 'priority') {
          const order: Record<TaskPriority, number> = { Urgent: 4, High: 3, Medium: 2, Low: 1 };
          comparison = (order[b.priority] || 0) - (order[a.priority] || 0);
        } else if (sortBy === 'title') {
          comparison = a.title.localeCompare(b.title);
        } else {
          comparison = (b.createdAt || '').localeCompare(a.createdAt || '');
        }
        return sortOrder === 'asc' ? comparison : -comparison;
      });
  }, [ownedTasks, searchQuery, selectedCategory, selectedPriority, selectedStatus, sortBy, sortOrder]);

  return (
    <TaskContext.Provider
      value={{
        tasks,
        ownedTasks,
        sharedWithMeTasks,
        users,
        categories,
        notifications,
        activityLogs,
        unreadNotificationCount,
        isLoadingTasks,
        incomingInvitations,
        outgoingInvitations,
        pendingIncomingCount,
        syncStatus,
        syncError,
        lastSyncEvent,
        searchQuery,
        setSearchQuery,
        selectedCategory,
        setSelectedCategory,
        selectedPriority,
        setSelectedPriority,
        selectedStatus,
        setSelectedStatus,
        sortBy,
        setSortBy,
        sortOrder,
        setSortOrder,
        addTask,
        updateTask,
        deleteTask,
        duplicateTask,
        toggleTaskComplete,
        moveTaskStatus,
        refreshTasks,
        lookupUserByEmail,
        shareTask,
        acceptInvitation,
        declineInvitation,
        revokeInvitation,
        removeSharedUser,
        updatePermission,
        getTaskPermission,
        addCategory,
        addUser,
        updateUser,
        deleteUser,
        markNotificationRead,
        markAllNotificationsRead,
        clearNotifications,
        stats,
        todayTasks,
        upcomingTasks,
        overdueTasks,
        filteredTasks,
        isTaskOverdue,
      }}
    >
      {children}
    </TaskContext.Provider>
  );
};

export const useTask = () => {
  const context = useContext(TaskContext);
  if (!context) {
    throw new Error('useTask must be used within a TaskProvider');
  }
  return context;
};
