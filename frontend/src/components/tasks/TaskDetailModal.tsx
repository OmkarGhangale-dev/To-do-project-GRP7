import React, { useState, useEffect } from 'react';
import {
  Calendar,
  Clock,
  Tag,
  User,
  CheckCircle2,
  Circle,
  Copy,
  Edit3,
  Trash2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Plus,
  Check,
  X,
  ListChecks,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { Task, Subtask, TaskPriority, TaskStatus } from '../../types';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';

interface TaskDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  task: Task | null;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onOpenAIBreakdown?: (task: Task) => void;
}

export const TaskDetailModal: React.FC<TaskDetailModalProps> = ({
  isOpen,
  onClose,
  task,
  onEdit,
  onDelete,
  onOpenAIBreakdown,
}) => {
  const {
    tasks,
    toggleTaskComplete,
    duplicateTask,
    moveTaskStatus,
    fetchSubtasks,
    saveSubtasks,
    toggleSubtaskComplete,
    editSubtaskTitle,
    removeSubtask,
  } = useTask();
  const { showToast } = useToast();

  // Keep task metadata synchronized live (e.g. auto-completion when all subtasks are checked)
  const liveTask = task ? tasks.find((t) => t.id === task.id) || task : null;

  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [loadingSubtasks, setLoadingSubtasks] = useState(false);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [editingSubtaskId, setEditingSubtaskId] = useState<string | null>(null);
  const [editingSubtaskValue, setEditingSubtaskValue] = useState('');

  useEffect(() => {
    if (!isOpen || !task) {
      setSubtasks([]);
      setNewSubtaskTitle('');
      setEditingSubtaskId(null);
      return;
    }
    let active = true;
    setLoadingSubtasks(true);
    fetchSubtasks(task.id)
      .then((list) => {
        if (active) setSubtasks(list);
      })
      .catch(() => {
        if (active) setSubtasks([]);
      })
      .finally(() => {
        if (active) setLoadingSubtasks(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, task?.id, fetchSubtasks]);

  if (!task || !liveTask) return null;

  const taskStatus = liveTask.status;
  const completedSubCount = subtasks.filter((s) => s.completed).length;
  const subtaskProgress =
    subtasks.length > 0 ? Math.round((completedSubCount / subtasks.length) * 100) : 0;

  const handleAddManualSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newSubtaskTitle.trim();
    if (!clean) {
      showToast('Invalid Subtask', 'Subtask title cannot be empty.', 'error');
      return;
    }
    try {
      const res = await saveSubtasks(task.id, [{ title: clean, aiProvider: 'manual' }]);
      setSubtasks(res.allSubtasks);
      setNewSubtaskTitle('');
    } catch (err: any) {
      showToast('Could Not Add Subtask', err?.message || 'Duplicate or invalid subtask.', 'error');
    }
  };

  const handleToggleSub = async (sub: Subtask) => {
    try {
      const updatedList = await toggleSubtaskComplete(task.id, sub.id, !sub.completed);
      setSubtasks(updatedList);
    } catch (err: any) {
      showToast('Error', err?.message || 'Could not update subtask.', 'error');
    }
  };

  const handleSaveEditSub = async (subId: string) => {
    const clean = editingSubtaskValue.trim();
    if (!clean) {
      showToast('Invalid Title', 'Subtask title cannot be empty.', 'error');
      return;
    }
    try {
      const updatedList = await editSubtaskTitle(task.id, subId, clean);
      setSubtasks(updatedList);
      setEditingSubtaskId(null);
    } catch (err: any) {
      showToast('Update Failed', err?.message || 'Could not rename subtask.', 'error');
    }
  };

  const handleDeleteSub = async (subId: string) => {
    try {
      const updatedList = await removeSubtask(task.id, subId);
      setSubtasks(updatedList);
    } catch (err: any) {
      showToast('Delete Failed', err?.message || 'Could not remove subtask.', 'error');
    }
  };

  const todayStr = new Date().toISOString().split('T')[0];
  const isOverdue = taskStatus !== 'Completed' && liveTask.dueDate < todayStr;
  const isCompleted = taskStatus === 'Completed';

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
    <Modal isOpen={isOpen} onClose={onClose} title="Task Details" maxWidth="xl">
      <div className="space-y-5">
        {/* Header badges */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                statusStyles[taskStatus].bg
              } ${statusStyles[taskStatus].text}`}
            >
              <span className={`w-2 h-2 rounded-full ${statusStyles[taskStatus].dot}`} />
              {taskStatus}
            </span>

            <span
              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${priorityStyles[task.priority].bg
                } ${priorityStyles[task.priority].text} ${priorityStyles[task.priority].border}`}
            >
              {task.priority} Priority
            </span>

            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {task.category}
            </span>
          </div>

          {isOverdue && (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1 rounded-full border border-rose-200 dark:border-rose-900/50">
              <AlertTriangle className="w-3.5 h-3.5" />
              Overdue
            </span>
          )}
        </div>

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
                {task.dueDate} {task.dueTime ? `at ${task.dueTime}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
            <Clock className="w-4 h-4 text-slate-400 shrink-0" />
            <div>
              <span className="font-medium text-slate-500 dark:text-slate-400">Created: </span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {new Date(task.createdAt).toLocaleDateString()}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-slate-600 dark:text-slate-400">
            <User className="w-4 h-4 text-slate-400 shrink-0" />
            <div>
              <span className="font-medium text-slate-500 dark:text-slate-400">Assignee: </span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {task.assignedTo || task.ownerName}
              </span>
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

        {/* Subtasks & Completion Progress */}
        <div className="pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-[#5D87FF]" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Subtasks & Progress
              </span>
              {subtasks.length > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#ECF2FF] text-[#5D87FF] dark:bg-blue-950/60 dark:text-blue-300">
                  {completedSubCount}/{subtasks.length} ({subtaskProgress}%)
                </span>
              )}
            </div>

            {onOpenAIBreakdown && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAIBreakdown(task);
                }}
                className="px-3 py-1.5 text-xs font-bold text-white bg-gradient-to-r from-[#5D87FF] to-indigo-600 hover:from-[#4570EA] hover:to-indigo-700 rounded-lg shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                AI Task Breakdown
              </button>
            )}
          </div>

          {subtasks.length > 0 && (
            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                style={{ width: `${subtaskProgress}%` }}
                className="h-full bg-gradient-to-r from-[#5D87FF] to-[#13DEB9] transition-all duration-300"
              />
            </div>
          )}

          {loadingSubtasks ? (
            <div className="text-xs text-slate-400 py-2">Loading subtasks...</div>
          ) : subtasks.length === 0 ? (
            <div className="text-xs text-slate-400 py-2">
              No subtasks yet. Add one manually below or use AI Task Breakdown.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
              {subtasks.map((sub) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40"
                >
                  {editingSubtaskId === sub.id ? (
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={editingSubtaskValue}
                        onChange={(e) => setEditingSubtaskValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEditSub(sub.id);
                          }
                        }}
                        className="flex-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-900 border border-[#5D87FF] rounded-lg text-slate-900 dark:text-slate-100 focus:outline-hidden"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveEditSub(sub.id)}
                        className="p-1 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg cursor-pointer"
                        title="Save"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSubtaskId(null)}
                        className="p-1 text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleSub(sub)}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        {sub.completed ? (
                          <CheckCircle2 className="w-4 h-4 text-[#13DEB9] shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-400 hover:text-[#5D87FF] shrink-0" />
                        )}
                        <span
                          className={`text-xs sm:text-sm truncate ${sub.completed
                            ? 'line-through text-slate-400'
                            : 'text-slate-800 dark:text-slate-200 font-medium'
                            }`}
                        >
                          {sub.title}
                        </span>
                        {sub.aiProvider && sub.aiProvider !== 'manual' && (
                          <span className="hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-[#5D87FF] dark:bg-blue-950/60 dark:text-blue-300 shrink-0">
                            {sub.aiProvider}
                          </span>
                        )}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSubtaskId(sub.id);
                            setEditingSubtaskValue(sub.title);
                          }}
                          className="p-1 text-slate-400 hover:text-[#5D87FF] rounded-lg hover:bg-white dark:hover:bg-slate-700 transition-colors cursor-pointer"
                          title="Edit subtask"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSub(sub.id)}
                          className="p-1 text-slate-400 hover:text-rose-500 rounded-lg hover:bg-white dark:hover:bg-slate-700 transition-colors cursor-pointer"
                          title="Delete subtask"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Add Manual Subtask */}
          <form onSubmit={handleAddManualSubtask} className="flex items-center gap-2">
            <input
              type="text"
              value={newSubtaskTitle}
              onChange={(e) => setNewSubtaskTitle(e.target.value)}
              placeholder="Add a subtask..."
              className="flex-1 px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:border-[#5D87FF]"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white text-xs font-semibold rounded-xl transition-colors flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>

        {/* Status Transition Quick Selector */}
        <div className="pt-2">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
            Update Workflow Status
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['To Do', 'In Progress', 'In Review', 'Completed'] as TaskStatus[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => moveTaskStatus(task.id, st)}
                className={`px-3 py-2 text-xs font-semibold rounded-xl border transition-all text-center ${
                  taskStatus === st
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300 shadow-xs'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {/* Bottom Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                toggleTaskComplete(task.id);
                onClose();
              }}
              className={`px-3.5 py-2 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ${isCompleted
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

            <button
              type="button"
              onClick={() => {
                duplicateTask(task.id);
                onClose();
              }}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              Duplicate
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(task);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 rounded-xl hover:bg-blue-100 transition-colors flex items-center gap-1.5"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onDelete(task);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl hover:bg-rose-100 transition-colors flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
