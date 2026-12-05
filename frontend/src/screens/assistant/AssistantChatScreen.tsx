/**
 * AssistantChatScreen — AI travel assistant with live trip context.
 * - Auto-scrolls to latest message
 * - Shows typing indicator while Gemini responds
 * - Suggested prompts before first message
 * - Live flight context card
 * - Multiline input with send on return
 * - Auto-sends pendingInitialMessage from store when navigated from AI buttons
 * - Reset chat creates new conversation without deleting history
 */
import { airlineName } from '@/src/utils/airlineDisplay';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardSafeView } from '@/src/components/ui/KeyboardSafeView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import { useAuthStore } from '@/src/store/useAuthStore';
import { useAssistantStore } from '@/src/store/assistantStore';
import { useTripStore } from '@/src/store/tripStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { greetingFromEmailOrName, ticsDisplayName } from '@/src/utils/displayName';
import { SafeText } from '@/src/components/responsive/SafeText';
import BottomSheet from '@/src/components/ui/BottomSheet';
import type { AssistantExecutedTool } from '@/src/firebase/callables';

type ChatMsg = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  executedTools?: AssistantExecutedTool[];
};

const SUGGESTED = [
  'What is my flight status?',
  "What's the weather at my destination?",
  'Am I at risk of missing my flight?',
  'What should I pack?',
  'Find me alternative flights',
];

export default function AssistantChatScreen() {
  const insets = useSafeAreaInsets();
  const [input, setInput] = useState('');
  const scrollRef = useRef<ScrollView>(null);
  const autoSendAttemptedRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const uid = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const firstName = greetingFromEmailOrName(ticsDisplayName(user));

  const trips = useTripStore((s) => s.trips);
  const activeTripId = useTripStore((s) => s.activeTripId);
  const trip = useMemo(() => {
    return activeTripId ? trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null : trips[0] ?? null;
  }, [activeTripId, trips]);
  const flightData = useFlightMonitoringStore((s) => trip ? s.byTripId[trip.id] ?? null : null);

  const messages = useAssistantStore((s) => s.messages) as unknown as ChatMsg[];
  const conversations = useAssistantStore((s) => s.conversations);
  const activeConvId = useAssistantStore((s) => s.conversationId);
  const briefing = useAssistantStore((s) => s.briefing);
  const suggestedActions = useAssistantStore((s) => s.suggestedActions);
  const router = useRouter();
  const sending = useAssistantStore((s) => s.sending);
  const loading = useAssistantStore((s) => s.loading);
  const thinking = useAssistantStore((s) => s.thinking);
  const startConversation = useAssistantStore((s) => s.startConversation);
  const stopConversation = useAssistantStore((s) => s.stopConversation);
  const resetConversation = useAssistantStore((s) => s.resetConversation);
  const loadConversations = useAssistantStore((s) => s.loadConversations);
  const selectConversation = useAssistantStore((s) => s.selectConversation);
  const fetchBriefing = useAssistantStore((s) => s.fetchBriefing);
  const sendMessage = useAssistantStore((s) => s.sendMessage);
  const clearPendingMessage = useAssistantStore((s) => s.clearPendingMessage);

  // Reset Chat: creates a new conversation ID and clears UI
  // Does NOT delete user data, trips, preferences, or historical info
  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    autoSendAttemptedRef.current = false;
    clearPendingMessage();

    if (uid) {
      await resetConversation(uid);
    }

    setRefreshing(false);
  }, [uid, resetConversation, clearPendingMessage, refreshing]);

  // Step 1: Start conversation on mount
  useEffect(() => {
    if (!uid) {
      console.log('[AssistantChatScreen] No uid, stopping conversation');
      stopConversation();
      return;
    }
    console.log('[AssistantChatScreen] Starting conversation', { uid, tripId: trip?.id ?? null });
    startConversation(uid, trip?.id ?? null);
    fetchBriefing(trip?.id ?? null);
    return () => {
      console.log('[AssistantChatScreen] Cleanup - stopping conversation');
      stopConversation();
    };
  }, [startConversation, stopConversation, fetchBriefing, uid, trip?.id]);

  // Step 2: Auto-send pending initial message
  useEffect(() => {
    if (!uid) return;

    const pendingMsg = useAssistantStore.getState().pendingInitialMessage;
    const pendingTripId = useAssistantStore.getState().pendingTripId;

    console.log('[AssistantChatScreen] Auto-send check', {
      pendingMsg: pendingMsg ? pendingMsg.substring(0, 50) + '...' : null,
      pendingTripId,
      autoSendAttempted: autoSendAttemptedRef.current,
      loading,
      sending,
      messagesCount: messages.length,
    });

    if (!pendingMsg || autoSendAttemptedRef.current) return;
    if (loading) return;

    autoSendAttemptedRef.current = true;
    const msgToSend = pendingMsg;

    useAssistantStore.getState().clearPendingMessage();

    const timer = setTimeout(async () => {
      console.log('[AssistantChatScreen] Executing auto-send now');
      try {
        await sendMessage({
          uid,
          tripId: pendingTripId ?? trip?.id ?? null,
          text: msgToSend,
        });
        console.log('[AssistantChatScreen] Auto-send completed successfully');
      } catch (e) {
        console.error('[AssistantChatScreen] Auto-send failed', e);
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [loading, sending, uid, trip?.id, sendMessage, messages.length]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    }
  }, [messages.length, sending]);

  const flightCard = useMemo(() => {
    if (!trip) return null;
    return {
      title: `${trip.flightNumber ?? 'Flight'} · ${airlineName(trip.airline) || 'Airline'}`,
      route: `${trip.from} → ${trip.to}`,
      gate: flightData?.gate ?? '—',
      terminal: flightData?.terminal ?? '—',
      status: trip.monitoringStatus === 'at_risk' ? 'At risk' : trip.monitoringStatus === 'unknown' ? 'Unknown' : 'On Track',
      departure: new Date(trip.departureTime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    };
  }, [trip, flightData]);

  async function send() {
    const text = input.trim();
    if (!text || !uid || sending) return;
    setInput('');
    console.log('[AssistantChatScreen] Manual send', { preview: text.substring(0, 50) + '...' });
    await sendMessage({ uid, tripId: trip?.id ?? null, text });
  }

  const hasMessages = messages.length > 0;

  return (
    <KeyboardSafeView
      style={{ flex: 1, backgroundColor: 'transparent' }}
      className='p-1'
      onKeyboardShow={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80)}
    >
      {/* ── Header ── */}
      <View className='bg-tics-amber/25 border border-tics-amber/10  p-2 rounded-full' style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            height: 46, width: 46,
            alignItems: 'center', justifyContent: 'center',
          }}
          className='bg-tics-amber/35 border border-tics-amber/20 rounded-full '
        >
          <MaterialCommunityIcons name="google-assistant" size={22} color="#fff" />
        </View>
        <View style={{ flex: 1 }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 17 }}>AI Assistant</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>
            {trip?.title ?? 'General travel assistant'}
          </SafeText>
        </View>
        {sending && <ActivityIndicator size={16} color="#60A5FA" />}
        {/* Conversation History button */}
        <Pressable
          onPress={() => {
            if (uid) loadConversations(uid);
            setHistoryOpen(true);
          }}
          style={{
            width: 46, height: 46,
            alignItems: 'center', justifyContent: 'center',
          }}
          className='bg-tics-amber/35 border border-tics-amber/20 rounded-full'
          accessibilityLabel="Conversation history"
        >
          <Ionicons name="time-outline" size={20} color="#fff" />
        </Pressable>
        {/* New Chat / Reset button */}
        <Pressable
          onPress={handleRefresh}
          disabled={refreshing || sending}
          style={{
            width: 46, height: 46,
            alignItems: 'center', justifyContent: 'center',
            opacity: (refreshing || sending) ? 0.5 : 1,
          }}
          className='bg-tics-amber/35 border border-tics-amber/20 rounded-full'
        >
          {refreshing ? (
            <ActivityIndicator size={16} color="#fff" />
          ) : (
            <Ionicons name="refresh" size={20} color="#fff" />
          )}
        </Pressable>
      </View>

      {/* ── Messages ── */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 14, paddingTop: 16, paddingBottom: 24 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Welcome bubble */}
        <View style={{ alignItems: 'flex-start' }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, maxWidth: '90%' }}>
            <View className='rounded-full' style={{ width: 35, height: 35, backgroundColor: 'rgba(59,130,246,0.3)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.1)', alignItems: 'center', justifyContent: 'center' }}>
              <MaterialCommunityIcons name="google-assistant" size={17} color="#60A5FA" />
            </View>
            <View style={{ flex: 1, borderRadius: 18, backgroundColor: 'rgba(59,130,246,0.30)', borderTopLeftRadius: 4, borderWidth: 1, borderColor: 'rgba(59,130,246,0.1)', padding: 14 }}>
              <Text style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 14, lineHeight: 21 }}>
                Hi {firstName}! I have live access to your trip data — gates, delays, weather, and more. What do you need?
              </Text>
            </View>
          </View>
        </View>

        {/* Proactive Trip-Stage Briefing Card (shown before first message) */}
        {briefing && !hasMessages && !autoSendAttemptedRef.current && (
          <View className='rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-4 gap-2.5'>
            <View className='flex-row items-center justify-between'>
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className='text-[10px] border border-tics-amber/20 bg-tics-amber/35 px-3 py-1 rounded-full text-tics-text'
              >
                {briefing.badge}
              </SafeText>
              <Ionicons
                name={briefing.stage === 'disrupted' ? 'alert-circle-outline' : 'pulse-outline'}
                size={16}
                color={briefing.stage === 'disrupted' ? '#F59E0B' : '#93C5FD'}
              />
            </View>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 15 }}>
              {briefing.headline}
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#cbd5e1', fontSize: 12, lineHeight: 18 }}>
              {briefing.summary}
            </SafeText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              <Pressable
                onPress={() => {
                  if (!uid || sending) return;
                  sendMessage({ uid, tripId: briefing.tripId ?? trip?.id ?? null, text: briefing.prompt });
                }}
                className='flex-row items-center gap-1.5 rounded-full border border-tics-amber/20 bg-tics-amber/35 px-3.5 py-2 active:opacity-80'
              >
                <MaterialCommunityIcons name="google-assistant" size={14} color="#F8FAFC" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className='text-[11px] text-tics-text'>
                  Ask AI Briefing
                </SafeText>
              </Pressable>
              {briefing.actions.slice(0, 2).map((act) => (
                <Pressable
                  key={act.id}
                  onPress={() => router.push(act.route as any)}
                  className='flex-row items-center gap-1.5 rounded-full border border-tics-amber/50 bg-white/[0.06] px-3.5 py-2 active:opacity-80'
                >
                  <MaterialCommunityIcons name={(act.icon as any) || 'arrow-right'} size={13} color="#93C5FD" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className='text-[11px] text-tics-text'>
                    {act.label}
                  </SafeText>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Live context card (shown before first message) */}
        {flightCard && !hasMessages && !autoSendAttemptedRef.current && (
          <View className='rounded-4xl' style={{ borderWidth: 1, borderColor: 'rgba(245,158,11,0.06)', backgroundColor: 'rgba(245,158,11,0.1)', padding: 16 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#FBBF24', fontSize: 10, letterSpacing: 0.8, marginBottom: 10 }}>
              LIVE TRIP CONTEXT
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 14 }}>{flightCard.title}</SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, marginTop: 2 }}>{flightCard.route}</SafeText>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {[
                { label: 'Gate', value: flightCard.gate, color: '#60A5FA' },
                { label: 'Terminal', value: flightCard.terminal, color: '#A78BFA' },
                { label: 'Status', value: flightCard.status, color: flightCard.status === 'On Track' ? '#22C55E' : '#F59E0B' },
              ].map((item) => (
                <View key={item.label} className='rounded-full' style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.05)', padding: 10, alignItems: 'center' }}>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 10 }}>{item.label}</SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: item.color, fontSize: 13, marginTop: 3 }}>{item.value}</SafeText>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Empty chat state */}
        {!hasMessages && !loading && !sending && !autoSendAttemptedRef.current && (
          <View style={{ gap: 8 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#475569', fontSize: 10, letterSpacing: 0.8 }}>TRY ASKING</SafeText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {SUGGESTED.map((s) => (
                <Pressable
                  key={s}
                  onPress={() => setInput(s)}
                  style={{ borderRadius: 20, borderWidth: 1, borderColor: 'rgba(59,130,246,0.25)', backgroundColor: 'rgba(59,130,246,0.07)', paddingHorizontal: 12, paddingVertical: 7 }}
                >
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 12 }}>{s}</SafeText>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Loading state */}
        {loading && !hasMessages && (
          <View style={{ alignItems: 'center', paddingTop: 20 }}>
            <ActivityIndicator size="large" color="#60A5FA" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, marginTop: 8 }}>
              Thinking...
            </SafeText>
          </View>
        )}

        {/* Conversation messages */}
        {messages.map((m, idx) => {
          const isUser = m.role === 'user';
          const isError = m.text.startsWith('⚠️');
          const isLastAssistant = !isUser && idx === messages.length - 1;
          return (
            <View key={m.id} style={{ alignItems: isUser ? 'flex-end' : 'flex-start' }}>
              {!isUser && Array.isArray(m.executedTools) && m.executedTools.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6, marginLeft: 43 }}>
                  {m.executedTools.map((tool, tIdx) => (
                    <View
                      key={`${tool.name}_${tIdx}`}
                      className="flex-row items-center gap-1 rounded-full border border-tics-blue/25 bg-tics-blue/15 px-2.5 py-1"
                    >
                      <MaterialCommunityIcons name="check-decagram-outline" size={12} color="#93C5FD" />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-blue-200">
                        {tool.label}
                      </SafeText>
                    </View>
                  ))}
                </View>
              )}
              <View style={{ flexDirection: isUser ? 'row-reverse' : 'row', alignItems: 'flex-end', gap: 8, maxWidth: '88%' }}>
                <View className='' style={{ width: 35, height: 35, backgroundColor: isUser ? 'rgba(150,199,179, 0.3)' : 'rgba(59,130,246,0.3)', borderWidth: 1, borderColor: isUser ? 'rgba(150,199,179, 0.1)' : 'rgba(59,130,246,0.1)', alignItems: 'center', justifyContent: 'center' }}>
                  {isUser
                    ? <Feather name="user" size={14} color="#C4B5FD" />
                    : <MaterialCommunityIcons name="google-assistant" size={16} color="#60A5FA" />}
                </View>
                <View style={{
                  flex: 1,
                  borderRadius: 18,
                  borderTopRightRadius: isUser ? 4 : 18,
                  borderTopLeftRadius: isUser ? 18 : 4,
                  backgroundColor: isError ? 'rgba(239,68,68,0.1)' : isUser ? 'rgba(150,199,179, 0.3)' : 'rgba(59,130,246,0.3)',
                  borderWidth: 1,
                  borderColor: isError ? 'rgba(239,68,68,0.25)' : isUser ? 'rgba(150,199,179, 0.1)' : 'rgba(59,130,246,0.1)',
                  padding: 13,
                }}>
                  <Text style={{ fontFamily: 'ShareTech_400Regular', color: isError ? '#FCA5A5' : '#f8fafc', fontSize: 14, lineHeight: 21 }}>
                    {m.text}
                  </Text>
                </View>
              </View>
              {isLastAssistant && suggestedActions.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8, marginLeft: 43 }}>
                  {suggestedActions.map((act) => (
                    <Pressable
                      key={act.id}
                      onPress={() => router.push(act.route as any)}
                      className="flex-row items-center gap-1.5 rounded-full border border-tics-amber/35 bg-tics-amber/35 px-3.5 py-2 active:opacity-80"
                    >
                      <MaterialCommunityIcons name={(act.icon as any) || 'arrow-right'} size={14} color="#F8FAFC" />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-text">
                        {act.label}
                      </SafeText>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          );
        })}

        {/* Typing indicator */}
        {(sending || thinking) && (
          <View style={{ alignItems: 'flex-start' }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center' }}>
                <MaterialCommunityIcons name="google-assistant" size={16} color="#60A5FA" />
              </View>
              <View style={{ borderRadius: 18, borderTopLeftRadius: 4, backgroundColor: 'rgba(59,130,246,0.09)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.18)', paddingHorizontal: 18, paddingVertical: 14 }}>
                <ActivityIndicator size="small" color="#60A5FA" />
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      {/* ── Input bar ── */}
      <View
        style={{ gap: 8 }}
        className='flex-row p-2 bg-tics-amber/25 rounded-full border border-tics-amber/10 mb-1 '
      >
        <View
          className='border border-tics-amber/35 bg-white/[0.06] rounded-full '
          style={{ flex: 1, paddingHorizontal: 14, minHeight: 46, justifyContent: 'center' }}
        >
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={sending ? 'Thinking...' : 'Ask anything about your trip...'}
            placeholderTextColor="rgba(248,250,252,0.35)"
            style={{
              fontFamily: 'ShareTech_400Regular',
              color: '#f8fafc',
              fontSize: 14,
              maxHeight: 90,
              paddingVertical: Platform.OS === 'ios' ? 10 : 8,
            }}
            multiline
            editable={!sending}
            returnKeyType="send"
            blurOnSubmit
            onSubmitEditing={send}
            onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100)}
            className='rounded-full'
          />
        </View>
        <Pressable
          onPress={send}
          disabled={sending || !input.trim()}
          style={{
            width: 46, height: 46,
            alignItems: 'center', justifyContent: 'center',
          }}
          className='bg-tics-amber/35 border border-tics-amber/20 rounded-full '
        >
          <Ionicons name="send" size={18} color="#fff" />
        </Pressable>
      </View>

      {/* ── Conversation History Sheet (TICS BottomSheet pattern) ── */}
      <BottomSheet
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Recent Conversations"
        description="Switch between your saved TICS AI threads"
        maxHeightRatio={0.72}
        thumbDismissLabel="Done"
      >
        {conversations.length === 0 ? (
          <View className="items-center py-8 gap-2">
            <Ionicons name="chatbubbles-outline" size={28} color="#64748b" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-xs text-tics-muted">
              No saved conversation threads yet.
            </SafeText>
          </View>
        ) : (
          <View className="gap-2.5">
            {conversations.map((conv) => {
              const isCurrent = conv.id === activeConvId;
              return (
                <Pressable
                  key={conv.id}
                  onPress={() => {
                    if (uid) selectConversation(uid, conv.id, conv.tripId ?? null);
                    setHistoryOpen(false);
                  }}
                  className={`rounded-3xl border p-3.5 active:opacity-80 ${
                    isCurrent
                      ? 'border-tics-amber/40 bg-tics-amber/30'
                      : 'border-tics-amber/15 bg-tics-amber/15'
                  }`}
                >
                  <View className="flex-row items-center justify-between mb-1">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-blue-200">
                      {conv.status === 'archived' ? 'ARCHIVED THREAD' : isCurrent ? 'ACTIVE THREAD' : 'CONVERSATION'}
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-tics-muted">
                      {conv.messageCount ?? 0} msgs
                    </SafeText>
                  </View>
                  <SafeText
                    numberOfLines={2}
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-xs text-tics-text leading-5"
                  >
                    {conv.summary || conv.lastMessage || 'Travel assistant conversation'}
                  </SafeText>
                </Pressable>
              );
            })}
          </View>
        )}
      </BottomSheet>
    </KeyboardSafeView>
  );
}