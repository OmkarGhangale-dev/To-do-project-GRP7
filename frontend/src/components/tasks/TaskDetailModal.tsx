import React, { useState, useMemo } from 'react';
import {
  Calendar,
  Clock,
  Tag,
  User,
  CheckCircle2,
  Copy,
  Edit3,
  Trash2,
  AlertTriangle,
  RotateCcw,
  Share2,
  Users,
  Lock,
  Radio,
  History,
  UserX,
  XCircle,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { DeleteConfirmModal } from '../common/DeleteConfirmModal';
import { CustomSelect } from '../common/CustomSelect';
import { Task, TaskPriority, TaskStatus } from '../../types';
import { SharePermission } from '../../types/sharing';
import { useTask } from '../../context/TaskContext';

interface TaskDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  task: Task | null;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onShare?: (task: Task) => void;
}

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  isOpen,
  onClose,
  task: propTask,
  onEdit,
  onDelete,
  onShare,
}) => {
  const {
    tasks,
    outgoingInvitations,
    toggleTaskComplete,
    duplicateTask,
    moveTaskStatus,
    getTaskPermission,
    updatePermission,
    removeSharedUser,
    revokeInvitation,
    isTaskOverdue,
  } = useTask();

  const [stoppingUser, setStoppingUser] = useState<{ userId: string; name: string } | null>(null);

  // Read live task record from TaskContext so Firestore real-time updates appear immediately
  const task = propTask ? tasks.find((t) => t.id === propTask.id) || propTask : null;

  const taskPendingInvites = useMemo(() => {
    if (!task) return [];
    return outgoingInvitations.filter(
      (i) => i.taskId === task.id && i.status === 'pending'
    );
  }, [outgoingInvitations, task]);

  if (!task) return null;

  const perm = getTaskPermission(task);
  const isOwner = perm === 'owner';
  const canEdit = perm === 'owner' || perm === 'edit';
  const isViewOnly = perm === 'view';
  const isShared = (task.sharedWith || []).length > 0 || !isOwner;

  const isOverdue = isTaskOverdue(task);
  const isCompleted = task.status === 'Completed';

  const priorityStyles: Record<TaskPriority, { bg: string; text: string; border: string }> = {
    Low: {
      bg: 'bg-slate-100 dark:bg-slate-800',
      text: 'text-slate-600 dark:text-slate-300',
      border: 'border-slate-200 dark:border-slate-700',
    },
    Medium: {
      bg: 'bg-blue-50 dark:bg-blue-950/60',
      text: 'text-blue-700 dark:text-blue-300',
      border: 'border-blue-200 dark:border-blue-900',
    },
    High: {
      bg: 'bg-amber-50 dark:bg-amber-950/60',
      text: 'text-amber-700 dark:text-amber-300',
      border: 'border-amber-200 dark:border-amber-900',
    },
    Urgent: {
      bg: 'bg-rose-50 dark:bg-rose-950/60',
      text: 'text-rose-700 dark:text-rose-300',
      border: 'border-rose-200 dark:border-rose-900',
    },
  };

  const statusStyles: Record<TaskStatus, { bg: string; text: string; dot: string }> = {
    'To Do': {
      bg: 'bg-slate-100 dark:bg-slate-800',
      text: 'text-slate-700 dark:text-slate-300',
      dot: 'bg-slate-400',
    },
    'In Progress': {
      bg: 'bg-blue-50 dark:bg-blue-950/60',
      text: 'text-blue-700 dark:text-blue-300',
      dot: 'bg-blue-500',
    },
    'In Review': {
      bg: 'bg-purple-50 dark:bg-purple-950/60',
      text: 'text-purple-700 dark:text-purple-300',
      dot: 'bg-purple-500',
    },
    Completed: {
      bg: 'bg-emerald-50 dark:bg-emerald-950/60',
      text: 'text-emerald-700 dark:text-emerald-300',
      dot: 'bg-emerald-500',
    },
  };

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title="Task Details" maxWidth="xl">
        <div className="space-y-5">
          {/* Header badges */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                  statusStyles[task.status].bg
                } ${statusStyles[task.status].text}`}
              >
                <span className={`w-2 h-2 rounded-full ${statusStyles[task.status].dot}`} />
                {task.status}
              </span>

              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  priorityStyles[task.priority].bg
                } ${priorityStyles[task.priority].text} ${priorityStyles[task.priority].border}`}
              >
                {task.priority} Priority
              </span>

              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                {task.category}
              </span>

              {isShared && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#ECF2FF] text-[#5D87FF] dark:bg-blue-950/60 dark:text-blue-300">
                  <Share2 className="w-3 h-3" />
                  Shared
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isShared && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800/60">
                  <Radio className="w-3 h-3 text-[#13DEB9]" />
                  Live Sync
                </span>
              )}
              {isOverdue && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1 rounded-full border border-rose-200 dark:border-rose-900/50">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Overdue
                </span>
              )}
            </div>
          </div>

          {/* View Only Permission Notice */}
          {isViewOnly && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
              <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-800 dark:text-white">View Only Permission:</strong>{' '}
                You can inspect this shared task and see live updates, but editing, completing, or
                deleting is restricted to the owner and editors.
              </div>
            </div>
          )}

          {/* Title */}
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50 leading-snug">
              {task.title}
            </h2>
          </div>

          {/* Description */}
          <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 border border-slate-200/60 dark:border-slate-800">
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
              {task.description || 'No description provided for this task.'}
            </p>
          </div>

          {/* Metadata Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
              <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">Deadline: </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {task.dueDate || 'Not set'} {task.dueTime ? `at ${task.dueTime}` : ''}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
              <Clock className="w-4 h-4 text-slate-400 shrink-0" />
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">Last Updated: </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {task.lastUpdatedBy || task.ownerName} •{' '}
                  {new Date(task.lastUpdatedAt || task.createdAt).toLocaleString([], {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
              <User className="w-4 h-4 text-slate-400 shrink-0" />
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">Owner: </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {task.ownerName}
                </span>
                {task.ownerEmail && (
                  <span className="text-slate-400 ml-1">({task.ownerEmail})</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
              <Clock className="w-4 h-4 text-slate-400 shrink-0" />
              <div>
                <span className="font-medium text-slate-500 dark:text-slate-400">Estimate: </span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {task.estimatedHours || 4} hours
                </span>
              </div>
            </div>
          </div>

          {/* Tags */}
          {task.tags && task.tags.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                Tags
              </div>
              <div className="flex flex-wrap gap-1.5">
                {task.tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    <Tag className="w-3 h-3 text-slate-400" />
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Manage Sharing, Collaborators & Pending Invitations */}
          {(isShared || isOwner || taskPendingInvites.length > 0) && (
            <div className="p-4 rounded-xl border border-[#EEF2F6] dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#5D87FF]" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    {isOwner ? 'Manage Sharing' : 'Collaborators'} ({(task.sharedWith || []).length})
                  </h4>
                </div>
                {isOwner && onShare && (
                  <button
                    type="button"
                    onClick={() => onShare(task)}
                    className="text-xs font-semibold text-[#5D87FF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Invite Collaborator
                  </button>
                )}
              </div>

              {(task.sharedWith || []).length === 0 ? (
                <p className="text-xs text-slate-400">
                  No active collaborators yet. Click &ldquo;Invite Collaborator&rdquo; to share this task by email.
                </p>
              ) : (
                <div className="space-y-2">
                  {(task.sharedWith || []).map((collab) => (
                    <div
                      key={collab.userId}
                      className="p-2.5 rounded-lg bg-white dark:bg-[#1E2530] border border-[#EEF2F6] dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={collab.avatar}
                          alt={collab.name}
                          className="w-8 h-8 rounded-lg object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {collab.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {collab.email} • Joined {new Date(collab.sharedAt).toLocaleDateString()}
                          </div>
                        </div>
                      </div>

                      {isOwner ? (
                        <div className="flex items-center gap-2">
                          <CustomSelect<SharePermission>
                            value={collab.permission}
                            onChange={(val) =>
                              updatePermission(task.id, collab.userId, val)
                            }
                            ariaLabel={`Permission for ${collab.name}`}
                            size="sm"
                            menuMinWidth={140}
                            options={[
                              { value: 'view', label: 'View Only', dotColor: 'bg-slate-400' },
                              { value: 'edit', label: 'Can Edit', dotColor: 'bg-[#13DEB9]' },
                            ]}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setStoppingUser({ userId: collab.userId, name: collab.name })
                            }
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title="Revoke Access"
                          >
                            <UserX className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`badge ${
                            collab.permission === 'edit' ? 'badge-green' : 'badge-slate'
                          }`}
                        >
                          {collab.permission === 'edit' ? 'Can Edit' : 'View Only'}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Pending invitations for owner */}
              {isOwner && taskPendingInvites.length > 0 && (
                <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Pending Email Invitations ({taskPendingInvites.length})
                  </div>
                  {taskPendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/80 dark:bg-[#1E2530]/80 border border-amber-200/70 dark:border-amber-800/40 text-xs"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-300">
                        <strong>{inv.inviteeEmail}</strong> ({inv.permission === 'edit' ? 'Can Edit' : 'View Only'})
                      </span>
                      <button
                        type="button"
                        onClick={() => revokeInvitation(inv.id)}
                        className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" />
                        Revoke
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Status Transition Quick Selector (Hidden for View Only) */}
          {canEdit && (
            <div className="pt-1">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Update Workflow Status
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['To Do', 'In Progress', 'In Review', 'Completed'] as TaskStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => moveTaskStatus(task.id, st)}
                    className={`px-3 py-2 text-xs font-semibold rounded-xl border transition-all text-center cursor-pointer ${
                      task.status === st
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300 shadow-xs'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Activity History */}
          {task.activity && task.activity.length > 0 && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                <History className="w-3.5 h-3.5 text-[#5D87FF]" />
                Activity History
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {task.activity.map((act) => (
                  <div
                    key={act.id}
                    className="text-xs flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50"
                  >
                    <span className="text-slate-700 dark:text-slate-300">
                      <strong className="text-slate-900 dark:text-white">{act.actorName}</strong>{' '}
                      {act.action}
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {new Date(act.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Bottom Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-5 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    toggleTaskComplete(task.id);
                    onClose();
                  }}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                    isCompleted
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 hover:bg-amber-200'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs shadow-emerald-600/30'
                  }`}
                >
                  {isCompleted ? (
                    <>
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reopen Task
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark Complete
                    </>
                  )}
                </button>
              )}

              {isOwner && onShare && (
                <button
                  type="button"
                  onClick={() => onShare(task)}
                  className="px-3 py-2 text-xs font-semibold text-[#5D87FF] bg-[#ECF2FF] dark:bg-blue-950/50 border border-[#5D87FF]/25 rounded-xl hover:bg-blue-100 dark:hover:bg-blue-950/80 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  duplicateTask(task.id);
                  onClose();
                }}
                className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-slate-400" />
                Duplicate
              </button>
            </div>

            <div className="flex items-center gap-2">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(task);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 rounded-xl hover:bg-blue-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit
                </button>
              )}

              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDelete(task);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl hover:bg-rose-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {/* Stop Sharing Confirmation Dialog */}
      {stoppingUser && (
        <DeleteConfirmModal
          isOpen={true}
          onClose={() => setStoppingUser(null)}
          onConfirm={() => {
            removeSharedUser(task.id, stoppingUser.userId);
            setStoppingUser(null);
          }}
          title="Stop Sharing Task?"
          message={`Remove ${stoppingUser.name}'s access to "${task.title}"? The task will remain in your My Tasks list.`}
          confirmLabel="Remove Access"
        />
      )}
    </>
  );
};
