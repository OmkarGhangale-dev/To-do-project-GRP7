import React, { useState, useMemo } from 'react';
import {
  Zap,
  Sparkles,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  AlertTriangle,
  Info,
  FileText,
  Layers,
  Calendar,
  User,
} from 'lucide-react';
import { AiPageHeader } from '../../components/ai/AiPageHeader';
import { AiProcessingSkeleton } from '../../components/ai/AiProcessingSkeleton';
import { TaskPriority } from '../../types';
import { ActionIQCompareResponse, ActionIQExtractedTask } from '../../types/ai';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';

type ProviderKey = 'gemini' | 'groq';
type ActionMode = 'workspace' | 'notes';

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s (${ms}ms)`;
}

export const ActionIQPage: React.FC = () => {
  const { tasks, addTask } = useTask();
  const { showToast } = useToast();

  const pendingTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'Completed'),
    [tasks]
  );

  const [mode, setMode] = useState<ActionMode>('workspace');
  const [notesText, setNotesText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareResult, setCompareResult] = useState<ActionIQCompareResponse | null>(null);
  const [activeProvider, setActiveProvider] = useState<ProviderKey>('gemini');
  const [editableActions, setEditableActions] = useState<
    Record<ProviderKey, ActionIQExtractedTask[]>
  >({
    gemini: [],
    groq: [],
  });
  const [isCreating, setIsCreating] = useState(false);

  const handleAnalyze = async () => {
    if (mode === 'notes' && !notesText.trim()) {
      showToast('Notes required', 'Paste meeting notes, chat threads, or emails first.', 'warning');
      return;
    }
    if (mode === 'workspace' && pendingTasks.length === 0) {
      showToast(
        'No pending tasks',
        'Switch to Meeting Notes mode or add a task to your workspace.',
        'warning'
      );
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await api.aiCompareActionIQ({
        mode,
        notesText: mode === 'notes' ? notesText.trim() : undefined,
        tasks:
          mode === 'workspace'
            ? pendingTasks.map((t) => ({
                id: t.id,
                title: t.title,
                description: t.description || '',
                dueDate: t.dueDate || null,
                priority: t.priority,
                status: t.status,
                category: t.category,
              }))
            : undefined,
      });

      const data = res.data;
      setCompareResult(data);
      setEditableActions({
        gemini: data.gemini.status === 'success' ? data.gemini.actions : [],
        groq: data.groq.status === 'success' ? data.groq.actions : [],
      });

      if (data.gemini.status !== 'success' && data.groq.status === 'success') {
        setActiveProvider('groq');
      } else {
        setActiveProvider('gemini');
      }

      showToast(
        'ActionIQ Complete',
        'Review recommended actions, edit details, and select items to create.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'ActionIQ analysis failed.';
      setError(msg);
      showToast('ActionIQ Failed', msg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const currentActions = editableActions[activeProvider] || [];
  const selectedActions = currentActions.filter((a) => a.selected);

  const updateAction = (id: string, patch: Partial<ActionIQExtractedTask>) => {
    setEditableActions((prev) => ({
      ...prev,
      [activeProvider]: prev[activeProvider].map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  };

  const removeAction = (id: string) => {
    setEditableActions((prev) => ({
      ...prev,
      [activeProvider]: prev[activeProvider].filter((item) => item.id !== id),
    }));
  };

  const toggleAll = (selected: boolean) => {
    setEditableActions((prev) => ({
      ...prev,
      [activeProvider]: prev[activeProvider].map((a) => ({ ...a, selected })),
    }));
  };

  const handleCreateSelectedTasks = async () => {
    if (selectedActions.length === 0) {
      showToast('Nothing selected', 'Select at least one action item to convert.', 'info');
      return;
    }

    setIsCreating(true);
    let created = 0;
    try {
      for (const action of selectedActions) {
        const descParts = [
          action.description?.trim() || '',
          action.reason?.trim() ? `Why it matters: ${action.reason.trim()}` : '',
        ].filter(Boolean);

        const createdTask = await addTask({
          title: action.title,
          description: descParts.join('\n\n'),
          category: 'Operations',
          priority: action.priority || 'Medium',
          status: 'To Do',
          dueDate: action.deadline || new Date().toISOString().split('T')[0],
          dueTime: '17:00',
          assignedTo: action.assignee || undefined,
          tags: ['ActionIQ'],
          estimatedHours: 2,
        });

        if (createdTask) created += 1;
      }

      showToast(
        'Tasks Created',
        `Converted ${created} selected action${created === 1 ? '' : 's'} into real workspace tasks.`,
        'success'
      );
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <AiPageHeader
        title="ActionIQ AI"
        description="Analyze your live workspace tasks or meeting notes to recommend practical next actions with clear rationale. Review, edit, and convert chosen recommendations into real tasks."
        breadcrumbLabel="ActionIQ AI"
        icon={Zap}
      />

      {/* Mode Switcher & Input */}
      <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMode('workspace')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'workspace'
                ? 'bg-[#5D87FF] text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Layers className="w-4 h-4" />
            Analyze Pending Tasks ({pendingTasks.length})
          </button>

          <button
            type="button"
            onClick={() => setMode('notes')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              mode === 'notes'
                ? 'bg-[#5D87FF] text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <FileText className="w-4 h-4" />
            Extract From Meeting / Notes
          </button>
        </div>

        {mode === 'workspace' ? (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
            ActionIQ will examine all{' '}
            <span className="font-bold text-slate-900 dark:text-white">{pendingTasks.length}</span>{' '}
            pending tasks, deadlines, and descriptions in your Firestore workspace and recommend concrete
            follow-up actions or unblocking steps you can convert into tasks.
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Meeting Notes, Slack Thread, or Project Update *
            </label>
            <textarea
              rows={5}
              value={notesText}
              onChange={(e) => setNotesText(e.target.value)}
              placeholder="Paste unstructured notes here... e.g., Priya will finalize API schema by Friday; we still need someone to audit mobile responsiveness before Monday release."
              className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
            />
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={isLoading || (mode === 'notes' ? !notesText.trim() : pendingTasks.length === 0)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Zap className="w-4 h-4" />
            {isLoading ? 'Extracting Actions...' : 'Run ActionIQ (Gemini vs Groq)'}
          </button>
        </div>
      </div>

      {error && (
        <div className="spike-card p-4 border-l-4 border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isLoading && (
        <AiProcessingSkeleton
          label="Identifying practical actions with Google Gemini & Groq..."
          sublabel="Generating recommendations, rationales, priorities, and target dates"
          rows={4}
        />
      )}

      {compareResult && !isLoading && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Side-by-Side Action Recommendations
            </h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Info className="w-3.5 h-3.5" />
              Speed is measured in ms; Quality & Clarity are automated completeness checks.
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
                          ? `${editableActions[key].length} recommendations • ${formatMs(
                              res.responseTimeMs
                            )}`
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
                        {isSelected ? 'Editing These Actions' : 'Review These Actions'}
                      </button>
                    )}
                  </div>

                  {res.status === 'error' ? (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300">
                      {res.error || 'Provider request failed'}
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
                              Quality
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
                      {res.summary && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">{res.summary}</p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Interactive Actions List */}
          <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  Action Candidates ({activeProvider === 'gemini' ? 'Google Gemini' : 'Groq'})
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedActions.length} of {currentActions.length} selected to create as tasks
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleAll(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => toggleAll(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleCreateSelectedTasks}
                  disabled={isCreating || selectedActions.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {isCreating
                    ? 'Creating Tasks...'
                    : `Create ${selectedActions.length} Selected Task${
                        selectedActions.length === 1 ? '' : 's'
                      }`}
                </button>
              </div>
            </div>

            {currentActions.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                No action items generated for this provider.
              </p>
            ) : (
              <div className="space-y-3">
                {currentActions.map((act) => (
                  <div
                    key={act.id}
                    className={`p-4 rounded-xl border transition-colors ${
                      act.selected
                        ? 'border-[#5D87FF]/50 bg-[#ECF2FF]/20 dark:bg-blue-950/15'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 opacity-75'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => updateAction(act.id, { selected: !act.selected })}
                        className="mt-1 text-[#5D87FF] cursor-pointer"
                      >
                        {act.selected ? (
                          <CheckSquare className="w-5 h-5" />
                        ) : (
                          <Square className="w-5 h-5 text-slate-400" />
                        )}
                      </button>

                      <div className="flex-1 space-y-2">
                        <input
                          type="text"
                          value={act.title}
                          onChange={(e) => updateAction(act.id, { title: e.target.value })}
                          className="w-full px-2.5 py-1 rounded-lg border border-transparent hover:border-slate-200 focus:border-[#5D87FF] bg-transparent text-sm font-bold text-slate-900 dark:text-white focus:outline-none"
                        />

                        {act.reason && (
                          <p className="text-xs text-[#5D87FF] bg-[#ECF2FF]/70 dark:bg-blue-950/40 px-2.5 py-1.5 rounded-lg">
                            <span className="font-bold">Why it matters: </span>
                            {act.reason}
                          </p>
                        )}

                        <textarea
                          rows={2}
                          value={act.description}
                          onChange={(e) => updateAction(act.id, { description: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-[#5D87FF]"
                        />

                        <div className="flex flex-wrap items-center gap-3 text-xs">
                          <label className="inline-flex items-center gap-1.5 text-slate-500">
                            <User className="w-3.5 h-3.5" />
                            <input
                              type="text"
                              value={act.assignee || ''}
                              onChange={(e) =>
                                updateAction(act.id, { assignee: e.target.value || null })
                              }
                              placeholder="Assignee (optional)"
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 w-36"
                            />
                          </label>

                          <label className="inline-flex items-center gap-1.5 text-slate-500">
                            <Calendar className="w-3.5 h-3.5" />
                            <input
                              type="date"
                              value={act.deadline || ''}
                              onChange={(e) =>
                                updateAction(act.id, { deadline: e.target.value || null })
                              }
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                            />
                          </label>

                          <select
                            value={act.priority}
                            onChange={(e) =>
                              updateAction(act.id, { priority: e.target.value as TaskPriority })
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

                      <button
                        type="button"
                        onClick={() => removeAction(act.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                        title="Dismiss action"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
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
