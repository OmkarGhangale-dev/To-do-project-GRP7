import React from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { TaskFilters } from '../../components/tasks/TaskFilters';
import { TaskTable } from '../../components/tasks/TaskTable';
import { Task } from '../../types';

interface MyTasksPageProps {
  onAddTask: () => void;
  onOpenAIBreakdown?: () => void;
  onViewTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
}

export const MyTasksPage: React.FC<MyTasksPageProps> = ({
  onAddTask,
  onOpenAIBreakdown,
  onViewTask,
  onEditTask,
  onDeleteTask,
}) => {
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-slate-50 tracking-tight">
            My Tasks
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Manage, schedule, and track all your tasks with advanced filters
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenAIBreakdown && (
            <button
              onClick={onOpenAIBreakdown}
              className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-[#5D87FF] hover:from-indigo-700 hover:to-[#4570EA] active:scale-95 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs shadow-indigo-500/25 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              AI Task Breakdown
            </button>
          )}
          <button
            onClick={onAddTask}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs shadow-blue-600/30 transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create Task
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <TaskFilters />

      {/* Task Table */}
      <TaskTable
        onViewTask={onViewTask}
        onEditTask={onEditTask}
        onDeleteTask={onDeleteTask}
        onAddTask={onAddTask}
      />
    </div>
  );
};
