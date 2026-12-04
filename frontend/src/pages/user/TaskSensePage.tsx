import React, { useState, useMemo } from 'react';
import {
  Activity,
  Sparkles,
  Zap,
  Clock,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  TrendingUp,
  Info,
  Wrench,
  BookOpen,
  Lightbulb,
  ArrowRight,
  Save,
} from 'lucide-react';
import { AiPageHeader } from '../../components/ai/AiPageHeader';
import { AiProcessingSkeleton } from '../../components/ai/AiProcessingSkeleton';
import { CustomSelect } from '../../components/common/CustomSelect';
import {
  TaskSenseCompareResponse,
  TaskSenseExperienceLevel,
  TaskSenseProviderResult,
  TaskPrefillData,
  TaskPriority,
} from '../../types';
import { useTask } from '../../context/TaskContext';
import { useToast } from '../../context/ToastContext';
import { api } from '../../services/api';

interface TaskSensePageProps {
  onApplyEstimate?: (prefill: TaskPrefillData) => void;
}

function formatMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return '—';
  return `${(ms / 1000).toFixed(2)}s (${ms}ms)`;
}

function mapComplexityToPriority(complexity?: string): TaskPriority {
  if (complexity === 'Complex') return 'High';
  if (complexity === 'Simple') return 'Low';
  return 'Medium';
}

export const TaskSensePage: React.FC<TaskSensePageProps> = ({ onApplyEstimate }) => {
  const { tasks, stats, overdueTasks, updateTask } = useTask();
  const { showToast } = useToast();

  const pendingTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'Completed'),
    [tasks]
  );

  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [taskDescription, setTaskDescription] = useState('');
  const [experienceLevel, setExperienceLevel] =
    useState<TaskSenseExperienceLevel>('Intermediate');
  const [additionalRequirements, setAdditionalRequirements] = useState('');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TaskSenseCompareResponse | null>(null);
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) || null,
    [tasks, selectedTaskId]
  );

  const handlePickTask = (taskId: string) => {
    setSelectedTaskId(taskId);
    const found = tasks.find((t) => t.id === taskId);
    if (found) {
      const descParts = [
        found.title,
        found.description?.trim() ? `Details: ${found.description.trim()}` : '',
        found.dueDate ? `Due Date: ${found.dueDate}` : '',
        `Current Priority: ${found.priority} | Status: ${found.status}`,
      ].filter(Boolean);
      setTaskDescription(descParts.join('\n'));
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskDescription.trim()) {
      showToast(
        'Description required',
        'Select an existing task or enter a task description to analyze.',
        'warning'
      );
      return;
    }

    setIsAnalyzing(true);
    setError(null);

    try {
      const res = await api.compareTaskSense({
        taskDescription: taskDescription.trim(),
        experienceLevel,
        additionalRequirements: additionalRequirements.trim() || undefined,
        taskContext: {
          title: selectedTask?.title,
          priority: selectedTask?.priority,
          status: selectedTask?.status,
          dueDate: selectedTask?.dueDate,
          pendingCount: stats.pending,
          overdueCount: overdueTasks.length,
          completedCount: stats.completed,
        },
      });
      setResult(res.data);
      showToast(
        'TaskSense Complete',
        'Workload insights, effort ranges, and risk warnings ready.',
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'TaskSense AI comparison failed.';
      setError(msg);
      showToast('TaskSense Failed', msg, 'error');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSaveEstimateToSelectedTask = async (providerResult: TaskSenseProviderResult) => {
    if (!selectedTask || !providerResult.data) return;
    const avgHours = Math.max(
      0.5,
      Math.round(
        ((providerResult.data.estimated_hours.minimum +
          providerResult.data.estimated_hours.maximum) /
          2) *
          10
      ) / 10
    );

    setSavingTaskId(providerResult.provider);
    try {
      const ok = await updateTask(selectedTask.id, { estimatedHours: avgHours });
      if (ok) {
        showToast(
          'Task Updated',
          `Saved ${avgHours}h estimated effort from ${providerResult.provider === 'gemini' ? 'Google Gemini' : 'Groq'} to "${selectedTask.title}".`,
          'success'
        );
      }
    } finally {
      setSavingTaskId(null);
    }
  };

  const handleOpenAsNewTask = (providerResult: TaskSenseProviderResult) => {
    if (!providerResult.data || !onApplyEstimate) return;
    const avgHours = Math.max(
      1,
      Math.round(
        (providerResult.data.estimated_hours.minimum +
          providerResult.data.estimated_hours.maximum) /
          2
      )
    );
    const firstLine = taskDescription.trim().split('\n')[0].slice(0, 90);
    onApplyEstimate({
      title: selectedTask?.title || firstLine || 'TaskSense Estimated Task',
      description: `${taskDescription.trim()}\n\n--- TaskSense AI (${providerResult.model}) ---\n${providerResult.data.explanation}`,
      estimatedHours: avgHours,
      priority: mapComplexityToPriority(providerResult.data.complexity),
      dueDate: selectedTask?.dueDate || undefined,
    });
  };

  const renderProviderCard = (
    key: 'gemini' | 'groq',
    res: TaskSenseProviderResult
  ) => {
    const isGem = key === 'gemini';
    const data = res.data;

    return (
      <div
        key={key}
        className="spike-card p-5 bg-white dark:bg-[#151D2A] border border-slate-200/80 dark:border-slate-800 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              {isGem ? (
                <Sparkles className="w-4 h-4 text-[#5D87FF]" />
              ) : (
                <Zap className="w-4 h-4 text-amber-500" />
              )}
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isGem ? 'Google Gemini' : 'Groq'}
              </h3>
              <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono">
                {res.model}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Measured Latency: {formatMs(res.responseTimeMs)}
            </p>
          </div>

          <span
            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
              res.success
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            {res.success ? 'Success' : 'Failed'}
          </span>
        </div>

        {!res.success || !data ? (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Provider Error</p>
              <p>{res.error || 'Unable to parse estimate from provider.'}</p>
            </div>
          </div>
        ) : (
          <>
            {res.metrics && (
              <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-center">
                <div>
                  <span className="block text-[10px] uppercase font-semibold text-slate-400">
                    Speed (Measured)
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {formatMs(res.metrics.speedMs)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase font-semibold text-slate-400">
                    Quality Check
                  </span>
                  <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {res.metrics.accuracy}/10
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase font-semibold text-slate-400">
                    Clarity Check
                  </span>
                  <span className="text-xs font-bold text-[#5D87FF]">
                    {res.metrics.clarity}/10
                  </span>
                </div>
              </div>
            )}

            {/* Key Effort & Complexity Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-xl bg-[#ECF2FF]/70 dark:bg-blue-950/30">
                <span className="text-[10px] uppercase font-semibold text-[#5D87FF] block">
                  Est. Hours
                </span>
                <span className="text-base font-extrabold text-slate-900 dark:text-white">
                  {data.estimated_hours.minimum}–{data.estimated_hours.maximum}h
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <span className="text-[10px] uppercase font-semibold text-slate-400 block">
                  Difficulty
                </span>
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {data.difficulty}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <span className="text-[10px] uppercase font-semibold text-slate-400 block">
                  Effort
                </span>
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {data.effort}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
                <span className="text-[10px] uppercase font-semibold text-slate-400 block">
                  Complexity
                </span>
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {data.complexity}
                </span>
              </div>
            </div>

            {data.workload_insights && (
              <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/40 text-xs text-indigo-800 dark:text-indigo-200 flex items-start gap-2">
                <TrendingUp className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
                <div>
                  <span className="font-bold block">Workload Insight</span>
                  {data.workload_insights}
                </div>
              </div>
            )}

            {data.risk_warnings && data.risk_warnings.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  Risk & Deadline Warnings
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {data.risk_warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {data.explanation}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <h4 className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-1.5">
                  <Wrench className="w-3.5 h-3.5 text-[#5D87FF]" /> Required Skills
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {data.required_skills.map((skill, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-emerald-500" /> Resources Needed
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {data.required_resources.map((r, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {data.recommendations.length > 0 && (
              <div className="text-xs">
                <h4 className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 mb-1.5">
                  <Lightbulb className="w-3.5 h-3.5 text-amber-500" /> Actionable Recommendations
                </h4>
                <ul className="space-y-1 text-slate-600 dark:text-slate-300">
                  {data.recommendations.map((rec, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {selectedTask && (
                <button
                  type="button"
                  onClick={() => handleSaveEstimateToSelectedTask(res)}
                  disabled={savingTaskId === key}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Est. Hours to Selected Task
                </button>
              )}
              {onApplyEstimate && (
                <button
                  type="button"
                  onClick={() => handleOpenAsNewTask(res)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-[#5D87FF] bg-[#ECF2FF] hover:bg-[#5D87FF] hover:text-white transition-colors cursor-pointer"
                >
                  Create Task with Estimate <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <AiPageHeader
        title="TaskSense AI"
        description="Intelligent task and workload diagnostic engine. Analyze deadlines, urgency, difficulty, required skills, risk warnings, and realistic hour ranges across Google Gemini and Groq."
        breadcrumbLabel="TaskSense AI"
        icon={Activity}
      />

      {/* Input Form */}
      <form
        onSubmit={handleAnalyze}
        className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A] space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Optional: Analyze an Existing Workspace Task
            </label>
            <CustomSelect
              value={selectedTaskId}
              onChange={handlePickTask}
              placeholder="Pick an existing task or describe below..."
              options={[
                { value: '', label: 'Custom Task Description' },
                ...pendingTasks.map((t) => ({
                  value: t.id,
                  label: `${t.title} (${t.priority})`,
                })),
              ]}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              Assignee Experience Level
            </label>
            <CustomSelect
              value={experienceLevel}
              onChange={(v) => setExperienceLevel(v as TaskSenseExperienceLevel)}
              options={[
                { value: 'Beginner', label: 'Beginner (More learning buffer)' },
                { value: 'Intermediate', label: 'Intermediate (Standard velocity)' },
                { value: 'Advanced', label: 'Advanced (Senior execution)' },
              ]}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Task Details & Scope *
          </label>
          <textarea
            rows={4}
            value={taskDescription}
            onChange={(e) => setTaskDescription(e.target.value)}
            placeholder="Describe the task, deliverables, dependencies, and deadline constraints..."
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
            Additional Constraints / Requirements (Optional)
          </label>
          <input
            type="text"
            value={additionalRequirements}
            onChange={(e) => setAdditionalRequirements(e.target.value)}
            placeholder="e.g., Must include unit tests, compliance review, or coordinate with design"
            className="w-full h-10 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#5D87FF]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs text-slate-400">
            Workspace context included automatically: {stats.pending} pending, {overdueTasks.length}{' '}
            overdue, {stats.completed} completed tasks.
          </span>
          <button
            type="submit"
            disabled={isAnalyzing || !taskDescription.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-[#5D87FF] hover:bg-[#4A74F0] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Clock className="w-4 h-4" />
            {isAnalyzing ? 'Running TaskSense...' : 'Run TaskSense Analysis'}
          </button>
        </div>
      </form>

      {error && (
        <div className="spike-card p-4 border-l-4 border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30 flex items-center gap-3 text-sm text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {isAnalyzing && (
        <AiProcessingSkeleton
          label="Running TaskSense AI across Google Gemini & Groq..."
          sublabel="Evaluating effort range, skills, complexity, deadline risk, and workload impact"
          rows={4}
        />
      )}

      {result && !isAnalyzing && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Side-by-Side TaskSense Diagnostic
            </h3>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Info className="w-3.5 h-3.5" />
              Speed is measured in ms; Quality & Clarity are automated structural/readability checks.
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {renderProviderCard('gemini', result.gemini)}
            {renderProviderCard('groq', result.groq)}
          </div>

          {/* Comparison Table */}
          {result.gemini.success && result.groq.success && result.gemini.data && result.groq.data && (
            <div className="spike-card p-5 bg-white dark:bg-[#151D2A] overflow-x-auto">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
                Engine Comparison Matrix
              </h4>
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400">
                    <th className="py-2 pr-4">Metric</th>
                    <th className="py-2 pr-4">Google Gemini ({result.gemini.model})</th>
                    <th className="py-2">Groq ({result.groq.model})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">Measured Speed</td>
                    <td className="py-2.5 pr-4">{formatMs(result.gemini.responseTimeMs)}</td>
                    <td className="py-2.5">{formatMs(result.groq.responseTimeMs)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">Estimated Hours</td>
                    <td className="py-2.5 pr-4">
                      {result.gemini.data.estimated_hours.minimum}–
                      {result.gemini.data.estimated_hours.maximum}h
                    </td>
                    <td className="py-2.5">
                      {result.groq.data.estimated_hours.minimum}–
                      {result.groq.data.estimated_hours.maximum}h
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">Complexity / Difficulty</td>
                    <td className="py-2.5 pr-4">
                      {result.gemini.data.complexity} / {result.gemini.data.difficulty}
                    </td>
                    <td className="py-2.5">
                      {result.groq.data.complexity} / {result.groq.data.difficulty}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-semibold">Quality / Clarity Check</td>
                    <td className="py-2.5 pr-4">
                      {result.gemini.metrics?.accuracy ?? '—'}/10 •{' '}
                      {result.gemini.metrics?.clarity ?? '—'}/10
                    </td>
                    <td className="py-2.5">
                      {result.groq.metrics?.accuracy ?? '—'}/10 •{' '}
                      {result.groq.metrics?.clarity ?? '—'}/10
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
