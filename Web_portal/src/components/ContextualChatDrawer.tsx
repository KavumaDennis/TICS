import React, { useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Send, X, MessageSquare, ShieldCheck } from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';

interface ChatMessage {
  id: string;
  senderId: string;
  senderRole: 'traveler' | 'operator' | 'driver' | 'system';
  type?: string;
  text: string;
  createdAt?: any;
}

interface ContextualChatDrawerProps {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  entityType: 'travelRequest' | 'assignment' | 'recovery';
  entityId: string;
  travelerId: string;
  tripId?: string | null;
  title: string;
}

const OPERATOR_QUICK_UPDATES = [
  'Driver dispatched — tracking is now live in your TICS app.',
  'Driver is waiting at Arrivals Gate with your name board.',
  'Pickup window adjusted to match your updated flight ETA.',
];

export default function ContextualChatDrawer({
  open,
  onClose,
  conversationId,
  entityType,
  entityId,
  travelerId,
  tripId,
  title,
}: ContextualChatDrawerProps) {
  const { user } = useAuthStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !conversationId) return;
    setChatError(null);
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    const q = query(
      collection(db, 'conversations', conversationId, 'messages'),
      orderBy('createdAt', 'asc'),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) })));
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
      },
      (err) => {
        setChatError(err?.message || 'Unable to load conversation messages.');
      },
    );
    return () => {
      unsub();
      if (scrollTimer) clearTimeout(scrollTimer);
    };
  }, [open, conversationId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? draft).trim();
    if (!text || !user?.uid || sending) return;
    setSending(true);
    setChatError(null);
    try {
      await setDoc(
        doc(db, 'conversations', conversationId),
        {
          entityType,
          entityId,
          tripId: tripId || null,
          travelerId,
          operatorId: user.uid,
          participantIds: Array.from(new Set([travelerId, user.uid].filter(Boolean))),
          lastMessage: text.slice(0, 140),
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await addDoc(collection(db, 'conversations', conversationId, 'messages'), {
        senderId: user.uid,
        senderRole: 'operator',
        type: 'text',
        text,
        createdAt: serverTimestamp(),
      });
      if (!overrideText) setDraft('');
    } catch (err: any) {
      setChatError(err?.message || 'Failed to send message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-panel flex h-full w-full max-w-md flex-col border-l border-brand-500/25 text-ink shadow-float">
        <div className="flex items-center justify-between border-b border-brand-500/20 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-brand-500/30 bg-brand-600/35 text-brand-200">
              <MessageSquare className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-sharetech text-sm text-ink">{title}</h3>
              <p className="text-xs text-ink-muted">Live Traveler ↔ Operator Thread</p>
            </div>
          </div>
          <button onClick={onClose} className="icon-btn rounded-full" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 ? (
            <div className="card p-6 text-center">
              <ShieldCheck className="mx-auto h-7 w-7 text-brand-300" />
              <p className="mt-2 font-sharetech text-sm text-ink">No messages yet</p>
              <p className="mt-1 text-xs text-ink-muted">
                Keep traveler coordination inside TICS. Flight shifts and status alerts appear here automatically.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isSystem = m.senderRole === 'system' || m.type === 'system_event';
              const isMine = m.senderId === user?.uid;
              if (isSystem) {
                return (
                  <div
                    key={m.id}
                    className="mx-auto max-w-[90%] border border-brand-500/35 bg-brand-600/20 px-3.5 py-2 text-center font-sharetech text-xs text-brand-200"
                  >
                    {m.text}
                  </div>
                );
              }
              return (
                <div key={m.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[82%] px-4 py-2.5 text-sm ${
                      isMine
                        ? 'border border-brand-400/35 bg-brand-600/35 text-white'
                        : 'border border-brand-500/25 bg-white/[0.06] text-ink'
                    }`}
                  >
                    <p className="mb-1 font-sharetech text-[10px] uppercase tracking-wider text-brand-200">
                      {isMine ? 'You (Operator)' : m.senderRole}
                    </p>
                    <p className="leading-relaxed">{m.text}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {chatError && (
          <div className="mx-4 mt-3 border border-danger-500/35 bg-danger-500/10 px-3 py-2 text-xs text-danger-300" role="alert">
            {chatError}
          </div>
        )}

        <div className="flex gap-2 overflow-x-auto border-t border-brand-500/15 px-4 py-2.5">
          {OPERATOR_QUICK_UPDATES.map((q) => (
            <button
              key={q}
              type="button"
              title={q}
              disabled={sending}
              onClick={() => sendMessage(q)}
              className="btn-secondary min-h-[32px] shrink-0 rounded-full px-3 text-xs disabled:opacity-50"
            >
              {q.slice(0, 38)}…
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex items-center gap-2 border-t border-brand-500/20 p-4"
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a message to traveler..."
            className="input-field rounded-full"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="btn-primary h-10 w-10 shrink-0 rounded-full p-0"
            aria-label="Send"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
