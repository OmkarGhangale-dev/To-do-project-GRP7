import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Zap,
  Bot,
  Clock,
  CheckSquare,
  Square,
  AlertTriangle,
  Copy,
  Check,
  Loader2,
  Plus,
  Layers,
  ListChecks,
  ArrowRight,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import {
  Task,
  AIBreakdownResponse,
  AIProviderBreakdownResult,
} from '../../types';
import { api } from '../../services/api';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';

interface AITaskBreakdownModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTask?: Task | null;
  onSubtasksSaved?: (savedTask: Task) => void;
}

const SAMPLE_TASKS = [
  'Prepare for semester examinations',
  'Organize a college technical event',
  'Build a portfolio website',
  'Prepare for a job interview',
  'Complete a college project',
];

export const AITaskBreakdownModal: React.FC<AITaskBreakdownModalProps> = ({
  isOpen,
  onClose,
  initialTask,
  onSubtasksSaved,
}) => {
  const { tasks, addTask, saveSubtasks } = useTask();
  const { showToast } = useToast();

  const [selectedExistingTaskId, setSelectedExistingTaskId] = useState<string>('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [inputError, setInputError] = useState('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [aiResult, setAiResult] = useState<AIBreakdownResponse | null>(null);

  // Selection states per provider
  const [selectedGemini, setSelectedGemini] = useState<Set<number>>(new Set());
  const [selectedGroq, setSelectedGroq] = useState<Set<number>>(new Set());

  // Explicit confirmation panel before saving subtasks
  const [pendingApply, setPendingApply] = useState<{
    provider: 'Google Gemini' | 'GroqCloud';
    model: string;
    items: string[];
  } | null>(null);
  const [targetTaskChoice, setTargetTaskChoice] = useState<string>('__new__');
  const [isSaving, setIsSaving] = useState(false);
  const confirmRef = useRef<HTMLDivElement>(null);

  // User observations for Comparison Table (never fabricated!)
  const [geminiAccuracy, setGeminiAccuracy] = useState('');
  const [groqAccuracy, setGroqAccuracy] = useState('');
  const [geminiClarity, setGeminiClarity] = useState('');
  const [groqClarity, setGroqClarity] = useState('');
  const [copiedComparison, setCopiedComparison] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (initialTask) {
      setSelectedExistingTaskId(initialTask.id);
      setTaskTitle(initialTask.title);
      setTaskDescription(initialTask.description || '');
      setTargetTaskChoice(initialTask.id);
    } else {
      setSelectedExistingTaskId('');
      setTaskTitle('');
      setTaskDescription('');
      setTargetTaskChoice('__new__');
    }
    setInputError('');
    setGlobalError('');
    setAiResult(null);
    setPendingApply(null);
    setSelectedGemini(new Set());
    setSelectedGroq(new Set());
    setGeminiAccuracy('');
    setGroqAccuracy('');
    setGeminiClarity('');
    setGroqClarity('');
    setCopiedComparison(false);
  }, [isOpen, initialTask]);

  const handleExistingTaskSelect = (taskId: string) => {
    setSelectedExistingTaskId(taskId);
    setInputError('');
    if (!taskId) {
      setTargetTaskChoice('__new__');
      return;
    }
    const found = tasks.find((t) => t.id === taskId);
    if (found) {
      setTaskTitle(found.title);
      setTaskDescription(found.description || '');
      setTargetTaskChoice(found.id);
    }
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setInputError('');
    setGlobalError('');
    setPendingApply(null);

    const trimmedTitle = taskTitle.trim();
    if (!trimmedTitle) {
      setInputError('Please enter a task title or select an existing task.');
      return;
    }
    if (trimmedTitle.length < 3) {
      setInputError('Task title must be at least 3 characters long.');
      return;
    }

    setIsGenerating(true);
    try {
      const response: AIBreakdownResponse = await api.breakdownTaskWithAI({
        title: trimmedTitle,
        description: taskDescription.trim(),
      });
      setAiResult(response);

      if (response.gemini?.success && Array.isArray(response.gemini.subtasks)) {
        setSelectedGemini(new Set(response.gemini.subtasks.map((_, i) => i)));
      } else {
        setSelectedGemini(new Set());
      }

      if (response.groq?.success && Array.isArray(response.groq.subtasks)) {
        setSelectedGroq(new Set(response.groq.subtasks.map((_, i) => i)));
      } else {
        setSelectedGroq(new Set());
      }
    } catch (err: any) {
      setGlobalError(err?.message || 'Unable to generate AI task breakdown. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  const toggleIndex = (provider: 'gemini' | 'groq', index: number) => {
    const setter = provider === 'gemini' ? setSelectedGemini : setSelectedGroq;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleSelectAll = (provider: 'gemini' | 'groq', total: number) => {
    const current = provider === 'gemini' ? selectedGemini : selectedGroq;
    const setter = provider === 'gemini' ? setSelectedGemini : setSelectedGroq;
    if (current.size === total) {
      setter(new Set());
    } else {
      setter(new Set(Array.from({ length: total }, (_, i) => i)));
    }
  };

  const startApplyConfirmation = (providerKey: 'gemini' | 'groq') => {
    if (!aiResult) return;
    const providerResult = providerKey === 'gemini' ? aiResult.gemini : aiResult.groq;
    const selectedSet = providerKey === 'gemini' ? selectedGemini : selectedGroq;

    const chosen = providerResult.subtasks.filter((_, idx) => selectedSet.has(idx));
    if (chosen.length === 0) {
      showToast('No Subtasks Selected', 'Please select at least one subtask first.', 'error');
      return;
    }

    const matchedExisting =
      selectedExistingTaskId ||
      tasks.find((t) => t.title.trim().toLowerCase() === taskTitle.trim().toLowerCase())?.id ||
      '__new__';

    setTargetTaskChoice(matchedExisting);
    setPendingApply({
      provider: providerKey === 'gemini' ? 'Google Gemini' : 'GroqCloud',
      model: providerResult.model,
      items: chosen,
    });
    setTimeout(() => {
      confirmRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  const handleConfirmSaveSubtasks = async () => {
    if (!pendingApply) return;
    setIsSaving(true);
    try {
      let targetTaskId = targetTaskChoice;
      let resolvedParentTask: Task | undefined = tasks.find((t) => t.id === targetTaskId);

      if (targetTaskId === '__new__' || !resolvedParentTask) {
        const createdTask = await addTask({
          title: taskTitle.trim(),
          description: taskDescription.trim(),
          category: 'Productivity',
          priority: 'Medium',
          status: 'To Do',
          dueDate: new Date().toISOString().split('T')[0],
          dueTime: '17:00',
          tags: ['AI Breakdown'],
          assignedTo: 'Me',
          estimatedHours: 4,
        });
        if (!createdTask) {
          setIsSaving(false);
          return;
        }
        targetTaskId = createdTask.id;
        resolvedParentTask = createdTask;
      }

      const result = await saveSubtasks(
        targetTaskId,
        pendingApply.items.map((title) => ({
          title,
          aiProvider: pendingApply.provider,
          aiModel: pendingApply.model,
        }))
      );

      if (result.skippedDuplicates > 0) {
        showToast(
          'Duplicates Skipped',
          `${result.skippedDuplicates} duplicate subtask(s) were skipped automatically.`,
          'info'
        );
      }

      const updatedParent: Task = {
        ...resolvedParentTask,
        subtaskTotal: result.allSubtasks.length,
        subtaskCompleted: result.allSubtasks.filter((s) => s.completed).length,
        subtasks: result.allSubtasks,
      };

      setPendingApply(null);
      if (onSubtasksSaved) {
        onSubtasksSaved(updatedParent);
      }
    } catch (err: any) {
      showToast('Save Failed', err?.message || 'Could not save subtasks.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyComparison = async () => {
    if (!aiResult) return;
    const g = aiResult.gemini;
    const q = aiResult.groq;

    const markdown = [
      `### AI Task Breakdown Comparison — TaskFlow (Group 7)`,
      `**Task:** ${aiResult.taskTitle}`,
      aiResult.taskDescription ? `**Description:** ${aiResult.taskDescription}` : '',
      `**Prompt Identical for Both APIs:** Yes`,
      '',
      `| Parameter | Google Gemini | GroqCloud |`,
      `|---|---|---|`,
      `| Model | ${g.model} | ${q.model} |`,
      `| Response Speed | ${g.success ? `${g.responseTimeSeconds.toFixed(3)}s` : `Failed (${g.responseTimeSeconds.toFixed(3)}s)`} | ${q.success ? `${q.responseTimeSeconds.toFixed(3)}s` : `Failed (${q.responseTimeSeconds.toFixed(3)}s)`} |`,
      `| Number of Subtasks | ${g.success ? g.subtaskCount : 0} | ${q.success ? q.subtaskCount : 0} |`,
      `| Accuracy | ${geminiAccuracy.trim() || 'Pending user observation'} | ${groqAccuracy.trim() || 'Pending user observation'} |`,
      `| Clarity | ${geminiClarity.trim() || 'Pending user observation'} | ${groqClarity.trim() || 'Pending user observation'} |`,
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedComparison(true);
      showToast('Comparison Copied', 'Comparison table copied to clipboard for your document.', 'success');
      setTimeout(() => setCopiedComparison(false), 2500);
    } catch {
      showToast('Copy Error', 'Clipboard access failed. Please copy manually.', 'error');
    }
  };

  const renderProviderCard = (
    providerKey: 'gemini' | 'groq',
    result: AIProviderBreakdownResult,
    selectedSet: Set<number>
  ) => {
    const isGemini = providerKey === 'gemini';
    const accentClasses = isGemini
      ? {
          badge: 'bg-blue-50 text-[#5D87FF] border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
          border: 'border-blue-200/80 dark:border-blue-900/60',
          btn: 'bg-[#5D87FF] hover:bg-[#4570EA]',
          icon: <Sparkles className="w-4 h-4 text-[#5D87FF]" />,
        }
      : {
          badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
          border: 'border-emerald-200/80 dark:border-emerald-900/60',
          btn: 'bg-emerald-600 hover:bg-emerald-700',
          icon: <Zap className="w-4 h-4 text-emerald-500" />,
        };

    const allSelected = result.subtasks.length > 0 && selectedSet.size === result.subtasks.length;

    return (
      <div
        className={`rounded-2xl border ${accentClasses.border} bg-white dark:bg-[#151D2A] p-4 sm:p-5 flex flex-col justify-between gap-4 shadow-xs`}
      >
        <div>
          {/* Card Header */}
          <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                {accentClasses.icon}
                <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  {result.provider}
                </h4>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${accentClasses.badge}`}>
                  <Bot className="w-3 h-3" />
                  {result.model}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {result.responseTimeSeconds.toFixed(3)}s
              </span>
            </div>
          </div>

          {/* Error or Subtasks */}
          {!result.success ? (
            <div className="mt-4 p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                  {result.provider} Request Failed
                </p>
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">
                  {result.error || 'Provider is temporarily unavailable.'}
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-500 dark:text-slate-400">
                  {result.subtaskCount} subtasks generated ({selectedSet.size} selected)
                </span>
                <button
                  type="button"
                  onClick={() => toggleSelectAll(providerKey, result.subtasks.length)}
                  className="font-bold text-[#5D87FF] hover:underline cursor-pointer"
                >
                  {allSelected ? 'Deselect All' : 'Select All'}
                </button>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {result.subtasks.map((sub, idx) => {
                  const checked = selectedSet.has(idx);
                  return (
                    <label
                      key={idx}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-xs sm:text-sm cursor-pointer transition-colors ${
                        checked
                          ? 'bg-blue-50/60 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/60 text-slate-900 dark:text-slate-100'
                          : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIndex(providerKey, idx)}
                        className="sr-only"
                      />
                      <span className="mt-0.5 shrink-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-[#5D87FF]" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </span>
                      <span className="leading-snug flex-1">
                        <span className="font-bold text-slate-400 mr-1.5">{idx + 1}.</span>
                        {sub}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {result.success && (
          <button
            type="button"
            disabled={selectedSet.size === 0 || isSaving}
            onClick={() => startApplyConfirmation(providerKey)}
            className={`w-full py-2.5 px-4 ${accentClasses.btn} text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
          >
            <ListChecks className="w-4 h-4" />
            Apply Selected Subtasks ({selectedSet.size})
          </button>
        )}
      </div>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="AI Task Breakdown — Gemini vs GroqCloud"
      maxWidth="4xl"
    >
      <div className="space-y-5">
        {/* Intro Banner */}
        <div className="p-3.5 rounded-xl bg-gradient-to-r from-[#ECF2FF] to-[#E6FFFA]/60 dark:from-blue-950/40 dark:to-emerald-950/30 border border-blue-200/60 dark:border-blue-800/50 flex items-start gap-3">
          <div className="w-8 h-8 rounded-lg bg-[#5D87FF] text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            <strong className="text-slate-900 dark:text-white block mb-0.5">
              Smart Subtask Generator & Provider Benchmark
            </strong>
            Enter a large task or select an existing task below. The exact same prompt is sent simultaneously to{' '}
            <strong>Google Gemini</strong> and <strong>GroqCloud</strong> so you can compare speed, accuracy, and clarity, then confirm which subtasks to save.
          </div>
        </div>

        {/* Form Inputs */}
        <form onSubmit={handleGenerate} className="space-y-4">
          {tasks.length > 0 && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                Choose Existing Task (Optional)
              </label>
              <select
                value={selectedExistingTaskId}
                onChange={(e) => handleExistingTaskSelect(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-hidden focus:border-[#5D87FF]"
              >
                <option value="">-- Enter a new large task manually --</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Main Task Title <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => {
                setTaskTitle(e.target.value);
                if (inputError) setInputError('');
              }}
              placeholder="e.g., Prepare for semester examinations"
              className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#5D87FF]/20 focus:border-[#5D87FF]"
            />
            {inputError && (
              <p className="text-xs text-rose-500 font-semibold mt-1">{inputError}</p>
            )}

            {/* Quick Sample Task Pills */}
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span className="text-[11px] font-semibold text-slate-400 mr-1">Samples:</span>
              {SAMPLE_TASKS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setSelectedExistingTaskId('');
                    setTargetTaskChoice('__new__');
                    setTaskTitle(sample);
                    setInputError('');
                  }}
                  className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-[#ECF2FF] hover:text-[#5D87FF] dark:hover:bg-blue-950/60 dark:hover:text-blue-300 transition-colors cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
              Task Description / Context (Optional)
            </label>
            <textarea
              rows={2}
              value={taskDescription}
              onChange={(e) => setTaskDescription(e.target.value)}
              placeholder="Add subjects, deadlines, tech stack, or special constraints..."
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-[#5D87FF]/20 focus:border-[#5D87FF] resize-none"
            />
          </div>

          {globalError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 font-semibold">
              {globalError}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isGenerating}
              className="px-5 py-2.5 bg-gradient-to-r from-[#5D87FF] to-indigo-600 hover:from-[#4570EA] hover:to-indigo-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-md shadow-[#5D87FF]/25 transition-all flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating with Gemini & GroqCloud...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Generate Breakdown
                </>
              )}
            </button>
          </div>
        </form>

        {/* Loading State */}
        {isGenerating && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 py-2">
            {['Google Gemini', 'GroqCloud'].map((name) => (
              <div
                key={name}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 animate-pulse bg-slate-50/70 dark:bg-slate-800/30"
              >
                <div className="flex items-center justify-between">
                  <div className="h-4 w-32 bg-slate-200 dark:bg-slate-700 rounded" />
                  <div className="h-5 w-16 bg-slate-200 dark:bg-slate-700 rounded" />
                </div>
                <div className="space-y-2 pt-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <div key={n} className="h-8 bg-slate-200/70 dark:bg-slate-700/60 rounded-xl" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Side-by-Side AI Comparison Results */}
        {!isGenerating && aiResult && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {renderProviderCard('gemini', aiResult.gemini, selectedGemini)}
              {renderProviderCard('groq', aiResult.groq, selectedGroq)}
            </div>

            {/* Confirmation Bar Placed Prominently Below AI Cards (Sticky & Auto-Scrolled) */}
            {pendingApply && (
              <div
                ref={confirmRef}
                className="sticky bottom-0 z-20 p-4 rounded-2xl bg-amber-50 dark:bg-slate-900 border-2 border-amber-400 dark:border-amber-500 shadow-xl space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-amber-950 dark:text-amber-300 flex items-center gap-1.5">
                      <Layers className="w-4 h-4" />
                      Confirm Saving {pendingApply.items.length} Subtasks from {pendingApply.provider}
                    </h4>
                    <p className="text-xs text-amber-800 dark:text-slate-300 mt-0.5">
                      Select the destination task and click <strong>Confirm &amp; Save Subtasks</strong>. They will appear immediately in your Task Details &amp; My Tasks list.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <select
                    value={targetTaskChoice}
                    onChange={(e) => setTargetTaskChoice(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-600 rounded-xl text-xs font-semibold text-slate-900 dark:text-slate-100"
                  >
                    <option value="__new__">+ Create New Parent Task: "{taskTitle.trim().slice(0, 35)}"</option>
                    {tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        Attach to existing task: {t.title}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingApply(null)}
                      disabled={isSaving}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmSaveSubtasks}
                      disabled={isSaving}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          Confirm & Save Subtasks
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Section 7: Gemini vs GroqCloud Comparison Table */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111C2D] p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <ArrowRight className="w-4 h-4 text-[#5D87FF]" />
                    Gemini vs GroqCloud Evaluation & Comparison
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Measured response speeds from live APIs. Enter your accuracy & clarity observations below.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleCopyComparison}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5 self-start sm:self-auto cursor-pointer shadow-2xs"
                >
                  {copiedComparison ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      Copied Results!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#5D87FF]" />
                      Copy Comparison Results
                    </>
                  )}
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151D2A]">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-slate-100/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 text-xs uppercase font-bold">
                    <tr>
                      <th className="px-4 py-2.5">Parameter</th>
                      <th className="px-4 py-2.5 text-[#5D87FF]">Google Gemini</th>
                      <th className="px-4 py-2.5 text-emerald-600 dark:text-emerald-400">GroqCloud</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <tr>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">Model</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                        {aiResult.gemini.model}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                        {aiResult.groq.model}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">
                        Response Speed
                      </td>
                      <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                        {aiResult.gemini.success
                          ? `${aiResult.gemini.responseTimeSeconds.toFixed(3)}s`
                          : `Failed (${aiResult.gemini.responseTimeSeconds.toFixed(3)}s)`}
                      </td>
                      <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                        {aiResult.groq.success
                          ? `${aiResult.groq.responseTimeSeconds.toFixed(3)}s`
                          : `Failed (${aiResult.groq.responseTimeSeconds.toFixed(3)}s)`}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">
                        Number of Subtasks
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-200">
                        {aiResult.gemini.subtaskCount}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-200">
                        {aiResult.groq.subtaskCount}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">
                        Accuracy (Your Observation)
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={geminiAccuracy}
                          onChange={(e) => setGeminiAccuracy(e.target.value)}
                          placeholder="e.g., High — all steps logically relevant"
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-[#5D87FF]"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={groqAccuracy}
                          onChange={(e) => setGroqAccuracy(e.target.value)}
                          placeholder="e.g., High — practical steps covered"
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-emerald-500"
                        />
                      </td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2.5 font-semibold text-slate-700 dark:text-slate-300">
                        Clarity (Your Observation)
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={geminiClarity}
                          onChange={(e) => setGeminiClarity(e.target.value)}
                          placeholder="e.g., Very clear, well-structured wording"
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-[#5D87FF]"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={groqClarity}
                          onChange={(e) => setGroqClarity(e.target.value)}
                          placeholder="e.g., Concise and easy to scan"
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-emerald-500"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
