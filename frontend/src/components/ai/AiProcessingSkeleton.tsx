import React from 'react';
import { Loader2, Sparkles } from 'lucide-react';

interface AiProcessingSkeletonProps {
  label?: string;
  sublabel?: string;
  rows?: number;
}

export const AiProcessingSkeleton: React.FC<AiProcessingSkeletonProps> = ({
  label = 'Analysing with Google Gemini & Groq...',
  sublabel = 'Sending identical prompts to both providers in parallel',
  rows = 3,
}) => {
  return (
    <div className="spike-card p-6 space-y-4 animate-in" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-[#ECF2FF] dark:bg-blue-950/50 flex items-center justify-center text-[#5D87FF]">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <Sparkles className="w-3.5 h-3.5 text-[#5D87FF]" />
            <span>{label}</span>
          </div>
          <p className="text-xs text-slate-400 dark:text-slate-500">{sublabel}</p>
        </div>
      </div>

      <div className="space-y-3 pt-1">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse"
            style={{ opacity: 1 - i * 0.15 }}
          />
        ))}
      </div>
    </div>
  );
};
