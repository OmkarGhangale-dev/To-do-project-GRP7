import React, { useState, useEffect } from 'react';
import { Plus, X, Calendar, Clock, Tag, AlertTriangle, RefreshCw } from 'lucide-react';
import { Modal } from '../common/Modal';
import { CustomSelect } from '../common/CustomSelect';
import { Task, TaskPriority, TaskStatus, TaskCategory, TaskPrefillData } from '../../types';
import { useTask } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../services/api';

interface TaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  taskToEdit?: Task | null;
  defaultDate?: string;
  defaultStatus?: TaskStatus;
  prefillData?: TaskPrefillData | null;
}

const CATEGORIES: TaskCategory[] = [
  'Development',
  'Design',
  'Marketing',
  'Research',
  'Operations',
  'Productivity',
];

const PRIORITIES: TaskPriority[] = ['Low', 'Medium', 'High', 'Urgent'];
const STATUSES: TaskStatus[] = ['To Do', 'In Progress', 'In Review', 'Completed'];

export const TaskModal: React.FC<TaskModalProps> = ({
  isOpen,
  onClose,
  taskToEdit,
  defaultDate,
  defaultStatus = 'To Do',
  prefillData,
}) => {
  const { tasks, addTask, updateTask, users } = useTask();
  const { currentUser } = useAuth();
  const defaultAssignee = currentUser?.name || 'Me';

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TaskCategory>('Development');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [status, setStatus] = useState<TaskStatus>('To Do');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('17:00');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [assignedTo, setAssignedTo] = useState(defaultAssignee);
  const [estimatedHours, setEstimatedHours] = useState(4);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadedVersion, setLoadedVersion] = useState<number | undefined>(undefined);
  const [conflictTask, setConflictTask] = useState<Task | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (taskToEdit) {
      setTitle(taskToEdit.title);
      setDescription(taskToEdit.description);
      setCategory(taskToEdit.category);
      setPriority(taskToEdit.priority);
      setStatus(taskToEdit.status);
      setDueDate(taskToEdit.dueDate);
      setDueTime(taskToEdit.dueTime || '17:00');
      setTags(taskToEdit.tags || []);
      setAssignedTo(taskToEdit.assignedTo || defaultAssignee);
      setEstimatedHours(taskToEdit.estimatedHours || 4);
      setLoadedVersion(taskToEdit.version || 1);
    } else if (prefillData) {
      setTitle(prefillData.title || '');
      setDescription(prefillData.description || '');
      setCategory(prefillData.category || 'Development');
      setPriority(prefillData.priority || 'Medium');
      setStatus(defaultStatus);
      setDueDate(prefillData.dueDate || defaultDate || new Date().toISOString().split('T')[0]);
      setDueTime('17:00');
      setTags(prefillData.tags && prefillData.tags.length > 0 ? prefillData.tags : ['AI-Generated']);
      setAssignedTo(defaultAssignee);
      setEstimatedHours(prefillData.estimatedHours || 4);
      setLoadedVersion(undefined);
    } else {
      setTitle('');
      setDescription('');
      setCategory('Development');
      setPriority('Medium');
      setStatus(defaultStatus);
      setDueDate(defaultDate || new Date().toISOString().split('T')[0]);
      setDueTime('17:00');
      setTags(['Frontend']);
      setAssignedTo(defaultAssignee);
      setEstimatedHours(4);
      setLoadedVersion(undefined);
    }
    setConflictTask(null);
    setErrors({});
  }, [taskToEdit, prefillData, isOpen, defaultDate, defaultStatus, defaultAssignee]);

  // Real-time concurrent edit detection: if another collaborator updates this task while modal is open
  useEffect(() => {
    if (!isOpen || !taskToEdit || loadedVersion === undefined) return;
    const live = tasks.find((t) => t.id === taskToEdit.id);
    if (live && (live.version || 1) > loadedVersion) {
      setConflictTask(live);
    }
  }, [isOpen, taskToEdit, tasks, loadedVersion]);

  const handleLoadLatest = () => {
    if (!conflictTask) return;
    setTitle(conflictTask.title);
    setDescription(conflictTask.description);
    setCategory(conflictTask.category);
    setPriority(conflictTask.priority);
    setStatus(conflictTask.status);
    setDueDate(conflictTask.dueDate);
    setDueTime(conflictTask.dueTime || '17:00');
    setTags(conflictTask.tags || []);
    setAssignedTo(conflictTask.assignedTo || defaultAssignee);
    setEstimatedHours(conflictTask.estimatedHours || 4);
    setLoadedVersion(conflictTask.version || 1);
    setConflictTask(null);
  };

  const handleAddTag = (e: React.KeyboardEvent | React.MouseEvent) => {
    if ('key' in e && e.key !== 'Enter') return;
    e.preventDefault();
    const cleanTag = tagInput.trim();
    if (cleanTag && !tags.includes(cleanTag)) {
      setTags([...tags, cleanTag]);
      setTagInput('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((t) => t !== tagToRemove));
  };

  const handleSubmit = async (e: React.FormEvent, forceOverwrite = false) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};

    if (!title.trim()) {
      newErrors.title = 'Task title is required';
    }
    if (!dueDate) {
      newErrors.dueDate = 'Due date is required';
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setIsSaving(true);
    try {
      if (taskToEdit) {
        const ok = await updateTask(
          taskToEdit.id,
          {
            title: title.trim(),
            description: description.trim(),
            category,
            priority,
            status,
            dueDate,
            dueTime,
            tags,
            assignedTo,
            estimatedHours,
          },
          forceOverwrite
        );
        if (ok) onClose();
      } else {
        await addTask({
          title: title.trim(),
          description: description.trim(),
          category,
          priority,
          status,
          dueDate,
          dueTime,
          tags,
          assignedTo,
          estimatedHours,
        });
        onClose();
      }
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.latestTask) {
        const live = tasks.find((t) => t.id === taskToEdit?.id);
        if (live) setConflictTask(live);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const assigneeOptions =
    users.length > 0
      ? users.map((u) => ({
          value: u.name,
          label: `${u.name} (${u.department})`,
        }))
      : [{ value: defaultAssignee, label: `${defaultAssignee} (Me)` }];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={taskToEdit ? 'Edit Task' : 'Create New Task'}
      subtitle={
        taskToEdit
          ? 'Modify details and timeline for this task'
          : 'Define details, schedule, and team assignment'
      }
      maxWidth="xl"
    >
      <form onSubmit={(e) => handleSubmit(e, false)} className="space-y-4.5">
        {/* Live Concurrent Edit Conflict Banner */}
        {conflictTask && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <strong>Concurrent Update Detected:</strong>{' '}
                {conflictTask.lastUpdatedBy || 'A collaborator'} modified this task while you were editing it.
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleLoadLatest}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Load Latest
              </button>
              <button
                type="button"
                onClick={(e) => handleSubmit(e, true)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
              >
                Overwrite Anyway
              </button>
            </div>
          </div>
        )}

        {/* Title */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
            Task Title <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (errors.title) setErrors((prev) => ({ ...prev, title: '' }));
            }}
            placeholder="e.g. Implement authentication middleware"
            className={`w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all ${
              errors.title
                ? 'border-rose-400 dark:border-rose-500/80'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          />
          {errors.title && (
            <p className="text-xs text-rose-500 mt-1 font-medium">{errors.title}</p>
          )}
        </div>

        {/* Description */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
            Description
          </label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Provide context, acceptance criteria, or relevant links..."
            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all resize-none"
          />
        </div>

        {/* Category & Priority Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Category
            </label>
            <CustomSelect<TaskCategory>
              value={category}
              onChange={setCategory}
              ariaLabel="Task Category"
              options={CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Priority
            </label>
            <CustomSelect<TaskPriority>
              value={priority}
              onChange={setPriority}
              ariaLabel="Task Priority"
              options={PRIORITIES.map((prio) => ({
                value: prio,
                label: `${prio} Priority`,
                dotColor:
                  prio === 'Urgent'
                    ? 'bg-[#FA896B]'
                    : prio === 'High'
                    ? 'bg-[#FFAE1F]'
                    : prio === 'Medium'
                    ? 'bg-[#5D87FF]'
                    : 'bg-slate-400',
              }))}
            />
          </div>
        </div>

        {/* Due Date & Time Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Due Date <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  if (errors.dueDate) setErrors((prev) => ({ ...prev, dueDate: '' }));
                }}
                className={`w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border rounded-xl text-sm text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all ${
                  errors.dueDate
                    ? 'border-rose-400 dark:border-rose-500/80'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
              <Calendar className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
            </div>
            {errors.dueDate && (
              <p className="text-xs text-rose-500 mt-1 font-medium">{errors.dueDate}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Due Time
            </label>
            <div className="relative">
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-all"
              />
              <Clock className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Status & Assignee Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Workflow Status
            </label>
            <CustomSelect<TaskStatus>
              value={status}
              onChange={setStatus}
              ariaLabel="Workflow Status"
              options={STATUSES.map((st) => ({
                value: st,
                label: st,
                dotColor:
                  st === 'Completed'
                    ? 'bg-[#13DEB9]'
                    : st === 'In Review'
                    ? 'bg-[#49BEFF]'
                    : st === 'In Progress'
                    ? 'bg-[#5D87FF]'
                    : 'bg-slate-400',
              }))}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Assignee
            </label>
            <CustomSelect
              value={assignedTo}
              onChange={setAssignedTo}
              ariaLabel="Assignee"
              options={assigneeOptions}
            />
          </div>
        </div>

        {/* Tags */}
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
            Tags (Optional)
          </label>
          <div className="flex flex-wrap items-center gap-2 p-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 rounded-lg text-xs font-medium"
              >
                <Tag className="w-3 h-3" />
                {tag}
                <button
                  type="button"
                  onClick={() => handleRemoveTag(tag)}
                  className="hover:text-rose-600 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <div className="flex-1 min-w-[120px] flex items-center">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleAddTag}
                placeholder="Type tag & press Enter..."
                className="w-full bg-transparent border-none text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden px-1 py-1"
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="p-1 rounded text-slate-400 hover:text-blue-600 transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/60 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 rounded-xl shadow-xs shadow-blue-600/30 transition-all flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : taskToEdit ? 'Save Changes' : 'Create Task'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
