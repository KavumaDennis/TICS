/**
 * useAIDiscovery.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Hook for AI-powered travel discovery.
 * Provides debounced, cancellable AI discovery with loading states.
 * UI never calls Gemini directly - everything flows through AIDiscoveryService.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useTripStore } from '@/src/store/tripStore';
import { useSaveStore } from '@/src/store/saveStore';
import { AIDiscoveryService } from '@/src/modules/explore/services/ai';
import type { AIDiscoveryResponse, AIUserContext, AIDiscoveryError } from '@/src/modules/explore/services/ai';

/* ── Types ──────────────────────────────────────────────────────────────────── */

export interface AIDiscoveryState {
  response: AIDiscoveryResponse | null;
  loading: boolean;
  error: AIDiscoveryError | null;
  conversationId: string | null;
  isFollowUp: boolean;
}

export interface UseAIDiscoveryReturn extends AIDiscoveryState {
  discover: (prompt: string) => Promise<void>;
  clear: () => void;
  retry: () => Promise<void>;
  suggestedPrompts: Array<{ id: string; text: string; icon: string; category: string }>;
}

/* ── Initial State ──────────────────────────────────────────────────────────── */

const INITIAL_STATE: AIDiscoveryState = {
  response: null,
  loading: false,
  error: null,
  conversationId: null,
  isFollowUp: false,
};

/* ── Debounce Timer ─────────────────────────────────────────────────────────── */

const DEBOUNCE_MS = 500;

/* ── Hook ────────────────────────────────────────────────────────────────────── */

export function useAIDiscovery(userLocation?: { lat: number; lng: number }): UseAIDiscoveryReturn {
  const [state, setState] = useState<AIDiscoveryState>(INITIAL_STATE);
  const lastPromptRef = useRef<string>('');
  const debounceTimerRef = useRef<any>(null);
  const user = useAuthStore((s: any) => s.user);

  /**
   * Build rich user context from Zustand stores (auth, user profile, trips, saved items)
   * so interactive AI Discovery is genuinely personalized.
   */
  const buildUserContext = useCallback((): AIUserContext | undefined => {
    if (!user) return undefined;

    const userDoc: any = useUserDocStore.getState().doc;
    const trips = useTripStore.getState().trips;
    const savedItems = useSaveStore.getState().items;

    const previousTrips = trips
      .filter((t) => t.status === 'completed' && t.to)
      .map((t) => String(t.to))
      .slice(0, 10);

    const savedDestinations = savedItems
      .map((s) => String((s.data as any)?.title ?? (s.data as any)?.name ?? ''))
      .filter(Boolean)
      .slice(0, 10);

    return {
      uid: user.uid,
      name: userDoc?.name || user.name || undefined,
      country: userDoc?.country || undefined,
      preferredTravelStyles: Array.isArray(userDoc?.preferredTravelStyles)
        ? userDoc.preferredTravelStyles
        : Array.isArray(userDoc?.travelPreferences)
          ? userDoc.travelPreferences
          : undefined,
      favoriteCategories: Array.isArray(userDoc?.interests) ? userDoc.interests : undefined,
      budgetPreferences: userDoc?.budget
        ? {
            min: typeof userDoc.budget.min === 'number' ? userDoc.budget.min : undefined,
            max: typeof userDoc.budget.max === 'number' ? userDoc.budget.max : undefined,
            currency: userDoc.budget.currency || 'USD',
          }
        : undefined,
      previousTrips: previousTrips.length > 0 ? previousTrips : undefined,
      savedDestinations: savedDestinations.length > 0 ? savedDestinations : undefined,
      currentLocation: userLocation,
    };
  }, [user, userLocation]);

  /**
   * Execute the actual discovery request.
   */
  const executeDiscovery = useCallback(async (prompt: string, isFollowUp: boolean, currentConversationId?: string | null) => {
    setState((prev) => ({ ...prev, loading: true, error: null, isFollowUp }));

    try {
      const userContext = buildUserContext();
      const response = await AIDiscoveryService.discover(prompt, userContext, {
        userId: user?.uid,
        location: userLocation,
        conversationId: isFollowUp ? (currentConversationId ?? undefined) : undefined,
        isFollowUp,
      });

      setState({
        response,
        loading: false,
        error: null,
        conversationId: response.conversationId,
        isFollowUp: false,
      });
    } catch (err) {
      const error = err as AIDiscoveryError;
      setState((prev) => ({
        ...prev,
        loading: false,
        error,
        isFollowUp: false,
      }));
    }
  }, [buildUserContext, user?.uid]);

  /**
   * Submit a prompt to the AI Discovery service.
   * Automatically debounces rapid submissions.
   */
  const discover = useCallback(async (prompt: string) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;

    // Clear any existing debounce
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Check if this is a follow-up (conversation exists)
    const activeConvId = state.conversationId;
    const isFollowUp = activeConvId !== null;

    // Debounce rapid submissions
    if (trimmed === lastPromptRef.current && !isFollowUp) {
      return;
    }

    lastPromptRef.current = trimmed;

    // Use debounce for new conversations, immediate for follow-ups
    if (!isFollowUp) {
      return new Promise<void>((resolve) => {
        debounceTimerRef.current = setTimeout(async () => {
          await executeDiscovery(trimmed, false, null);
          resolve();
        }, DEBOUNCE_MS);
      });
    }

    await executeDiscovery(trimmed, true, activeConvId);
  }, [state.conversationId, executeDiscovery]);

  /**
   * Retry the last prompt.
   */
  const retry = useCallback(async () => {
    if (!lastPromptRef.current) return;
    await executeDiscovery(lastPromptRef.current, false, null);
  }, [executeDiscovery]);

  /**
   * Clear the current state and conversation.
   */
  const clear = useCallback(() => {
    if (state.conversationId) {
      AIDiscoveryService.clearConversation(state.conversationId);
    }
    setState(INITIAL_STATE);
    lastPromptRef.current = '';
  }, [state.conversationId]);

  /**
   * Cleanup on unmount.
   */
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const suggestedPrompts = useMemo(() => AIDiscoveryService.getSuggestedPrompts(), []);

  return useMemo(() => ({
    ...state,
    discover,
    clear,
    retry,
    suggestedPrompts,
  }), [state, discover, clear, retry, suggestedPrompts]);
}