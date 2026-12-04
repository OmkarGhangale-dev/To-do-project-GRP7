import React, { useState, useMemo } from 'react';
import {
  GitBranch,
  Sparkles,
  Zap,
  Plus,
  Trash2,
  CheckCircle2,
  Circle,
  Clock,
  Calendar,
  AlertTriangle,
  Info,
  ListChecks,
} from 'lucide-react';
import { AiPageHeader } from '../../components/ai/AiPageHeader';
import { AiProcessingSkeleton } from '../../components/ai/AiProcessingSkeleton';
import { CustomSelect } from '../../components/common/CustomSelect';
import { TaskPriority, TaskPrefillData } from '../../types';
import {
  BreakdownCompareResponse,
  BreakdownComplexity,
  BreakdownSubtask,
} from '../../types/ai';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';

interface TaskBreakdownPageProps {
  onAddSubtaskToTasks?: (prefill: TaskPrefillData) => void;
}

type ProviderKey = 'gemini' | 'groq';

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s (${ms}ms)`;
}

export const TaskBreakdownPage: React.FC<TaskBreakdownPageProps> = ({
  onAddSubtaskToTasks,
}) => {
  const { tasks, addTask } = useTask();
  const { showToast } = useToast();

  const pendingTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'Completed'),
    [tasks]
  );

  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [complexity, setComplexity] = useState<BreakdownComplexity>('Moderate');
  const [dueDate, setDueDate] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareResult, setCompareResult] = useState<BreakdownCompareResponse | null>(null);
  const [activeProvider, setActiveProvider] = useState<ProviderKey>('gemini');
  const [editableSubtasks, setEditableSubtasks] = useState<Record<ProviderKey, BreakdownSubtask[]>>({
    gemini: [],
    groq: [],
  });
  const [isSavingBatch, setIsSavingBatch] = useState(false);

  const handleSelectWorkspaceTask = (taskId: string) => {
    setSelectedTaskId(taskId);
    const match = pendingTasks.find((t) => t.id === taskId);
    if (match) {
      setTitle(match.title);
      setDescription(match.description || '');
      setDueDate(match.dueDate || '');
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Task title required', 'Enter a task title or select an existing task.', 'warning');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await api.aiCompareBreakdown({
        title: title.trim(),
        description: description.trim(),
        complexity,
        dueDate: dueDate || undefined,
      });

      const data = res.data;
      setCompareResult(data);

      const mapSubtasks = (list: typeof data.gemini.subtasks): BreakdownSubtask[] =>
        (list || []).map((s, idx) => ({
          id: `sub-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          order: s.order ?? idx + 1,
          title: s.title,
          notes: s.notes || '',
          estimatedMinutes: Number(s.estimatedMinutes) || 30,
          suggestedPriority: (s.suggestedPriority as TaskPriority) || 'Medium',
          suggestedDueDate: s.suggestedDueDate || dueDate || '',
          completed: false,
        }));

      setEditableSubtasks({
        gemini: data.gemini.status === 'success' ? mapSubtasks(data.gemini.subtasks) : [],
        groq: data.groq.status === 'success' ? mapSubtasks(data.groq.subtasks) : [],
      });

      if (data.gemini.status !== 'success' && data.groq.status === 'success') {
        setActiveProvider('groq');
      } else {
        setActiveProvider('gemini');
      }

      showToast(
        'Breakdown Generated',
        'Review, edit, or reorder subtasks from Gemini or Groq before saving.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to generate AI breakdown.';
      setError(msg);
      showToast('Breakdown Failed', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const currentList = editableSubtasks[activeProvider] || [];

  const updateSubtaskField = (
    id: string,
    patch: Partial<BreakdownSubtask>
  ) => {
    setEditableSubtasks((prev) => ({
      ...prev,
      [activeProvider]: prev[activeProvider].map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  };

  const removeSubtask = (id: string) => {
    setEditableSubtasks((prev) => ({
      ...prev,
      [activeProvider]: prev[activeProvider].filter((item) => item.id !== id),
    }));
  };

  const handleAddSingleToModal = (sub: BreakdownSubtask) => {
    const prefill: TaskPrefillData = {
      title: sub.title,
      description: `${sub.notes}\n\n[Subtask of: ${title}]`.trim(),
      estimatedHours: Math.max(0.5, Math.round((sub.estimatedMinutes / 60) * 10) / 10),
      priority: sub.suggestedPriority,
      dueDate: sub.suggestedDueDate || dueDate || undefined,
    };

    if (onAddSubtaskToTasks) {
      onAddSubtaskToTasks(prefill);
    }
  };

  const handleAddAllSubtasksToWorkspace = async () => {
    if (currentList.length === 0) return;
    setIsSavingBatch(true);
    let created = 0;

    try {
      for (const sub of currentList) {
        const res = await addTask({
          title: sub.title,
          description: `${sub.notes}\n\n[Breakdown Step ${sub.order} for: ${title}]`.trim(),
          category: 'Operations',
          priority: sub.suggestedPriority || 'Medium',
          status: sub.completed ? 'Completed' : 'To Do',
          dueDate: sub.suggestedDueDate || dueDate || new Date().toISOString().split('T')[0],
          dueTime: '17:00',
          tags: ['AI-Breakdown'],
          estimatedHours: Math.max(0.5, Math.round((sub.estimatedMinutes / 60) * 10) / 10),
        });
        if (res) created += 1;
      }
      showToast(
        'Subtasks Saved',
        `Added ${created} of ${currentList.length} subtasks directly to your task list.`,
        'success'
      );
    } finally {
      setIsSavingBatch(false);
    }
  };

  const totalMinutes = currentList.reduce((acc, s) => acc + (s.estimatedMinutes || 0), 0);
  const completedCount = currentList.filter((s) => s.completed).length;

  return (
    <div className="space-y-6">
      <AiPageHeader
        title="AI Task Breakdown"
        description="Break large goals into ordered, actionable subtasks with durations, suggested deadlines, and priorities. Compare Gemini and Groq plans side by side before saving."
        breadcrumbLabel="AI Task Breakdown"
        icon={GitBranch}
      />

      {/* Input Form */}
      <form
        onSubmit={handleGenerate}
        className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Optional: Load Existing Pending Task
            </label>
            <CustomSelect
              value={selectedTaskId}
              onChange={handleSelectWorkspaceTask}
              placeholder="Choose a pending task or enter custom below..."
              options={[
                { value: '', label: 'Custom Task Input' },
                ...pendingTasks.map((t) => ({ value: t.id, label: t.title })),
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Complexity Depth
              </label>
              <CustomSelect
                value={complexity}
                onChange={(v) => setComplexity(v as BreakdownComplexity)}
                options={[
                  { value: 'Simple', label: 'Simple (3-4 steps)' },
                  { value: 'Moderate', label: 'Moderate (5 steps)' },
                  { value: 'Complex', label: 'Complex (6-7 steps)' },
                ]}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                Target Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Goal or Task Title *
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Launch v2.0 Onboarding & Billing Flow"
            className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Context, Scope & Constraints
          </label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe key deliverables, dependencies, or target milestones..."
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isLoading || !title.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {isLoading ? 'Generating Breakdown...' : 'Generate Dual-Engine Breakdown'}
          </button>
        </div>
      </form>

      {error && (
        <div className="spike-card p-4 border-l-4 border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isLoading && (
        <AiProcessingSkeleton
          label="Decomposing task with Google Gemini & Groq..."
          sublabel="Generating ordered subtasks, suggested deadlines, priorities, and minute estimates"
          rows={5}
        />
      )}

      {/* Dual Engine Comparison Strip */}
      {compareResult && !isLoading && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Side-by-Side Breakdown Comparison
            </h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Info className="w-3.5 h-3.5" />
              Speed is measured in ms; Structure & Clarity are automated completeness checks.
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(['gemini', 'groq'] as ProviderKey[]).map((key) => {
              const res = compareResult[key];
              const isSelected = activeProvider === key;
              const isGem = key === 'gemini';
              return (
                <div
                  key={key}
                  className={`spike-card p-5 bg-white dark:bg-[#151D2A] border-2 ${
                    isSelected
                      ? 'border-[#5D87FF]'
                      : 'border-transparent dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        {isGem ? (
                          <Sparkles className="w-4 h-4 text-[#5D87FF]" />
                        ) : (
                          <Zap className="w-4 h-4 text-amber-500" />
                        )}
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          {isGem ? 'Google Gemini' : 'Groq'}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono">
                          {res.model}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {res.status === 'success'
                          ? `${editableSubtasks[key].length} subtasks • ${formatMs(res.responseTimeMs)}`
                          : 'Provider failed'}
                      </p>
                    </div>

                    {res.status === 'success' && (
                      <button
                        type="button"
                        onClick={() => setActiveProvider(key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                          isSelected
                            ? 'bg-[#5D87FF] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isSelected ? 'Editing These Subtasks' : 'Select This Plan'}
                      </button>
                    )}
                  </div>

                  {res.status === 'error' ? (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300">
                      {res.error || 'Request failed'}
                    </div>
                  ) : (
                    <>
                      {res.metrics && (
                        <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 mb-3 text-center">
                          <div>
                            <span className="block text-[10px] uppercase font-semibold text-slate-400">
                              Speed
                            </span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {formatMs(res.metrics.speedMs)}
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] uppercase font-semibold text-slate-400">
                              Structure
                            </span>
                            <span className="text-xs font-bold text-emerald-600">
                              {res.metrics.accuracy}/10
                            </span>
                          </div>
                          <div>
                            <span className="block text-[10px] uppercase font-semibold text-slate-400">
                              Clarity
                            </span>
                            <span className="text-xs font-bold text-[#5D87FF]">
                              {res.metrics.clarity}/10
                            </span>
                          </div>
                        </div>
                      )}
                      <p className="text-xs text-slate-600 dark:text-slate-300 italic">
                        "{res.summary}"
                      </p>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Interactive Subtask Review & Save Panel */}
          <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ListChecks className="w-4 h-4 text-[#5D87FF]" />
                  Review & Edit Subtasks ({activeProvider === 'gemini' ? 'Google Gemini' : 'Groq'})
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {currentList.length} subtasks • Total estimated time:{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {totalMinutes} mins ({(totalMinutes / 60).toFixed(1)}h)
                  </span>{' '}
                  • Checked: {completedCount}/{currentList.length}
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddAllSubtasksToWorkspace}
                disabled={isSavingBatch || currentList.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {isSavingBatch
                  ? 'Saving to Firestore...'
                  : `Add All ${currentList.length} Subtasks to Workspace`}
              </button>
            </div>

            {currentList.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                No subtasks available for this provider.
              </p>
            ) : (
              <div className="space-y-3">
                {currentList.map((sub, idx) => (
                  <div
                    key={sub.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/50 dark:bg-slate-900/40 space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => updateSubtaskField(sub.id, { completed: !sub.completed })}
                        className="mt-1 text-slate-400 hover:text-[#5D87FF] cursor-pointer"
                        title="Toggle checklist state"
                      >
                        {sub.completed ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>

                      <div className="flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#ECF2FF] text-[#5D87FF] dark:bg-blue-950/60">
                            Step {idx + 1}
                          </span>
                          <input
                            type="text"
                            value={sub.title}
                            onChange={(e) => updateSubtaskField(sub.id, { title: e.target.value })}
                            className={`flex-1 min-w-[200px] px-2.5 py-1 rounded-lg border border-transparent hover:border-slate-200 focus:border-[#5D87FF] bg-transparent text-sm font-semibold text-slate-900 dark:text-white focus:outline-none ${
                              sub.completed ? 'line-through opacity-60' : ''
                            }`}
                          />
                        </div>

                        <textarea
                          rows={2}
                          value={sub.notes}
                          onChange={(e) => updateSubtaskField(sub.id, { notes: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200/70 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-[#5D87FF]"
                        />

                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="inline-flex items-center gap-1.5 text-slate-500">
                            <Clock className="w-3.5 h-3.5" />
                            <input
                              type="number"
                              min={5}
                              max={1440}
                              value={sub.estimatedMinutes}
                              onChange={(e) =>
                                updateSubtaskField(sub.id, {
                                  estimatedMinutes: Math.max(5, Number(e.target.value) || 15),
                                })
                              }
                              className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                            />
                            mins
                          </label>

                          <label className="inline-flex items-center gap-1.5 text-slate-500">
                            <Calendar className="w-3.5 h-3.5" />
                            <input
                              type="date"
                              value={sub.suggestedDueDate || ''}
                              onChange={(e) =>
                                updateSubtaskField(sub.id, { suggestedDueDate: e.target.value })
                              }
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                            />
                          </label>

                          <select
                            value={sub.suggestedPriority}
                            onChange={(e) =>
                              updateSubtaskField(sub.id, {
                                suggestedPriority: e.target.value as TaskPriority,
                              })
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                          >
                            <option value="Urgent">Urgent</option>
                            <option value="High">High</option>
                            <option value="Medium">Medium</option>
                            <option value="Low">Low</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {onAddSubtaskToTasks && (
                          <button
                            type="button"
                            onClick={() => handleAddSingleToModal(sub)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#ECF2FF] text-[#5D87FF] hover:bg-[#5D87FF] hover:text-white transition-colors cursor-pointer"
                            title="Open in New Task Modal"
                          >
                            + Add Task
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeSubtask(sub.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                          title="Remove subtask"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
