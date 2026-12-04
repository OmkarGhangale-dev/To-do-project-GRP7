import React, { useState, useEffect, useMemo } from 'react';
import {
  Share2,
  Mail,
  Eye,
  Edit3,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  Search,
  Clock,
  XCircle,
  Loader2,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { Task } from '../../types';
import { SharePermission, CollaboratorCandidate } from '../../types/sharing';
import { useTask } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';

interface ShareTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  task: Task | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ShareTaskModal: React.FC<ShareTaskModalProps> = ({
  isOpen,
  onClose,
  task: propTask,
}) => {
  const { currentUser } = useAuth();
  const {
    tasks,
    outgoingInvitations,
    lookupUserByEmail,
    shareTask,
    revokeInvitation,
  } = useTask();

  const task = propTask ? tasks.find((t) => t.id === propTask.id) || propTask : null;

  const [emailInput, setEmailInput] = useState('');
  const [permission, setPermission] = useState<SharePermission>('edit');
  const [matchedUser, setMatchedUser] = useState<CollaboratorCandidate | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setEmailInput('');
      setPermission('edit');
      setMatchedUser(null);
      setLookupError('');
      setSubmitError('');
      setIsLookingUp(false);
      setIsSubmitting(false);
    }
  }, [isOpen, task?.id]);

  // Live debounced lookup against registered users when valid email is typed
  useEffect(() => {
    const clean = emailInput.trim().toLowerCase();
    setMatchedUser(null);
    setLookupError('');

    if (!clean || !EMAIL_REGEX.test(clean)) {
      setIsLookingUp(false);
      return;
    }

    if (clean === (currentUser?.email || '').toLowerCase().trim()) {
      setLookupError('You cannot invite yourself to your own task.');
      setIsLookingUp(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsLookingUp(true);
      try {
        const user = await lookupUserByEmail(clean);
        setMatchedUser(user);
        setLookupError('');
      } catch (err: any) {
        setMatchedUser(null);
        setLookupError(err.message || 'No registered user found for this email.');
      } finally {
        setIsLookingUp(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [emailInput, currentUser?.email, lookupUserByEmail]);

  const taskPendingInvites = useMemo(() => {
    if (!task) return [];
    return outgoingInvitations.filter(
      (i) => i.taskId === task.id && i.status === 'pending'
    );
  }, [outgoingInvitations, task]);

  if (!task) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = emailInput.trim().toLowerCase();
    setSubmitError('');

    if (!clean) {
      setSubmitError('Please enter a registered user email address.');
      return;
    }
    if (!EMAIL_REGEX.test(clean)) {
      setSubmitError('Please enter a valid email address format.');
      return;
    }
    if (clean === (currentUser?.email || '').toLowerCase().trim()) {
      setSubmitError('You cannot share this task with yourself.');
      return;
    }
    if (
      (task.sharedWith || []).some(
        (c) => (c.email || '').toLowerCase() === clean
      )
    ) {
      setSubmitError(`${clean} already has access to this task.`);
      return;
    }
    if (
      taskPendingInvites.some(
        (i) => (i.inviteeEmail || '').toLowerCase() === clean
      )
    ) {
      setSubmitError(`An invitation is already pending for ${clean}.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const ok = await shareTask(task.id, clean, permission);
      if (ok) {
        setEmailInput('');
        setMatchedUser(null);
        onClose();
      }
    } catch (err: any) {
      setSubmitError(err.message || 'Could not send collaboration invitation.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Share Task"
      subtitle="Invite a registered TaskFlow user by email to collaborate in real time"
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Task Information Summary */}
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-[#EEF2F6] dark:border-slate-800 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#5D87FF]">
              Task to Share
            </span>
            <span className="text-[11px] font-medium text-slate-400">
              Owner: <strong className="text-slate-700 dark:text-slate-200">{task.ownerName}</strong>
            </span>
          </div>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">{task.title}</h4>
          {task.description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
              {task.description}
            </p>
          )}
        </div>

        {/* Email Input + Live Registered User Verification */}
        <div className="space-y-2">
          <label
            htmlFor="share-email-input"
            className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            Collaborator Email Address <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="share-email-input"
              type="email"
              value={emailInput}
              onChange={(e) => {
                setEmailInput(e.target.value);
                setSubmitError('');
              }}
              placeholder="colleague@example.com"
              className="form-input pl-10 pr-10"
              autoComplete="off"
            />
            {isLookingUp && (
              <Loader2 className="w-4 h-4 text-[#5D87FF] animate-spin absolute right-3.5 top-1/2 -translate-y-1/2" />
            )}
            {!isLookingUp && EMAIL_REGEX.test(emailInput.trim()) && matchedUser && (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
            )}
            {!isLookingUp && !matchedUser && !emailInput.trim() && (
              <Search className="w-4 h-4 text-slate-300 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
          </div>

          {/* Matched Registered User Profile Preview */}
          {matchedUser && (
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between gap-3 animate-in">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={matchedUser.avatar}
                  alt={matchedUser.name}
                  className="w-9 h-9 rounded-xl object-cover shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {matchedUser.name}
                    <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {matchedUser.email} • {matchedUser.department}
                  </div>
                </div>
              </div>
              <span className="badge badge-green shrink-0">Registered</span>
            </div>
          )}

          {/* Account lookup feedback */}
          {!isLookingUp && lookupError && (
            <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{lookupError}</span>
            </div>
          )}
        </div>

        {/* Permission Selection */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Access Permission
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setPermission('view')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                permission === 'view'
                  ? 'border-[#5D87FF] bg-[#ECF2FF]/70 dark:bg-blue-950/40'
                  : 'border-[#EEF2F6] dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <Eye className="w-3.5 h-3.5 text-[#5D87FF]" />
                  View Only
                </span>
                {permission === 'view' && (
                  <CheckCircle2 className="w-4 h-4 text-[#5D87FF]" />
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                Can view task details, deadlines, and live updates, but cannot edit or complete.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setPermission('edit')}
              className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                permission === 'edit'
                  ? 'border-[#5D87FF] bg-[#ECF2FF]/70 dark:bg-blue-950/40'
                  : 'border-[#EEF2F6] dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <Edit3 className="w-3.5 h-3.5 text-[#13DEB9]" />
                  Can Edit
                </span>
                {permission === 'edit' && (
                  <CheckCircle2 className="w-4 h-4 text-[#5D87FF]" />
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                Can edit details, priority, deadline, workflow stage, and mark the task completed.
              </p>
            </button>
          </div>
        </div>

        {/* Pending Invitations on this Task */}
        {taskPendingInvites.length > 0 && (
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-[#EEF2F6] dark:border-slate-800 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-500" />
              Pending Invitations ({taskPendingInvites.length})
            </div>
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {taskPendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-[#1E2530] border border-[#EEF2F6] dark:border-slate-800 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate block">
                      {inv.inviteeName || inv.inviteeEmail}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {inv.inviteeEmail} • {inv.permission === 'edit' ? 'Can Edit' : 'View Only'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => revokeInvitation(inv.id)}
                    className="px-2 py-1 rounded-md text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Submit Validation Error */}
        {submitError && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#EEF2F6] dark:border-slate-800">
          <button type="button" onClick={onClose} className="btn-ghost text-xs">
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting || isLookingUp}
            className="btn-primary text-xs sm:text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
            {isSubmitting ? 'Sending Invitation...' : 'Send Invitation'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
