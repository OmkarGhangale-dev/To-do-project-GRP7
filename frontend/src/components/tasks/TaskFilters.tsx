import React from 'react';
import { Search, RotateCcw, Download } from 'lucide-react';
import { useTask } from '../../context/TaskContext';
import { CustomSelect } from '../common/CustomSelect';

interface TaskFiltersProps {
  onExportCSV?: () => void;
}

export const TaskFilters: React.FC<TaskFiltersProps> = ({ onExportCSV }) => {
  const {
    searchQuery,
    setSearchQuery,
    selectedCategory,
    setSelectedCategory,
    selectedPriority,
    setSelectedPriority,
    selectedStatus,
    setSelectedStatus,
    filteredTasks,
  } = useTask();

  const handleExport = () => {
    if (onExportCSV) {
      onExportCSV();
      return;
    }
    const headers = ['ID', 'Title', 'Category', 'Priority', 'Status', 'Due Date', 'Assignee'];
    const rows = filteredTasks.map((t) => [
      t.id,
      `"${t.title.replace(/"/g, '""')}"`,
      t.category,
      t.priority,
      t.status,
      t.dueDate,
      `"${t.assignedTo || t.ownerName}"`,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `taskflow_tasks_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedCategory !== 'All' ||
    selectedPriority !== 'All' ||
    selectedStatus !== 'All';

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('All');
    setSelectedPriority('All');
    setSelectedStatus('All');
  };

  return (
    <div className="spike-card p-5 space-y-4">
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3.5 justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by task title, description, or tag..."
            className="w-full pl-9.5 pr-4 py-2 bg-[#F4F6FA] dark:bg-slate-800/80 border border-transparent dark:border-slate-700/60 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-hidden focus:bg-white dark:focus:bg-slate-900 focus:border-[#5D87FF] transition-all"
          />
        </div>

        <div className="flex items-center gap-2 self-end md:self-auto">
          {hasActiveFilters && (
            <button
              onClick={resetFilters}
              className="px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-[#F4F6FA] dark:bg-slate-800 rounded-xl hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filters
            </button>
          )}

          <button
            onClick={handleExport}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-[#EEF2F6] dark:border-slate-700 rounded-xl hover:bg-[#F4F6FA] dark:hover:bg-slate-750 transition-colors flex items-center gap-1.5 shadow-2xs"
          >
            <Download className="w-3.5 h-3.5 text-[#5D87FF]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filter Selectors Bar with Custom Styled Dropdowns */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#EEF2F6] dark:border-slate-800/80">
        <div className="relative">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Status
          </label>
          <CustomSelect
            value={selectedStatus}
            onChange={setSelectedStatus}
            ariaLabel="Filter by Status"
            size="sm"
            options={[
              { value: 'All', label: 'All Statuses' },
              { value: 'To Do', label: 'To Do', dotColor: 'bg-slate-400' },
              { value: 'In Progress', label: 'In Progress', dotColor: 'bg-[#5D87FF]' },
              { value: 'In Review', label: 'In Review', dotColor: 'bg-[#49BEFF]' },
              { value: 'Completed', label: 'Completed', dotColor: 'bg-[#13DEB9]' },
            ]}
          />
        </div>

        <div className="relative">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Priority
          </label>
          <CustomSelect
            value={selectedPriority}
            onChange={setSelectedPriority}
            ariaLabel="Filter by Priority"
            size="sm"
            options={[
              { value: 'All', label: 'All Priorities' },
              { value: 'Low', label: 'Low Priority', dotColor: 'bg-slate-400' },
              { value: 'Medium', label: 'Medium Priority', dotColor: 'bg-[#5D87FF]' },
              { value: 'High', label: 'High Priority', dotColor: 'bg-[#FFAE1F]' },
              { value: 'Urgent', label: 'Urgent Priority', dotColor: 'bg-[#FA896B]' },
            ]}
          />
        </div>

        <div className="relative">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
            Category
          </label>
          <CustomSelect
            value={selectedCategory}
            onChange={setSelectedCategory}
            ariaLabel="Filter by Category"
            size="sm"
            options={[
              { value: 'All', label: 'All Categories' },
              { value: 'Development', label: 'Development' },
              { value: 'Design', label: 'Design' },
              { value: 'Marketing', label: 'Marketing' },
              { value: 'Research', label: 'Research' },
              { value: 'Operations', label: 'Operations' },
              { value: 'Productivity', label: 'Productivity' },
            ]}
          />
        </div>
      </div>
    </div>
  );
};
