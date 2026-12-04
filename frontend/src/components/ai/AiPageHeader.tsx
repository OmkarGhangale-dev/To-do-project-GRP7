import React from 'react';
import { LucideIcon, Sparkles, ChevronRight } from 'lucide-react';

interface AiPageHeaderProps {
  title: string;
  description: string;
  breadcrumbLabel: string;
  icon: LucideIcon;
  iconBgClass?: string;
  iconColorClass?: string;
  badgeText?: string;
  actions?: React.ReactNode;
}

export const AiPageHeader: React.FC<AiPageHeaderProps> = ({
  title,
  description,
  breadcrumbLabel,
  icon: Icon,
  iconBgClass = 'bg-[#ECF2FF] dark:bg-blue-950/50',
  iconColorClass = 'text-[#5D87FF]',
  badgeText = 'Gemini & Groq Dual Engine',
  actions,
}) => {
  return (
    <div className="spike-card p-5 sm:p-6 bg-white dark:bg-[#151D2A]">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs font-medium text-slate-400 dark:text-slate-500"
        >
          <span>AI Workspace</span>
          <ChevronRight className="w-3.5 h-3.5" />
          <span className="text-[#5D87FF] font-semibold">{breadcrumbLabel}</span>
        </nav>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50">
          <Sparkles className="w-3 h-3" />
          {badgeText}
        </span>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${iconBgClass}`}
          >
            <Icon className={`w-5 h-5 ${iconColorClass}`} />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed max-w-2xl">
              {description}
            </p>
          </div>
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </div>
  );
};
