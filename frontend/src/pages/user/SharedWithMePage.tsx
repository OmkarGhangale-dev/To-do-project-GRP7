import React, { useState, useMemo } from 'react';
import {
  Users,
  Search,
  ArrowUpDown,
  Calendar,
  Clock,
  Eye,
  Edit3,
  CheckCircle2,
  RotateCcw,
  Radio,
  Share2,
  ArrowRight,
  Lock,
  Mail,
  Check,
  X,
  WifiOff,
  AlertTriangle,
  Loader2,
  LogOut,
} from 'lucide-react';
import { Task, TaskPriority } from '../../types';
import { useTask } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { CustomSelect } from '../../components/common/CustomSelect';

interface SharedWithMePageProps {
  onViewTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onNavigate: (page: string) => void;
}

type SharedFilter =
  | 'All'
  | 'Pending'
  | 'In Progress'
  | 'Completed'
  | 'View Only'
  | 'Can Edit';

type SharedSort = 'recentlyShared' | 'recentlyUpdated' | 'deadline' | 'priority';

const PRIORITY_ORDER: Record<TaskPriority, number> = {
  Urgent: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

const PRIORITY_BADGE: Record<TaskPriority, string> = {
  Urgent: 'badge-red',
  High: 'badge-amber',
  Medium: 'badge-blue',
  Low: 'badge-slate',
};

function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Just now';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

export const SharedWithMePage: React.FC<SharedWithMePageProps> = ({
  onViewTask,
  onEditTask,
  onNavigate,
}) => {
  const { currentUser } = useAuth();
  const {
    sharedWithMeTasks,
    incomingInvitations,
    syncStatus,
    syncError,
    lastSyncEvent,
    toggleTaskComplete,
    acceptInvitation,
    declineInvitation,
    removeSharedUser,
    getTaskPermission,
    isTaskOverdue,
  } = useTask();

  const [filter, setFilter] = useState<SharedFilter>('All');
  const [sortBy, setSortBy] = useState<SharedSort>('recentlyShared');
  const [searchQuery, setSearchQuery] = useState('');
  const [actingInvId, setActingInvId] = useState<string | null>(null);

  const pendingInvitations = useMemo(
    () => incomingInvitations.filter((inv) => inv.status === 'pending'),
    [incomingInvitations]
  );

  const handleAccept = async (invId: string) => {
    setActingInvId(invId);
    try {
      await acceptInvitation(invId);
    } finally {
      setActingInvId(null);
    }
  };

  const handleDecline = async (invId: string) => {
    setActingInvId(invId);
    try {
      await declineInvitation(invId);
    } finally {
      setActingInvId(null);
    }
  };

  const filteredAndSorted = useMemo(() => {
    const uid = currentUser?.id || '';
    return sharedWithMeTasks
      .filter((task) => {
        const perm = getTaskPermission(task, uid);
        if (!perm || perm === 'owner') return false;

        if (filter === 'Pending' && task.status !== 'To Do') return false;
        if (filter === 'In Progress' && task.status !== 'In Progress') return false;
        if (filter === 'Completed' && task.status !== 'Completed') return false;
        if (filter === 'View Only' && perm !== 'view') return false;
        if (filter === 'Can Edit' && perm !== 'edit') return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matches =
            task.title.toLowerCase().includes(q) ||
            task.description.toLowerCase().includes(q) ||
            task.ownerName.toLowerCase().includes(q) ||
            (task.ownerEmail || '').toLowerCase().includes(q);
          if (!matches) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const uidLocal = currentUser?.id || '';
        const collabA = (a.sharedWith || []).find((c) => c.userId === uidLocal);
        const collabB = (b.sharedWith || []).find((c) => c.userId === uidLocal);

        if (sortBy === 'recentlyShared') {
          return (collabB?.sharedAt || b.createdAt).localeCompare(
            collabA?.sharedAt || a.createdAt
          );
        }
        if (sortBy === 'recentlyUpdated') {
          return (b.lastUpdatedAt || b.createdAt).localeCompare(
            a.lastUpdatedAt || a.createdAt
          );
        }
        if (sortBy === 'deadline') {
          return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
        }
        return (PRIORITY_ORDER[b.priority] || 0) - (PRIORITY_ORDER[a.priority] || 0);
      });
  }, [sharedWithMeTasks, currentUser?.id, getTaskPermission, filter, sortBy, searchQuery]);

  const syncBadge = () => {
    if (syncStatus === 'connected') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
          <Radio className="w-3 h-3 text-[#13DEB9]" />
          Firestore Live Sync
        </span>
      );
    }
    if (syncStatus === 'connecting') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
          <Loader2 className="w-3 h-3 animate-spin" />
          Connecting Sync…
        </span>
      );
    }
    if (syncStatus === 'error') {
      return (
        <span
          title={syncError || 'Realtime sync fallback active'}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60"
        >
          <AlertTriangle className="w-3 h-3" />
          Sync Warning
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
        <WifiOff className="w-3 h-3" />
        Offline / API Mode
      </span>
    );
  };

  return (
    <div className="space-y-6 page-transition">
      {/* Page Header & Real-Time Sync Banner */}
      <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#ECF2FF] dark:bg-blue-950/50 flex items-center justify-center text-[#5D87FF] shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  Shared With Me
                </h2>
                {syncBadge()}
              </div>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                Collaborate in real time on tasks shared with{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {currentUser?.name}
                </strong>{' '}
                ({currentUser?.email}). Changes from collaborators sync automatically without refreshing.
              </p>
            </div>
          </div>
        </div>

        {lastSyncEvent && (
          <div className="mt-4 pt-3 border-t border-[#EEF2F6] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Last live sync:{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {lastSyncEvent.actorName}
              </strong>{' '}
              — {lastSyncEvent.summary}
            </span>
            <span className="text-[11px] font-medium text-[#5D87FF]">
              {formatRelativeTime(lastSyncEvent.timestamp)}
            </span>
          </div>
        )}
      </div>

      {/* Pending Collaboration Invitations */}
      {pendingInvitations.length > 0 && (
        <div className="spike-card p-5 space-y-3 border-l-4 border-l-[#5D87FF]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#5D87FF]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pending Collaboration Invitations ({pendingInvitations.length})
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              Accept to collaborate or decline
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingInvitations.map((inv) => {
              const busy = actingInvId === inv.id;
              return (
                <div
                  key={inv.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-[#EEF2F6] dark:border-slate-800 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="badge badge-blue">
                        {inv.permission === 'edit' ? 'Can Edit' : 'View Only'}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Invited {formatRelativeTime(inv.createdAt)}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {inv.taskTitle}
                    </h4>
                    {inv.taskDescription && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                        {inv.taskDescription}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      From <strong className="text-slate-700 dark:text-slate-200">{inv.ownerName}</strong> ({inv.ownerEmail})
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDecline(inv.id)}
                      className="btn-ghost py-1.5 px-3 text-xs text-rose-600 dark:text-rose-400 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      Decline
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAccept(inv.id)}
                      className="btn-primary py-1.5 px-3.5 text-xs disabled:opacity-50"
                    >
                      {busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      Accept Invitation
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filters, Search & Sort Bar */}
      <div className="spike-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by task title, description, or owner..."
              className="form-input pl-10 text-xs sm:text-sm"
            />
          </div>

          <CustomSelect<SharedSort>
            value={sortBy}
            onChange={setSortBy}
            ariaLabel="Sort shared tasks"
            size="sm"
            leadingIcon={<ArrowUpDown className="w-3.5 h-3.5" />}
            options={[
              { value: 'recentlyShared', label: 'Sort: Recently Shared' },
              { value: 'recentlyUpdated', label: 'Sort: Recently Updated' },
              { value: 'deadline', label: 'Sort: Deadline' },
              { value: 'priority', label: 'Sort: Priority' },
            ]}
          />
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              'All',
              'Pending',
              'In Progress',
              'Completed',
              'View Only',
              'Can Edit',
            ] as SharedFilter[]
          ).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                filter === tab
                  ? 'bg-[#5D87FF] text-white shadow-sm shadow-[#5D87FF]/25'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              {tab === 'All' ? 'All Shared Tasks' : tab}
            </button>
          ))}
        </div>
      </div>

      {/* Shared Tasks Grid or Empty State */}
      {filteredAndSorted.length === 0 ? (
        <div className="spike-card p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#ECF2FF] dark:bg-blue-950/50 text-[#5D87FF] flex items-center justify-center mx-auto">
            <Share2 className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {sharedWithMeTasks.length === 0
                ? 'No shared tasks yet'
                : 'No shared tasks match your filter'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {sharedWithMeTasks.length === 0
                ? 'When another user invites you by email and you accept, the shared task appears here with real-time updates.'
                : 'Try clearing your search query or selecting "All Shared Tasks".'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            {sharedWithMeTasks.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setFilter('All');
                  setSearchQuery('');
                }}
                className="btn-primary text-xs"
              >
                Reset Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="btn-primary text-xs"
              >
                Go to My Tasks
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredAndSorted.map((task) => {
            const uid = currentUser?.id || '';
            const perm = getTaskPermission(task, uid);
            const canEdit = perm === 'edit';
            const collab = (task.sharedWith || []).find((c) => c.userId === uid);
            const isCompleted = task.status === 'Completed';
            const overdue = isTaskOverdue(task);
            const isRecentlySynced = lastSyncEvent?.taskId === task.id;

            return (
              <div
                key={task.id}
                className={`spike-card p-5 flex flex-col justify-between space-y-4 transition-all ${
                  isRecentlySynced
                    ? 'ring-2 ring-[#5D87FF]/40 border-[#5D87FF]/50'
                    : ''
                }`}
              >
                <div className="space-y-3">
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="badge badge-blue">
                        <Share2 className="w-2.5 h-2.5 mr-1" />
                        Shared
                      </span>
                      <span
                        className={`badge ${
                          canEdit ? 'badge-green' : 'badge-slate'
                        }`}
                      >
                        {canEdit ? (
                          <>
                            <Edit3 className="w-2.5 h-2.5 mr-1" />
                            Can Edit
                          </>
                        ) : (
                          <>
                            <Lock className="w-2.5 h-2.5 mr-1" />
                            View Only
                          </>
                        )}
                      </span>
                      <span className={`badge ${PRIORITY_BADGE[task.priority]}`}>
                        {task.priority}
                      </span>
                      {overdue && (
                        <span className="badge badge-red">Overdue</span>
                      )}
                    </div>

                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                        isCompleted
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : task.status === 'In Progress'
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {task.status}
                    </span>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h3
                      onClick={() => onViewTask(task)}
                      className={`text-base font-bold cursor-pointer hover:text-[#5D87FF] transition-colors ${
                        isCompleted
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {task.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                      {task.description || 'No description provided.'}
                    </p>
                  </div>

                  {/* Owner, Date Shared, Deadline, Last Updated */}
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-[#EEF2F6] dark:border-slate-800 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Owner:{' '}
                        <strong className="text-slate-800 dark:text-white">
                          {task.ownerName}
                        </strong>{' '}
                        {task.ownerEmail && (
                          <span className="text-slate-400">({task.ownerEmail})</span>
                        )}
                      </span>
                      {collab?.sharedAt && (
                        <span className="text-slate-400">
                          Joined {new Date(collab.sharedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-[#5D87FF]" />
                        Deadline:{' '}
                        <strong className={overdue ? 'text-rose-500' : ''}>
                          {task.dueDate || 'None'}
                          {task.dueTime ? ` at ${task.dueTime}` : ''}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                        <Clock className="w-3.5 h-3.5 text-[#13DEB9]" />
                        Updated by{' '}
                        <strong className="text-slate-700 dark:text-slate-200">
                          {task.lastUpdatedBy || task.ownerName}
                        </strong>{' '}
                        • {formatRelativeTime(task.lastUpdatedAt)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Footer: Collaborators + Actions */}
                <div className="pt-3 border-t border-[#EEF2F6] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <div className="flex -space-x-2">
                      {(task.sharedWith || []).slice(0, 4).map((c) => (
                        <img
                          key={c.userId}
                          src={c.avatar}
                          alt={c.name}
                          title={`${c.name} (${c.permission === 'edit' ? 'Can Edit' : 'View Only'})`}
                          className="w-6 h-6 rounded-full ring-2 ring-white dark:ring-[#151D2A] object-cover"
                        />
                      ))}
                    </div>
                    <span className="text-[11px] text-slate-400 font-medium">
                      {(task.sharedWith || []).length} collaborator
                      {(task.sharedWith || []).length === 1 ? '' : 's'}
                    </span>
                  </div>

                  {/* Action Buttons (Permission-aware) */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onViewTask(task)}
                      className="btn-ghost py-1.5 px-2.5 text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>

                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          className="btn-ghost py-1.5 px-2.5 text-xs"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#5D87FF]" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleTaskComplete(task.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer ${
                            isCompleted
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          {isCompleted ? (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              Reopen
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Complete
                            </>
                          )}
                        </button>
                      </>
                    )}

                    {currentUser?.id && (
                      <button
                        type="button"
                        onClick={() => removeSharedUser(task.id, currentUser.id)}
                        title="Leave shared task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
