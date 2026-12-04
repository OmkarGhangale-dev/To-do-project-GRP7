import React, { useState, useMemo } from 'react';
import {
  Wand2,
  Sparkles,
  Zap,
  Copy,
  Check,
  AlertTriangle,
  Info,
  Save,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { AiPageHeader } from '../../components/ai/AiPageHeader';
import { AiProcessingSkeleton } from '../../components/ai/AiProcessingSkeleton';
import { CustomSelect } from '../../components/common/CustomSelect';
import { TaskPrefillData } from '../../types';
import { DescriptionImproveCompareResponse } from '../../types/ai';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';

interface TaskDescriptionImproverPageProps {
  onCreateTaskFromImproved?: (prefill: TaskPrefillData) => void;
}

type ProviderKey = 'gemini' | 'groq';
type FocusOption = 'balanced' | 'clarity' | 'details' | 'actionable';

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s (${ms}ms)`;
}

export const TaskDescriptionImproverPage: React.FC<TaskDescriptionImproverPageProps> = ({
  onCreateTaskFromImproved,
}) => {
  const { tasks, updateTask } = useTask();
  const { showToast } = useToast();

  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [originalText, setOriginalText] = useState('');
  const [focus, setFocus] = useState<FocusOption>('balanced');

  const [isImproving, setIsImproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareResult, setCompareResult] =
    useState<DescriptionImproveCompareResponse | null>(null);
  const [activeProvider, setActiveProvider] = useState<ProviderKey>('gemini');
  const [editedDrafts, setEditedDrafts] = useState<Record<ProviderKey, string>>({
    gemini: '',
    groq: '',
  });
  const [copied, setCopied] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) || null,
    [tasks, selectedTaskId]
  );

  const handleSelectTask = (taskId: string) => {
    setSelectedTaskId(taskId);
    const match = tasks.find((t) => t.id === taskId);
    if (match) {
      setOriginalText(match.description || match.title);
    }
  };

  const handleImprove = async () => {
    if (!originalText.trim()) {
      showToast('Enter text first', 'Paste a rough description or pick an existing task.', 'warning');
      return;
    }

    setIsImproving(true);
    setError(null);
    try {
      const res = await api.aiCompareImproveDescription({
        description: originalText.trim(),
        focus,
        taskTitle: selectedTask?.title,
      });

      const data = res.data;
      setCompareResult(data);
      setEditedDrafts({
        gemini: data.gemini.status === 'success' ? data.gemini.improved : '',
        groq: data.groq.status === 'success' ? data.groq.improved : '',
      });

      if (data.gemini.status !== 'success' && data.groq.status === 'success') {
        setActiveProvider('groq');
      } else {
        setActiveProvider('gemini');
      }

      showToast(
        'Descriptions Ready',
        'Preview and edit either suggestion before updating your task.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to improve description.';
      setError(msg);
      showToast('Improvement Failed', msg, 'error');
    } finally {
      setIsImproving(false);
    }
  };

  const activeDraft = editedDrafts[activeProvider] || '';
  const activeResult = compareResult?.[activeProvider] || null;

  const handleCopy = async () => {
    if (!activeDraft) return;
    await navigator.clipboard.writeText(activeDraft);
    setCopied(true);
    showToast('Copied', 'Improved description copied to clipboard.', 'info');
    setTimeout(() => setCopied(false), 1800);
  };

  const handleApplyToExistingTask = async () => {
    if (!selectedTask || !activeDraft.trim()) return;
    setIsApplying(true);
    try {
      const ok = await updateTask(selectedTask.id, { description: activeDraft.trim() });
      if (ok) {
        setOriginalText(activeDraft.trim());
        showToast(
          'Task Updated',
          `Applied improved description to "${selectedTask.title}".`,
          'success'
        );
      }
    } finally {
      setIsApplying(false);
    }
  };

  const handleCreateNewTask = () => {
    if (!activeDraft.trim() || !onCreateTaskFromImproved) return;
    onCreateTaskFromImproved({
      title: selectedTask?.title || 'Improved Task',
      description: activeDraft.trim(),
    });
  };

  return (
    <div className="space-y-6">
      <AiPageHeader
        title="Task Description Improver"
        description="Turn vague or incomplete notes into clear, structured, actionable specifications while preserving your original intent. Preview and edit Gemini vs Groq outputs before applying."
        breadcrumbLabel="Description Improver"
        icon={Wand2}
      />

      {/* Controls */}
      <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Optional: Load Description From Existing Task
            </label>
            <CustomSelect
              value={selectedTaskId}
              onChange={handleSelectTask}
              placeholder="Pick a workspace task or paste custom text..."
              options={[
                { value: '', label: 'Custom Draft' },
                ...tasks.map((t) => ({ value: t.id, label: t.title })),
              ]}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Improvement Style / Focus
            </label>
            <CustomSelect
              value={focus}
              onChange={(v) => setFocus(v as FocusOption)}
              options={[
                { value: 'balanced', label: 'Balanced (Clarity + Actionable)' },
                { value: 'clarity', label: 'Maximize Clarity & Conciseness' },
                { value: 'details', label: 'Add Relevant Acceptance Details' },
                { value: 'actionable', label: 'Action-Oriented Next Steps' },
              ]}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Original Task Description *
          </label>
          <textarea
            rows={4}
            value={originalText}
            onChange={(e) => setOriginalText(e.target.value)}
            placeholder="e.g., fix login bug users getting kicked out randomly after refresh check tokens"
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
          />
          <p className="text-[11px] text-slate-400 mt-1">
            Your original task in Firestore is never modified automatically until you explicitly click Apply.
          </p>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleImprove}
            disabled={isImproving || !originalText.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Wand2 className="w-4 h-4" />
            {isImproving ? 'Improving Description...' : 'Improve with Gemini & Groq'}
          </button>
        </div>
      </div>

      {error && (
        <div className="spike-card p-4 border-l-4 border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isImproving && (
        <AiProcessingSkeleton
          label="Rewriting description with Google Gemini & Groq..."
          sublabel="Preserving core intent while clarifying scope, actionability, and deliverables"
          rows={4}
        />
      )}

      {compareResult && !isImproving && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Side-by-Side Comparison & Editable Preview
            </h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Info className="w-3.5 h-3.5" />
              Speed is measured in ms; Quality & Clarity are automated readability checks.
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
                          ? `Measured: ${formatMs(res.responseTimeMs)}`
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
                        {isSelected ? 'Editing Preview' : 'Preview & Edit'}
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

                      {res.highlights.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {res.highlights.map((h, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-full text-[11px] bg-[#ECF2FF] dark:bg-blue-950/50 text-[#5D87FF]"
                            >
                              {h}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Preview & Apply Panel */}
          {activeResult && activeResult.status === 'success' && (
            <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Original Text
                  </label>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap min-h-[180px]">
                    {originalText}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#5D87FF]">
                      Editable Improved Output ({activeProvider === 'gemini' ? 'Gemini' : 'Groq'})
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setEditedDrafts((prev) => ({
                          ...prev,
                          [activeProvider]: activeResult.improved,
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#5D87FF] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset edits
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    value={activeDraft}
                    onChange={(e) =>
                      setEditedDrafts((prev) => ({
                        ...prev,
                        [activeProvider]: e.target.value,
                      }))
                    }
                    className="w-full p-4 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#5D87FF]"
                  />
                </div>
              </div>

              {activeResult.indicators.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 pt-1">
                  {activeResult.indicators.map((ind, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800"
                    >
                      <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 block">
                        {ind.category}
                      </span>
                      <span className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                        {ind.scoreBefore} → {ind.scoreAfter}
                      </span>
                      {ind.note && (
                        <p className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">
                          {ind.note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy Text'}
                </button>

                {onCreateTaskFromImproved && (
                  <button
                    type="button"
                    onClick={handleCreateNewTask}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#ECF2FF] text-[#5D87FF] hover:bg-[#5D87FF] hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create New Task
                  </button>
                )}

                {selectedTask && (
                  <button
                    type="button"
                    onClick={handleApplyToExistingTask}
                    disabled={isApplying || !activeDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isApplying
                      ? 'Saving...'
                      : `Apply to "${selectedTask.title.slice(0, 28)}"`}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
