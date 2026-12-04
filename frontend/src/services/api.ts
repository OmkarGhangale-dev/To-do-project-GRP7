import { getFreshIdToken } from './firebase';
import { CollaboratorCandidate, SharePermission, TaskInvitation } from '../types/sharing';
import { TaskSenseCompareResponse, TaskSenseExperienceLevel } from '../types';
import {
  ActionIQCompareResponse,
  BreakdownComplexity,
  BreakdownCompareResponse,
  DescriptionImproveCompareResponse,
} from '../types/ai';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const TOKEN_KEY = 'taskflow_auth_token_v3';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: any;

  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export const getStoredToken = (): string | null => {
  return localStorage.getItem(TOKEN_KEY);
};

export const setStoredToken = (token: string | null) => {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
};

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  // Always get a fresh ID token using auth.currentUser.getIdToken()
  let token = await getFreshIdToken(false);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  // If unauthorized, attempt a forced token refresh and retry once
  if (response.status === 401) {
    try {
      const freshToken = await getFreshIdToken(true);
      if (freshToken && freshToken !== token) {
        headers['Authorization'] = `Bearer ${freshToken}`;
        response = await fetch(`${API_BASE_URL}${endpoint}`, {
          ...options,
          headers,
        });
      }
    } catch (refreshErr) {
      console.warn('Auto token refresh retry failed:', refreshErr);
    }
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorMsg = data.message || `Request failed with status ${response.status}`;
    throw new ApiError(errorMsg, response.status, data.code, data);
  }

  return data;
}

export const api = {
  // Auth
  async googleAuth(token: string) {
    return request<{ success: boolean; token: string; data: any }>('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken: token }),
    });
  },

  async login(payload: { idToken?: string; email?: string; password?: string }) {
    return request<{ success: boolean; token: string; data: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async register(payload: { name: string; email: string; password?: string }) {
    return request<{ success: boolean; token: string; data: any }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getProfile() {
    return request<{ success: boolean; data: any }>('/auth/profile', {
      method: 'GET',
    });
  },

  async updateProfile(payload: { name: string }) {
    return request<{ success: boolean; data: any }>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // Tasks
  async getTasks() {
    return request<{ success: boolean; count: number; data: any[] }>('/tasks', {
      method: 'GET',
    });
  },

  async createTask(taskData: {
    title: string;
    description?: string;
    categoryId?: string | null;
    priority?: string;
    status?: string;
    dueDate?: string | null;
    dueTime?: string | null;
    category?: string | null;
    tags?: string[];
    assignedTo?: string | null;
    estimatedHours?: number | null;
    ownerName?: string | null;
  }) {
    return request<{ success: boolean; data: any }>('/tasks', {
      method: 'POST',
      body: JSON.stringify(taskData),
    });
  },

  async updateTask(
    taskId: string,
    updateData: {
      title?: string;
      description?: string;
      categoryId?: string | null;
      priority?: string;
      status?: string;
      dueDate?: string | null;
      dueTime?: string | null;
      category?: string | null;
      tags?: string[];
      assignedTo?: string | null;
      estimatedHours?: number | null;
      completedAt?: string | null;
      lastUpdatedBy?: string;
      expectedVersion?: number;
      activityItem?: {
        id?: string;
        actorName?: string;
        action: string;
        timestamp?: string;
      };
    }
  ) {
    return request<{ success: boolean; data: any }>(`/tasks/${taskId}`, {
      method: 'PUT',
      body: JSON.stringify(updateData),
    });
  },

  async deleteTask(taskId: string) {
    return request<{ success: boolean; message: string }>(`/tasks/${taskId}`, {
      method: 'DELETE',
    });
  },

  // Categories
  async getCategories() {
    return request<{ success: boolean; count: number; data: any[] }>('/categories', {
      method: 'GET',
    });
  },

  async createCategory(categoryName: string) {
    return request<{ success: boolean; data: any }>('/categories', {
      method: 'POST',
      body: JSON.stringify({ categoryName }),
    });
  },

  async deleteCategory(categoryId: string) {
    return request<{ success: boolean; message: string }>(`/categories/${categoryId}`, {
      method: 'DELETE',
    });
  },

  // Admin APIs
  async getAdminUsers() {
    return request<{ success: boolean; count: number; data: any[] }>('/admin/users', {
      method: 'GET',
    });
  },

  async updateUserRole(uid: string, role: 'admin' | 'user') {
    return request<{ success: boolean; message: string; data: any }>(`/admin/users/${uid}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
    });
  },

  async getAdminStats() {
    return request<{ success: boolean; data: any }>('/admin/stats', {
      method: 'GET',
    });
  },

  // ── AI endpoints ──────────────────────────────────────────────────────────

  async aiPrioritizeTasks(tasks: Array<{
    id: string;
    title: string;
    description?: string;
    dueDate?: string | null;
    priority?: string;
    status?: string;
    category?: string;
  }>) {
    return request<{
      success: boolean;
      data: {
        recommendations: Array<{
          id: string;
          suggestedPriority: 'High' | 'Medium' | 'Low';
          suggestedOrder: number;
          reason: string;
        }>;
        summary: string;
      };
    }>('/ai/prioritize', {
      method: 'POST',
      body: JSON.stringify({ tasks }),
    });
  },

  async aiGetNextTask(tasks: Array<{
    id: string;
    title: string;
    description?: string;
    dueDate?: string | null;
    priority?: string;
    status?: string;
    category?: string;
  }>) {
    return request<{
      success: boolean;
      data: {
        recommendation: {
          id: string;
          title: string;
          reason: string;
          urgencyScore: number;
        } | null;
        message?: string;
      };
    }>('/ai/next-task', {
      method: 'POST',
      body: JSON.stringify({ tasks }),
    });
  },

  async aiComparePrioritizeTasks(
    tasks: Array<{
      id: string;
      title: string;
      description?: string;
      dueDate?: string | null;
      priority?: string;
      status?: string;
      category?: string;
    }>
  ) {
    return request<{
      success: boolean;
      data: {
        empty: boolean;
        message?: string;
        gemini: {
          status: 'success' | 'error';
          model: string;
          responseTimeMs: number | null;
          recommendations: Array<{
            id: string;
            suggestedPriority: 'High' | 'Medium' | 'Low';
            suggestedOrder: number;
            reason: string;
          }>;
          summary: string;
          metrics: {
            speedMs: number;
            accuracy: number;
            clarity: number;
          } | null;
          error: string | null;
        } | null;
        groq: {
          status: 'success' | 'error';
          model: string;
          responseTimeMs: number | null;
          recommendations: Array<{
            id: string;
            suggestedPriority: 'High' | 'Medium' | 'Low';
            suggestedOrder: number;
            reason: string;
          }>;
          summary: string;
          metrics: {
            speedMs: number;
            accuracy: number;
            clarity: number;
          } | null;
          error: string | null;
        } | null;
      };
    }>('/ai/compare-prioritize', {
      method: 'POST',
      body: JSON.stringify({ tasks }),
    });
  },

  async aiCompareNextTask(
    tasks: Array<{
      id: string;
      title: string;
      description?: string;
      dueDate?: string | null;
      priority?: string;
      status?: string;
      category?: string;
    }>
  ) {
    return request<{
      success: boolean;
      data: {
        empty: boolean;
        message?: string;
        gemini: {
          status: 'success' | 'error';
          model: string;
          responseTimeMs: number | null;
          recommendation: {
            id: string;
            title: string;
            reason: string;
            urgencyScore: number;
          } | null;
          metrics: {
            speedMs: number;
            accuracy: number;
            clarity: number;
          } | null;
          error: string | null;
        } | null;
        groq: {
          status: 'success' | 'error';
          model: string;
          responseTimeMs: number | null;
          recommendation: {
            id: string;
            title: string;
            reason: string;
            urgencyScore: number;
          } | null;
          metrics: {
            speedMs: number;
            accuracy: number;
            clarity: number;
          } | null;
          error: string | null;
        } | null;
      };
    }>('/ai/compare-next-task', {
      method: 'POST',
      body: JSON.stringify({ tasks }),
    });
  },

  async aiCompareBreakdown(payload: {
    title: string;
    description?: string;
    complexity?: BreakdownComplexity;
    dueDate?: string;
  }) {
    return request<{ success: boolean; data: BreakdownCompareResponse }>(
      '/ai/compare-breakdown',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async compareTaskSense(payload: {
    taskDescription: string;
    experienceLevel: TaskSenseExperienceLevel;
    additionalRequirements?: string;
    taskContext?: {
      title?: string;
      priority?: string;
      status?: string;
      dueDate?: string;
      pendingCount?: number;
      overdueCount?: number;
      completedCount?: number;
    } | null;
  }) {
    return request<{ success: boolean; data: TaskSenseCompareResponse }>(
      '/ai/tasksense/compare',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async aiCompareImproveDescription(payload: {
    description: string;
    focus?: 'balanced' | 'clarity' | 'details' | 'actionable';
    taskTitle?: string;
  }) {
    return request<{ success: boolean; data: DescriptionImproveCompareResponse }>(
      '/ai/compare-improve-description',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async aiCompareActionIQ(payload: {
    notesText?: string;
    tasks?: Array<{
      id: string;
      title: string;
      description?: string;
      dueDate?: string | null;
      priority?: string;
      status?: string;
      category?: string;
    }>;
    mode: 'notes' | 'workspace';
  }) {
    return request<{ success: boolean; data: ActionIQCompareResponse }>(
      '/ai/compare-actioniq',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async getEmailStatus() {
    return request<{
      success: boolean;
      data: {
        configured: boolean;
        host: string | null;
        port: number;
        secure: boolean;
        from: string | null;
      };
    }>('/shares/email-status', { method: 'GET' });
  },

  async sendTestEmail(email?: string) {
    return request<{ success: boolean; message: string; data: any }>('/shares/test-email', {
      method: 'POST',
      body: JSON.stringify(email ? { email } : {}),
    });
  },

  // ── Task Sharing, Invitations & Notifications ─────────────────────────────

  async lookupUserByEmail(email: string) {
    return request<{ success: boolean; data: CollaboratorCandidate }>(
      `/shares/lookup?email=${encodeURIComponent(email.trim().toLowerCase())}`,
      { method: 'GET' }
    );
  },

  async sendShareInvitation(payload: {
    taskId: string;
    recipientEmail: string;
    permission: SharePermission;
  }) {
    return request<{ success: boolean; message: string; data: TaskInvitation }>('/shares/invite', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getShareInvitations() {
    return request<{
      success: boolean;
      data: { incoming: TaskInvitation[]; outgoing: TaskInvitation[] };
    }>('/shares/invitations', { method: 'GET' });
  },

  async acceptShareInvitation(invitationId: string) {
    return request<{ success: boolean; message: string; data: { invitation: TaskInvitation; task: any } }>(
      `/shares/invitations/${invitationId}/accept`,
      { method: 'POST' }
    );
  },

  async declineShareInvitation(invitationId: string) {
    return request<{ success: boolean; message: string; data: TaskInvitation }>(
      `/shares/invitations/${invitationId}/decline`,
      { method: 'POST' }
    );
  },

  async revokeShareInvitation(invitationId: string) {
    return request<{ success: boolean; message: string; data: TaskInvitation }>(
      `/shares/invitations/${invitationId}/revoke`,
      { method: 'POST' }
    );
  },

  async updateCollaboratorPermission(
    taskId: string,
    userId: string,
    permission: SharePermission
  ) {
    return request<{ success: boolean; message: string; data: any }>(
      `/shares/tasks/${taskId}/collaborators/${userId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ permission }),
      }
    );
  },

  async removeCollaborator(taskId: string, userId: string) {
    return request<{ success: boolean; message: string; data: any }>(
      `/shares/tasks/${taskId}/collaborators/${userId}`,
      { method: 'DELETE' }
    );
  },

  async getNotifications() {
    return request<{ success: boolean; data: any[] }>('/shares/notifications', { method: 'GET' });
  },

  async markNotificationReadApi(id: string) {
    return request<{ success: boolean; data: any }>(`/shares/notifications/${id}/read`, {
      method: 'PUT',
    });
  },

  async markAllNotificationsReadApi() {
    return request<{ success: boolean; message: string }>('/shares/notifications/read-all', {
      method: 'PUT',
    });
  },

  async clearNotificationsApi() {
    return request<{ success: boolean; message: string }>('/shares/notifications', {
      method: 'DELETE',
    });
  },
};
