import { TaskPriority, TaskCategory } from './index';

export interface AIProviderMetrics {
  speedMs: number;
  accuracy: number;
  clarity: number;
}

export type BreakdownComplexity = 'Simple' | 'Moderate' | 'Complex';

export interface BreakdownSubtask {
  id: string;
  order: number;
  title: string;
  notes: string;
  estimatedMinutes: number;
  suggestedPriority: TaskPriority;
  suggestedDueDate: string;
  completed: boolean;
}

export interface BreakdownProviderResult {
  status: 'success' | 'error';
  model: string;
  responseTimeMs: number | null;
  summary: string;
  subtasks: Array<{
    order: number;
    title: string;
    notes: string;
    estimatedMinutes: number;
    suggestedPriority: TaskPriority;
    suggestedDueDate: string;
  }>;
  metrics: AIProviderMetrics | null;
  error: string | null;
}

export interface BreakdownCompareResponse {
  gemini: BreakdownProviderResult;
  groq: BreakdownProviderResult;
}

export type ImprovementCategory =
  | 'Grammar'
  | 'Clarity'
  | 'Professional tone'
  | 'Sentence structure'
  | 'Actionability';

export interface ImprovementIndicator {
  category: ImprovementCategory | string;
  scoreBefore: number;
  scoreAfter: number;
  note: string;
}

export interface DescriptionImproverProviderResult {
  status: 'success' | 'error';
  model: string;
  responseTimeMs: number | null;
  improved: string;
  highlights: string[];
  indicators: ImprovementIndicator[];
  metrics: AIProviderMetrics | null;
  error: string | null;
}

export interface DescriptionImproveCompareResponse {
  gemini: DescriptionImproverProviderResult;
  groq: DescriptionImproverProviderResult;
}

export interface ActionIQExtractedTask {
  id: string;
  title: string;
  description: string;
  reason?: string;
  assignee: string | null;
  deadline: string | null;
  priority: TaskPriority;
  selected: boolean;
}

export interface ActionIQProviderResult {
  status: 'success' | 'error';
  model: string;
  responseTimeMs: number | null;
  summary: string;
  actions: ActionIQExtractedTask[];
  metrics: AIProviderMetrics | null;
  error: string | null;
}

export interface ActionIQCompareResponse {
  gemini: ActionIQProviderResult;
  groq: ActionIQProviderResult;
}

export type TaskCategoryOptional = TaskCategory;
