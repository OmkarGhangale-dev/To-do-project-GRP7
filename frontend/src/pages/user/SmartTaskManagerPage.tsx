import React, { useState, useMemo, useCallback } from 'react';
import {
  BrainCircuit,
  Sparkles,
  Zap,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  ArrowRight,
  HelpCircle,
  Play,
  Check,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Info,
} from 'lucide-react';
import { AiPageHeader } from '../../components/ai/AiPageHeader';
import { AiProcessingSkeleton } from '../../components/ai/AiProcessingSkeleton';
import { Modal } from '../../components/common/Modal';
import { CustomSelect } from '../../components/common/CustomSelect';
import { Task, TaskPriority } from '../../types';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';

interface SmartTaskManagerPageProps {
  onViewTask?: (task: Task) => void;
  onAddSubtaskToTasks?: (prefill: {
    title?: string;
    description?: string;
    estimatedHours?: number;
    priority?: TaskPriority;
    dueDate?: string;
  }) => void;
}

type ProviderKey = 'gemini' | 'groq';

interface PrioritizeRec {
  id: string;
  suggestedPriority: 'High' | 'Medium' | 'Low';
  suggestedOrder: number;
  reason: string;
}

interface NextTaskResult {
  status: 'success' | 'error';
  model: string;
  responseTimeMs: number | null;
  recommendation: {
    id: string;
    title: string;
    reason: string;
    urgencyScore: number;
  } | null;
  metrics: { speedMs: number; accuracy: number; clarity: number } | null;
  error: string | null;
}

interface PrioritizeResult {
  status: 'success' | 'error';
  model: string;
  responseTimeMs: number | null;
  recommendations: PrioritizeRec[];
  summary: string;
  metrics: { speedMs: number; accuracy: number; clarity: number } | null;
  error: string | null;
}

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s (${ms}ms)`;
}

function getPriorityStyle(priority: string): string {
  switch (priority) {
    case 'Urgent':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60';
    case 'High':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60';
    case 'Medium':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60';
    default:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60';
  }
}

export const SmartTaskManagerPage: React.FC<SmartTaskManagerPageProps> = ({
  onViewTask,
}) => {
  const { tasks, isTaskOverdue, updateTask, moveTaskStatus, stats } = useTask();
  const { showToast } = useToast();

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [activeProvider, setActiveProvider] = useState<ProviderKey>('gemini');
  const [nextTaskResults, setNextTaskResults] = useState<{
    gemini: NextTaskResult | null;
    groq: NextTaskResult | null;
  } | null>(null);
  const [prioritizeResults, setPrioritizeResults] = useState<{
    gemini: PrioritizeResult | null;
    groq: PrioritizeResult | null;
  } | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [whyTask, setWhyTask] = useState<{
    task: Task;
    reason: string;
    suggestedPriority?: string;
    providerLabel: string;
  } | null>(null);
  const [isApplyingAll, setIsApplyingAll] = useState(false);

  const pendingTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'Completed'),
    [tasks]
  );

  const overdueTasks = useMemo(
    () => pendingTasks.filter((t) => isTaskOverdue(t)),
    [pendingTasks, isTaskOverdue]
  );

  const urgentHighTasks = useMemo(
    () => pendingTasks.filter((t) => t.priority === 'Urgent' || t.priority === 'High'),
    [pendingTasks]
  );

  const runDualAnalysis = useCallback(async () => {
    if (pendingTasks.length === 0) {
      showToast('No pending tasks', 'Add or reopen a task to run AI prioritization.', 'info');
      return;
    }

    setIsAnalyzing(true);
    setGlobalError(null);

    const payload = pendingTasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description || '',
      dueDate: t.dueDate || null,
      priority: t.priority,
      status: t.status,
      category: t.category,
    }));

    try {
      const [nextRes, prioRes] = await Promise.all([
        api.aiCompareNextTask(payload),
        api.aiComparePrioritizeTasks(payload),
      ]);

      setNextTaskResults({
        gemini: nextRes.data.gemini,
        groq: nextRes.data.groq,
      });
      setPrioritizeResults({
        gemini: prioRes.data.gemini,
        groq: prioRes.data.groq,
      });

      // Automatically focus a provider that succeeded if the currently selected one failed
      const gemOk =
        prioRes.data.gemini?.status === 'success' || nextRes.data.gemini?.status === 'success';
      const groqOk =
        prioRes.data.groq?.status === 'success' || nextRes.data.groq?.status === 'success';
      if (!gemOk && groqOk) {
        setActiveProvider('groq');
      } else if (gemOk && !groqOk) {
        setActiveProvider('gemini');
      }

      showToast(
        'AI Analysis Complete',
        'Compared Google Gemini and Groq side by side on your live tasks.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to analyze tasks with AI providers.';
      setGlobalError(msg);
      showToast('AI Analysis Failed', msg, 'error');
    } finally {
      setIsAnalyzing(false);
    }
  }, [pendingTasks, showToast]);

  const activeNext = nextTaskResults?.[activeProvider] ?? null;
  const activePrioritize = prioritizeResults?.[activeProvider] ?? null;

  // Map AI rankings back onto live workspace tasks; fallback to heuristic sort before first AI run
  const rankedTasks = useMemo(() => {
    const recMap = new Map<string, PrioritizeRec>();
    if (activePrioritize?.status === 'success') {
      for (const r of activePrioritize.recommendations || []) {
        recMap.set(r.id, r);
      }
    }

    const weight: Record<string, number> = { Urgent: 4, High: 3, Medium: 2, Low: 1 };

    const enriched = pendingTasks.map((task) => {
      const rec = recMap.get(task.id);
      const overdue = isTaskOverdue(task);
      return {
        task,
        rec: rec || null,
        overdue,
        fallbackScore:
          (overdue ? 100 : 0) +
          (weight[task.priority] || 1) * 10 -
          (task.dueDate ? Math.min(30, Math.max(-30, Math.floor((new Date(task.dueDate).getTime() - Date.now()) / 86400000))) : 25),
      };
    });

    enriched.sort((a, b) => {
      if (a.rec && b.rec) return a.rec.suggestedOrder - b.rec.suggestedOrder;
      if (a.rec) return -1;
      if (b.rec) return 1;
      return b.fallbackScore - a.fallbackScore;
    });

    return enriched;
  }, [pendingTasks, activePrioritize, isTaskOverdue]);

  const spotlightItem = useMemo(() => {
    if (activeNext?.status === 'success' && activeNext.recommendation) {
      const match = pendingTasks.find((t) => t.id === activeNext.recommendation?.id);
      if (match) {
        return {
          task: match,
          reason: activeNext.recommendation.reason,
          urgencyScore: activeNext.recommendation.urgencyScore,
          source: activeProvider === 'gemini' ? 'Google Gemini' : 'Groq',
        };
      }
    }
    if (rankedTasks.length > 0) {
      const first = rankedTasks[0];
      return {
        task: first.task,
        reason:
          first.rec?.reason ||
          (first.overdue
            ? 'This task is overdue and should be addressed before new work.'
            : `Highest current priority (${first.task.priority}) in your pending queue.`),
        urgencyScore: first.overdue ? 9 : first.task.priority === 'Urgent' ? 9 : first.task.priority === 'High' ? 7 : 5,
        source: activePrioritize?.status === 'success' ? (activeProvider === 'gemini' ? 'Google Gemini' : 'Groq') : 'Live Workspace Heuristic',
      };
    }
    return null;
  }, [activeNext, activePrioritize, activeProvider, pendingTasks, rankedTasks]);

  const priorityDist = useMemo(() => {
    const counts = { Urgent: 0, High: 0, Medium: 0, Low: 0 };
    for (const t of pendingTasks) {
      counts[t.priority] = (counts[t.priority] || 0) + 1;
    }
    const total = Math.max(1, pendingTasks.length);
    return {
      counts,
      total,
      pct: {
        Urgent: (counts.Urgent / total) * 100,
        High: (counts.High / total) * 100,
        Medium: (counts.Medium / total) * 100,
        Low: (counts.Low / total) * 100,
      },
    };
  }, [pendingTasks]);

  const smartNudges = useMemo(() => {
    const items: Array<{ id: string; tone: 'rose' | 'amber' | 'blue'; text: string }> = [];
    if (overdueTasks.length > 0) {
      items.push({
        id: 'overdue',
        tone: 'rose',
        text: `${overdueTasks.length} overdue task${overdueTasks.length > 1 ? 's' : ''} need immediate triage (oldest: "${overdueTasks[0].title}").`,
      });
    }
    if (urgentHighTasks.length > 0) {
      items.push({
        id: 'high',
        tone: 'amber',
        text: `${urgentHighTasks.length} Urgent/High-priority task${urgentHighTasks.length > 1 ? 's' : ''} are open. Focus on the top 1-3 before taking on Medium work.`,
      });
    }
    if (pendingTasks.filter((t) => !t.dueDate).length > 0) {
      const noDateCount = pendingTasks.filter((t) => !t.dueDate).length;
      items.push({
        id: 'nodate',
        tone: 'blue',
        text: `${noDateCount} task${noDateCount > 1 ? 's' : ''} have no due date set. Assigning target dates sharpens AI urgency scoring.`,
      });
    }
    return items;
  }, [overdueTasks, urgentHighTasks, pendingTasks]);

  const handleApplyPriority = async (task: Task, nextPriority: TaskPriority) => {
    if (task.priority === nextPriority) return;
    const ok = await updateTask(task.id, { priority: nextPriority });
    if (ok) {
      showToast('Priority Updated', `"${task.title}" changed to ${nextPriority}.`, 'success');
    }
  };

  const handleApplyAllSuggestedPriorities = async () => {
    if (!activePrioritize || activePrioritize.status !== 'success') return;
    const toUpdate = activePrioritize.recommendations.filter((r) => {
      const existing = pendingTasks.find((t) => t.id === r.id);
      return existing && existing.priority !== r.suggestedPriority;
    });

    if (toUpdate.length === 0) {
      showToast('Already Aligned', 'All task priorities already match the selected AI plan.', 'info');
      return;
    }

    setIsApplyingAll(true);
    let applied = 0;
    try {
      for (const rec of toUpdate) {
        const ok = await updateTask(rec.id, { priority: rec.suggestedPriority });
        if (ok) applied += 1;
      }
      showToast(
        'AI Plan Applied',
        `Updated priority on ${applied} task${applied === 1 ? '' : 's'} using ${activeProvider === 'gemini' ? 'Google Gemini' : 'Groq'}.`,
        'success'
      );
    } finally {
      setIsApplyingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <AiPageHeader
        title="Smart AI Task Manager"
        description="Analyze live pending tasks, deadlines, urgency, and workload across Google Gemini and Groq side by side. Review each engine's priority plan before applying changes."
        breadcrumbLabel="Smart AI Task Manager"
        icon={BrainCircuit}
        actions={
          <button
            type="button"
            onClick={runDualAnalysis}
            disabled={isAnalyzing || pendingTasks.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isAnalyzing ? 'animate-spin' : ''}`} />
            {isAnalyzing ? 'Analysing Workspace...' : 'Run Dual-Engine Analysis'}
          </button>
        }
      />

      {globalError && (
        <div className="spike-card p-4 border-l-4 border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{globalError}</span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="spike-card p-4 bg-white dark:bg-[#151D2A]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending Queue</p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {pendingTasks.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Live active tasks</p>
        </div>
        <div className="spike-card p-4 bg-white dark:bg-[#151D2A]">
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">Overdue Tasks</p>
          <p className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 mt-1">
            {overdueTasks.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Requires immediate action</p>
        </div>
        <div className="spike-card p-4 bg-white dark:bg-[#151D2A]">
          <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Urgent & High</p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {urgentHighTasks.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Top impact queue</p>
        </div>
        <div className="spike-card p-4 bg-white dark:bg-[#151D2A]">
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Completion Rate</p>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {stats.completionRate}%
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{stats.completed} completed total</p>
        </div>
      </div>

      {isAnalyzing && (
        <AiProcessingSkeleton
          label="Running Google Gemini & Groq in parallel..."
          sublabel={`Evaluating ${pendingTasks.length} pending tasks for next-task urgency and priority order`}
          rows={4}
        />
      )}

      {/* Dual-Engine Side-by-Side Comparison Cards */}
      {(nextTaskResults || prioritizeResults) && !isAnalyzing && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#5D87FF]" />
              Side-by-Side Provider Comparison (Google Gemini vs Groq)
            </h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Info className="w-3.5 h-3.5 text-slate-400" />
              Latency is measured server-side; Quality & Clarity are automated structural/readability checks.
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(['gemini', 'groq'] as ProviderKey[]).map((key) => {
              const prio = prioritizeResults?.[key];
              const next = nextTaskResults?.[key];
              const isSelected = activeProvider === key;
              const isGem = key === 'gemini';
              const succeeded = prio?.status === 'success' || next?.status === 'success';
              const totalMs =
                typeof prio?.responseTimeMs === 'number'
                  ? prio.responseTimeMs
                  : next?.responseTimeMs ?? null;

              return (
                <div
                  key={key}
                  className={`spike-card p-5 bg-white dark:bg-[#151D2A] border-2 transition-all ${
                    isSelected
                      ? 'border-[#5D87FF] shadow-md'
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
                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono">
                          {prio?.model || next?.model || 'N/A'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {succeeded ? `Measured: ${formatMs(totalMs)}` : 'Provider call failed'}
                      </p>
                    </div>

                    {succeeded && (
                      <button
                        type="button"
                        onClick={() => setActiveProvider(key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#5D87FF] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {isSelected ? 'Active Plan' : 'Use This Plan'}
                      </button>
                    )}
                  </div>

                  {!succeeded ? (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Independent Error</p>
                        <p>{prio?.error || next?.error || 'Request failed.'}</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60 mb-3 text-center">
                        <div>
                          <span className="block text-[10px] uppercase font-semibold text-slate-400">
                            Speed (Measured)
                          </span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {formatMs(totalMs)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase font-semibold text-slate-400">
                            Quality Check
                          </span>
                          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            {prio?.metrics ? `${prio.metrics.accuracy}/10` : next?.metrics ? `${next.metrics.accuracy}/10` : '—'}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase font-semibold text-slate-400">
                            Clarity Check
                          </span>
                          <span className="text-xs font-bold text-[#5D87FF]">
                            {prio?.metrics ? `${prio.metrics.clarity}/10` : next?.metrics ? `${next.metrics.clarity}/10` : '—'}
                          </span>
                        </div>
                      </div>

                      {next?.status === 'success' && next.recommendation && (
                        <div className="p-3 rounded-xl bg-[#ECF2FF]/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/40 mb-2.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#5D87FF]">
                            Recommended Next Task (Urgency {next.recommendation.urgencyScore}/10)
                          </span>
                          <p className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                            {next.recommendation.title}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                            {next.recommendation.reason}
                          </p>
                        </div>
                      )}

                      {prio?.status === 'success' && prio.summary && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            Priority Summary:{' '}
                          </span>
                          {prio.summary}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Spotlight + Distribution/Nudges */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 spike-card p-5 bg-white dark:bg-[#151D2A] border border-blue-100 dark:border-blue-900/40">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#5D87FF]">
              <Flame className="w-4 h-4" />
              What Should I Do Next?
            </span>
            {spotlightItem && (
              <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                Source: {spotlightItem.source}
              </span>
            )}
          </div>

          {spotlightItem ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {spotlightItem.task.title}
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPriorityStyle(
                    spotlightItem.task.priority
                  )}`}
                >
                  {spotlightItem.task.priority}
                </span>
                {isTaskOverdue(spotlightItem.task) && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                    Overdue
                  </span>
                )}
              </div>

              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {spotlightItem.reason}
              </p>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Due: {spotlightItem.task.dueDate || 'No date'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5" />
                  Urgency {spotlightItem.urgencyScore}/10
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                {spotlightItem.task.status === 'To Do' && (
                  <button
                    type="button"
                    onClick={() => moveTaskStatus(spotlightItem.task.id, 'In Progress')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> Start Task
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => moveTaskStatus(spotlightItem.task.id, 'Completed')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> Mark Done
                </button>
                {onViewTask && (
                  <button
                    type="button"
                    onClick={() => onViewTask(spotlightItem.task)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    Open Task <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-sm text-slate-400">
              All workspace tasks are completed. Create a new task to get AI next-task guidance.
            </div>
          )}
        </div>

        {/* Priority Distribution & Smart Nudges */}
        <div className="spike-card p-5 bg-white dark:bg-[#151D2A] space-y-4">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Workload Distribution
            </h4>
            <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
              <div
                style={{ width: `${priorityDist.pct.Urgent}%` }}
                className="bg-rose-500 transition-all"
                title={`Urgent: ${priorityDist.counts.Urgent}`}
              />
              <div
                style={{ width: `${priorityDist.pct.High}%` }}
                className="bg-amber-400 transition-all"
                title={`High: ${priorityDist.counts.High}`}
              />
              <div
                style={{ width: `${priorityDist.pct.Medium}%` }}
                className="bg-[#5D87FF] transition-all"
                title={`Medium: ${priorityDist.counts.Medium}`}
              />
              <div
                style={{ width: `${priorityDist.pct.Low}%` }}
                className="bg-[#13DEB9] transition-all"
                title={`Low: ${priorityDist.counts.Low}`}
              />
            </div>
            <div className="grid grid-cols-4 gap-1 text-[11px] text-slate-500 mt-2">
              <span>Urgent: {priorityDist.counts.Urgent}</span>
              <span>High: {priorityDist.counts.High}</span>
              <span>Med: {priorityDist.counts.Medium}</span>
              <span>Low: {priorityDist.counts.Low}</span>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Smart Workload Nudges
            </h4>
            {smartNudges.length === 0 ? (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Queue looks balanced with no overdue alerts.
              </p>
            ) : (
              smartNudges.map((n) => (
                <div
                  key={n.id}
                  className={`p-2.5 rounded-xl text-xs flex items-start gap-2 ${
                    n.tone === 'rose'
                      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300'
                      : n.tone === 'amber'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300'
                      : 'bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{n.text}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Priority-Ranked Queue Table */}
      <div className="spike-card p-5 bg-white dark:bg-[#151D2A]">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Priority-Ranked Task Queue
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {activePrioritize?.status === 'success'
                ? `Ordered by ${activeProvider === 'gemini' ? 'Google Gemini' : 'Groq'}. Review or apply suggested priorities explicitly.`
                : 'Showing workspace urgency order. Click "Run Dual-Engine Analysis" above for full AI ordering & explanations.'}
            </p>
          </div>

          {activePrioritize?.status === 'success' && (
            <button
              type="button"
              onClick={handleApplyAllSuggestedPriorities}
              disabled={isApplyingAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isApplyingAll
                ? 'Applying...'
                : `Apply ${activeProvider === 'gemini' ? 'Gemini' : 'Groq'} Suggested Priorities`}
            </button>
          )}
        </div>

        {rankedTasks.length === 0 ? (
          <p className="text-sm text-slate-400 py-8 text-center">No pending tasks in queue.</p>
        ) : (
          <div className="space-y-2.5">
            {rankedTasks.map(({ task, rec, overdue }, idx) => (
              <div
                key={task.id}
                className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-100 dark:border-slate-800 hover:border-[#5D87FF]/40 bg-slate-50/50 dark:bg-slate-900/30 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-[#ECF2FF] dark:bg-blue-950/60 text-[#5D87FF] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    #{rec?.suggestedOrder ?? idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onViewTask?.(task)}
                        className="font-semibold text-sm text-slate-900 dark:text-white hover:text-[#5D87FF] text-left truncate cursor-pointer"
                      >
                        {task.title}
                      </button>
                      {overdue && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          OVERDUE
                        </span>
                      )}
                      {rec && rec.suggestedPriority !== task.priority && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                          AI Suggests: {rec.suggestedPriority}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {rec?.reason || `Status: ${task.status} • Due: ${task.dueDate || 'Unscheduled'}`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="w-28">
                    <CustomSelect
                      value={task.priority}
                      onChange={(val) => handleApplyPriority(task, val as TaskPriority)}
                      options={[
                        { value: 'Urgent', label: 'Urgent' },
                        { value: 'High', label: 'High' },
                        { value: 'Medium', label: 'Medium' },
                        { value: 'Low', label: 'Low' },
                      ]}
                    />
                  </div>

                  {rec && rec.suggestedPriority !== task.priority && (
                    <button
                      type="button"
                      onClick={() => handleApplyPriority(task, rec.suggestedPriority)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#ECF2FF] text-[#5D87FF] hover:bg-[#5D87FF] hover:text-white transition-colors cursor-pointer"
                    >
                      Apply {rec.suggestedPriority}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setWhyTask({
                        task,
                        reason:
                          rec?.reason ||
                          (overdue
                            ? 'Marked overdue based on task due date.'
                            : 'Ranked according to current workspace priority and deadline proximity.'),
                        suggestedPriority: rec?.suggestedPriority,
                        providerLabel:
                          rec && activePrioritize?.status === 'success'
                            ? activeProvider === 'gemini'
                              ? 'Google Gemini'
                              : 'Groq'
                            : 'Workspace Rules',
                      })
                    }
                    className="p-2 rounded-lg text-slate-400 hover:text-[#5D87FF] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Why this priority?"
                  >
                    <HelpCircle className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => moveTaskStatus(task.id, 'Completed')}
                    className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                    title="Mark Completed"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Why This Priority Modal */}
      <Modal
        isOpen={Boolean(whyTask)}
        onClose={() => setWhyTask(null)}
        title="Priority Rationale"
      >
        {whyTask && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Task</p>
              <p className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                {whyTask.task.title}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
              <div>
                <span className="text-slate-400 block">Current Priority</span>
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  {whyTask.task.priority}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">Analyzed By</span>
                <span className="font-bold text-[#5D87FF]">{whyTask.providerLabel}</span>
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#ECF2FF]/60 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/40 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {whyTask.reason}
            </div>
            {whyTask.suggestedPriority && whyTask.suggestedPriority !== whyTask.task.priority && (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await handleApplyPriority(
                      whyTask.task,
                      whyTask.suggestedPriority as TaskPriority
                    );
                    setWhyTask(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#5D87FF] text-white hover:bg-[#4A74F0] cursor-pointer"
                >
                  Apply {whyTask.suggestedPriority} Priority
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
