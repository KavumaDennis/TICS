import { create } from 'zustand';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from 'firebase/firestore';

import {
  assistantChat,
  getProactiveTripBriefing,
  type AssistantExecutedTool,
  type AssistantHistoryItem,
  type ProactiveTripBriefing,
} from '@/src/firebase/callables';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

/* =========================
   TYPES
========================= */

export type AssistantSuggestedAction = {
  id: string;
  label: string;
  icon: string;
  route: string;
};

export type AssistantMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  executedTools?: AssistantExecutedTool[];
  createdAt?: any;
};

export type AssistantConversationSummary = {
  id: string;
  tripId?: string | null;
  summary?: string;
  lastMessage?: string;
  status?: 'active' | 'archived';
  messageCount?: number;
  updatedAt?: any;
};

type AssistantState = {
  conversationId: string | null;
  tripId: string | null;
  messages: AssistantMessage[];
  conversations: AssistantConversationSummary[];
  suggestedActions: AssistantSuggestedAction[];
  briefing: ProactiveTripBriefing | null;
  loading: boolean;
  sending: boolean;
  error: string | null;
  /** Pre-set initial message to auto-send on next conversation start */
  pendingInitialMessage: string | null;
  /** Pre-set trip ID to use when navigating to assistant */
  pendingTripId: string | null;
  /** Whether we're in a "thinking" state */
  thinking: boolean;
  /** Timestamp when conversation was last cleared — used to filter old messages */
  clearedAt: number | null;
  /** When true, next sendMessage sends reset: true to backend to archive prior history and open a fresh server conversationId */
  pendingReset: boolean;
  /** Previous conversationId to archive when pendingReset triggers */
  resetSourceConversationId: string | null;

  startConversation: (uid: string, tripId: string | null, explicitConversationId?: string | null) => void;
  stopConversation: () => void;
  resetConversation: (uid: string) => Promise<void>;
  loadConversations: (uid: string) => Promise<void>;
  selectConversation: (uid: string, conversationId: string, tripId?: string | null) => void;
  fetchBriefing: (tripId: string | null) => Promise<void>;
  sendMessage: (input: {
    uid: string;
    tripId: string | null;
    text: string;
  }) => Promise<void>;
  /** Set a message that will be auto-sent when the assistant screen opens */
  setPendingMessage: (message: string, tripId?: string | null) => void;
  /** Clear pending message */
  clearPendingMessage: () => void;
};

/* =========================
   INTERNAL STATE
========================= */

let unsubMessages: Unsubscribe | null = null;
let activeConversationId: string | null = null;

/* =========================
   HELPERS
========================= */

/**
 * Build conversation ID compatible with the currently deployed backend.
 * The backend uses: `${uid}_${tripId}` or `${uid}_general`
 */
function buildConversationId(uid: string, tripId: string | null): string {
  return tripId ? `${uid}_${tripId}` : `${uid}_general`;
}

/**
 * Convert common API error messages to user-friendly text.
 */
function friendlyError(raw: string): string {
  if (!raw) return 'Something went wrong. Please try again.';

  const lower = raw.toLowerCase();

  if (lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource exhausted') || lower.includes('429')) {
    return 'The AI assistant is temporarily unavailable due to high demand. Please wait a moment and try again.';
  }

  if (lower.includes('deadline exceeded') || lower.includes('timeout') || lower.includes('timed out')) {
    return 'The AI is taking too long to respond. Please check your connection and try again.';
  }

  if (lower.includes('permission') || lower.includes('unauthorized') || lower.includes('forbidden') || lower.includes('401') || lower.includes('403')) {
    return 'You don\'t have permission to use the assistant. Please sign out and sign in again.';
  }

  if (lower.includes('not found') || lower.includes('404') || lower.includes('does not exist')) {
    return 'The conversation could not be found. Please start a new chat.';
  }

  if (lower.includes('internal') || lower.includes('server error') || lower.includes('500')) {
    return 'The AI assistant encountered a server error. Please try again later.';
  }

  if (lower.includes('network') || lower.includes('fetch') || lower.includes('offline') || lower.includes('connection') || lower.includes('dns')) {
    return 'Unable to reach the server. Please check your internet connection and try again.';
  }

  // For long technical messages, truncate to a friendly summary
  if (raw.length > 120) {
    return 'The assistant is having trouble right now. Please try again in a moment.';
  }

  return raw;
}

/* =========================
   STORE
========================= */

export const useAssistantStore = create<AssistantState>((set, get) => ({
  conversationId: null,
  tripId: null,
  messages: [],
  conversations: [],
  suggestedActions: [],
  briefing: null,
  loading: false,
  sending: false,
  error: null,
  pendingInitialMessage: null,
  pendingTripId: null,
  thinking: false,
  clearedAt: null,
  pendingReset: false,
  resetSourceConversationId: null,

  loadConversations: async (uid) => {
    try {
      const db = getFirebaseFirestore();
      const convCol = collection(db, 'users', uid, 'conversations');
      const q = query(convCol, orderBy('updatedAt', 'desc'), limit(15));
      const snap = await getDocs(q);
      const conversations: AssistantConversationSummary[] = snap.docs
        .map((d) => {
          const data: any = d.data();
          return {
            id: d.id,
            tripId: data.tripId ?? null,
            summary: data.summary ? String(data.summary) : undefined,
            lastMessage: data.lastMessage ? String(data.lastMessage) : undefined,
            status: data.status === 'archived' ? ('archived' as const) : ('active' as const),
            messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
            updatedAt: data.updatedAt,
          };
        })
        .filter((c) => (c.messageCount ?? 0) > 0 || Boolean(c.lastMessage));
      set({ conversations });
    } catch (e) {
      console.warn('[assistantStore] loadConversations error:', e);
    }
  },

  selectConversation: (uid, conversationId, tripId = null) => {
    set({ pendingReset: false, resetSourceConversationId: null, clearedAt: null });
    get().startConversation(uid, tripId ?? null, conversationId);
  },

  fetchBriefing: async (tripId) => {
    try {
      const briefing = await getProactiveTripBriefing(tripId);
      set({ briefing });
    } catch {
      // Non-critical — chat works fine without proactive briefing
    }
  },

  setPendingMessage: (message, tripId) => {
    console.log('[assistantStore] setPendingMessage called', {
      messagePreview: message?.substring(0, 80) + '...',
      tripId: tripId ?? null,
    });
    set({ pendingInitialMessage: message, pendingTripId: tripId ?? null });
  },

  clearPendingMessage: () => {
    console.log('[assistantStore] clearPendingMessage called');
    set({ pendingInitialMessage: null, pendingTripId: null });
  },

  /* =========================
     START CONVERSATION
  ========================= */

  startConversation: (uid, tripId, explicitConversationId) => {
    const db = getFirebaseFirestore();
    const effectiveTripId = get().pendingTripId ?? tripId;
    const conversationId = explicitConversationId || buildConversationId(uid, effectiveTripId);

    console.log('[assistantStore] startConversation', {
      uid,
      providedTripId: tripId,
      pendingTripId: get().pendingTripId,
      effectiveTripId,
      conversationId,
      activeConversationId,
    });

    // prevent duplicate listeners
    if (activeConversationId === conversationId) {
      console.log('[assistantStore] conversation already active, skipping');
      return;
    }

    // cleanup old listener
    if (unsubMessages) {
      unsubMessages();
      unsubMessages = null;
    }

    const switchingConversation = activeConversationId !== null && activeConversationId !== conversationId;
    activeConversationId = conversationId;

    // Clear stale messages/actions when switching to a different trip or conversation
    const currentMessages = switchingConversation ? [] : get().messages;
    set({
      conversationId,
      tripId: effectiveTripId,
      messages: currentMessages,
      suggestedActions: switchingConversation ? [] : get().suggestedActions,
      loading: currentMessages.length === 0,
      error: null,
      thinking: false,
    });

    // Single Source of Truth: read from users/{uid}/conversations/{conversationId}/messages
    const msgCol = collection(
      db,
      'users',
      uid,
      'conversations',
      conversationId,
      'messages',
    );

    const q = query(msgCol, orderBy('timestamp', 'asc'));

    unsubMessages = onSnapshot(
      q,
      (snap) => {
        const clearedAt = get().clearedAt;
        let msgs: AssistantMessage[] = snap.docs.map((d) => {
          const data: any = d.data();
          return {
            id: d.id,
            role: data.role === 'assistant' ? 'assistant' : 'user',
            text: String(data.content ?? data.text ?? ''),
            executedTools: Array.isArray(data.executedTools) ? data.executedTools : undefined,
            createdAt: data.timestamp ?? data.createdAt,
          };
        });

        // If user cleared the chat, filter out messages created before the clear time
        if (clearedAt) {
          msgs = msgs.filter((m) => {
            if (!m.createdAt) return false;
            const msgTime = m.createdAt?.toMillis?.() ?? (m.createdAt?.seconds ? m.createdAt.seconds * 1000 : new Date(m.createdAt).getTime());
            return msgTime > clearedAt;
          });
        }

        console.log('[assistantStore] messages snapshot received', {
          totalInDb: snap.docs.length,
          filtered: msgs.length,
          clearedAt,
          conversationId: get().conversationId,
        });

        set({
          messages: msgs,
          loading: false,
          thinking: false,
        });
      },
      (err) => {
        console.error('[assistantStore] snapshot error', err);
        set({
          loading: false,
          error: friendlyError(err?.message ?? ''),
          thinking: false,
        });
      }
    );
  },

  /* =========================
     STOP CONVERSATION
  ========================= */

  stopConversation: () => {
    console.log('[assistantStore] stopConversation called');
    if (unsubMessages) {
      unsubMessages();
      unsubMessages = null;
    }

    activeConversationId = null;

    set({
      conversationId: null,
      tripId: null,
      messages: [],
      suggestedActions: [],
      loading: false,
      sending: false,
      error: null,
      thinking: false,
    });
  },

  /* =========================
     RESET CONVERSATION
     Archives prior server conversation on next send and starts a fresh thread.
  ========================= */

  resetConversation: async (uid) => {
    console.log('[assistantStore] resetConversation called');

    // Stop current listener
    if (unsubMessages) {
      unsubMessages();
      unsubMessages = null;
    }

    const previousConvId = get().conversationId ?? activeConversationId;
    activeConversationId = null;

    // Set the cleared timestamp to NOW — all messages before this point
    // will be filtered out by the snapshot listener
    const now = Date.now();

    // Clear local state and mark pendingReset so backend archives old history
    set({
      conversationId: null,
      tripId: null,
      messages: [],
      suggestedActions: [],
      loading: false,
      sending: false,
      error: null,
      thinking: false,
      clearedAt: now,
      pendingReset: true,
      resetSourceConversationId: previousConvId,
    });

    console.log('[assistantStore] resetConversation: pendingReset armed, clearedAt =', new Date(now).toISOString());
  },

  /* =========================
     SEND MESSAGE
  ========================= */

  sendMessage: async ({ uid, tripId, text }) => {
    const trimmed = text.trim();
    if (!trimmed) {
      console.warn('[assistantStore] sendMessage called with empty text');
      return;
    }

    if (get().sending) {
      console.warn('[assistantStore] already sending, skipping');
      return;
    }

    const shouldReset = get().pendingReset;
    const resetSourceId = get().resetSourceConversationId;

    // If no conversation is active and we aren't resetting, start the default one
    if (!get().conversationId && !shouldReset) {
      get().startConversation(uid, tripId);
      // Small delay for listener to register
      await new Promise((r) => setTimeout(r, 200));
    }

    const optimisticId = `local_user_${Date.now()}`;
    set((state) => ({
      sending: true,
      error: null,
      thinking: true,
      messages: [
        ...state.messages,
        {
          id: optimisticId,
          role: 'user' as const,
          text: trimmed,
          createdAt: Date.now(),
        },
      ],
    }));

    try {
      const conversationId = shouldReset ? resetSourceId : get().conversationId;

      const chatRes = await assistantChat({
        message: trimmed,
        tripId,
        conversationId: conversationId ?? undefined,
        reset: shouldReset || undefined,
      });

      const resolvedConvId = chatRes.conversationId || conversationId || buildConversationId(uid, tripId);

      // If backend created a new conversationId (e.g. after reset), re-bind listener to it
      if (shouldReset || (resolvedConvId && resolvedConvId !== activeConversationId)) {
        set({ pendingReset: false, resetSourceConversationId: null, clearedAt: null });
        get().startConversation(uid, tripId, resolvedConvId);
      }

      if (Array.isArray(chatRes?.suggestedActions)) {
        set({ suggestedActions: chatRes.suggestedActions });
      }

      // If Gemini is temporarily degraded, surface the message locally without persisting error noise
      if (chatRes.degraded && chatRes.answer) {
        set((state) => ({
          messages: [
            ...state.messages,
            {
              id: `local_degraded_${Date.now()}`,
              role: 'assistant',
              text: chatRes.answer,
              createdAt: Date.now(),
            },
          ],
          sending: false,
          thinking: false,
        }));
        return;
      }

      console.log('[assistantStore] assistantChat succeeded');

      // Force-fetch messages after send from canonical single-source collection
      const convId = resolvedConvId;
      try {
        const db = getFirebaseFirestore();
        const msgCol = collection(
          db,
          'users',
          uid,
          'conversations',
          convId,
          'messages',
        );
        const q = query(msgCol, orderBy('timestamp', 'asc'));
        const snap = await getDocs(q);
        const clearedAt = get().clearedAt;
        let msgs: AssistantMessage[] = snap.docs.map((d) => {
          const data: any = d.data();
          return {
            id: d.id,
            role: data.role === 'assistant' ? 'assistant' : 'user',
            text: String(data.content ?? data.text ?? ''),
            executedTools: Array.isArray(data.executedTools) ? data.executedTools : undefined,
            createdAt: data.timestamp ?? data.createdAt,
          };
        });

        // Apply clearedAt filter
        if (clearedAt) {
          msgs = msgs.filter((m) => {
            if (!m.createdAt) return false;
            const msgTime = m.createdAt?.toMillis?.() ?? (m.createdAt?.seconds ? m.createdAt.seconds * 1000 : new Date(m.createdAt).getTime());
            return msgTime > clearedAt;
          });
        }

        if (msgs.length > 0) {
          console.log('[assistantStore] force-fetched messages after send', {
            count: msgs.length,
          });
          set({ messages: msgs });
        }
      } catch (fetchErr) {
        console.warn('[assistantStore] force-fetch failed (non-critical)', fetchErr);
      }
    } catch (e: any) {
      console.error('[assistantStore] assistantChat failed', e?.message ?? e);
      const rawMsg = e?.message ?? '';
      const userFriendly = friendlyError(rawMsg);
      set((state) => ({
        error: userFriendly,
        thinking: false,
        messages: [
          ...state.messages,
          {
            id: `error_${Date.now()}`,
            role: 'assistant' as const,
            text: userFriendly,
          },
        ],
      }));
    } finally {
      set({ sending: false, thinking: false });
    }
  },
}));