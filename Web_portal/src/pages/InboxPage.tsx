import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { MessageSquare, ArrowRight } from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import ContextualChatDrawer from '../components/ContextualChatDrawer';

interface ConversationSummary {
  id: string;
  entityType: 'travelRequest' | 'assignment' | 'recovery';
  entityId: string;
  tripId?: string | null;
  travelerId: string;
  operatorId: string;
  lastMessage?: string;
  lastMessageAt?: any;
}

export default function InboxPage() {
  const { user } = useAuthStore();
  const [threads, setThreads] = useState<ConversationSummary[]>([]);
  const [active, setActive] = useState<ConversationSummary | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const q = query(collection(db, 'conversations'), where('operatorId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConversationSummary, 'id'>),
        }));
        list.sort((a, b) => {
          const aMs = a.lastMessageAt?.toMillis?.() ?? 0;
          const bMs = b.lastMessageAt?.toMillis?.() ?? 0;
          return bMs - aMs;
        });
        setThreads(list);
      },
      (err) => {
        console.error('Failed to load inbox threads:', err);
      },
    );
    return () => unsub();
  }, [user?.uid]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Ecosystem Communications"
        title="Traveler Inbox"
        description="Real-time contextual threads linked to travel requests, pickups, and disruption recovery plans."
        icon={MessageSquare}
      />

      {threads.length === 0 ? (
        <div className="card p-10 text-center">
          <MessageSquare className="mx-auto h-10 w-10 text-brand-300/70" />
          <p className="mt-3 font-sharetech text-base text-ink">No active conversations yet</p>
          <p className="mt-1 text-sm text-ink-muted">
            When travelers message you about a booking, pickup, or flight delay, threads appear here in real time.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {threads.map((t) => (
            <button
              key={t.id}
              onClick={() => setActive(t)}
              className="card-hover flex items-center justify-between text-left"
            >
              <div className="min-w-0 flex-1 pr-4">
                <div className="flex items-center gap-2">
                  <span className="badge-blue uppercase">{t.entityType}</span>
                  <span className="truncate font-data text-xs text-ink-subtle">ID: {t.entityId}</span>
                </div>
                <p className="mt-1.5 truncate text-sm text-ink">
                  {t.lastMessage || 'Open conversation'}
                </p>
              </div>
              <span className="icon-btn">
                <ArrowRight className="h-4 w-4" />
              </span>
            </button>
          ))}
        </div>
      )}

      {active && (
        <ContextualChatDrawer
          open
          onClose={() => setActive(null)}
          conversationId={active.id}
          entityType={active.entityType}
          entityId={active.entityId}
          travelerId={active.travelerId}
          tripId={active.tripId}
          title={`${active.entityType.toUpperCase()} · ${active.entityId.slice(0, 8)}`}
        />
      )}
    </div>
  );
}
