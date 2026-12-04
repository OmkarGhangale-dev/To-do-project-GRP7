export type SharePermission = 'view' | 'edit';

export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';

export type RealtimeSyncStatus = 'connected' | 'connecting' | 'offline' | 'error';

export interface CollaboratorCandidate {
  id: string;
  name: string;
  email: string;
  department: string;
  avatar: string;
}

export interface SharedCollaborator {
  userId: string;
  name: string;
  email: string;
  avatar: string;
  permission: SharePermission;
  sharedAt: string; // ISO string
}

export interface TaskInvitation {
  id: string;
  taskId: string;
  taskTitle: string;
  taskDescription?: string;
  taskPriority?: string;
  taskDueDate?: string | null;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  inviteeId: string;
  inviteeEmail: string;
  inviteeName: string;
  inviteeAvatar?: string;
  permission: SharePermission;
  status: InvitationStatus;
  emailDeliveryStatus?: 'pending' | 'sent' | 'skipped' | 'failed';
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  respondedAt?: string | null;
}

export interface TaskActivityItem {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  timestamp: string; // ISO string
}

export interface SyncEventInfo {
  taskId: string;
  actorName: string;
  summary: string;
  timestamp: string; // ISO string
}
