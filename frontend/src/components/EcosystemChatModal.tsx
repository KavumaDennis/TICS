/**
 * EcosystemChatModal.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Real-time contextual chat thread for Traveler <-> Operator/Driver.
 * Presented as a TICS BottomSheet (slides up from the bottom with drag handle,
 * blurred backdrop, swipe-to-dismiss, and keyboard-safe layout) and styled to
 * match AssistantChatScreen (AI chat UI).
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeText } from '@/src/components/responsive/SafeText';
import BottomSheet from '@/src/components/ui/BottomSheet';
import {
  buildConversationId,
  listenToConversationMessages,
  sendConversationMessage,
  type EcosystemMessage,
} from '@/src/services/EcosystemService';

const TRAVELER_QUICK_REPLIES = [
  'I have landed and am heading to Arrivals.',
  'My flight is slightly delayed — please hold pickup.',
  'Can you confirm my driver name & plate?',
];

const DRIVER_QUICK_REPLIES = [
  'I have arrived at the pickup location.',
  'I am 5 minutes away from your pickup point.',
  'I am waiting outside Arrivals with your name board.',
];

interface EcosystemChatModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  entityType: 'travelRequest' | 'assignment' | 'recovery';
  entityId: string;
  tripId?: string | null;
  travelerId: string;
  operatorId?: string | null;
  driverUid?: string | null;
  currentUserId: string;
  senderRole?: 'traveler' | 'driver';
}

export default function EcosystemChatModal({
  visible,
  onClose,
  title,
  subtitle,
  entityType,
  entityId,
  tripId,
  travelerId,
  operatorId,
  driverUid,
  currentUserId,
  senderRole = 'traveler',
}: EcosystemChatModalProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [messages, setMessages] = useState<EcosystemMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const conversationId = buildConversationId(entityType, entityId);

  const scrollToBottom = useCallback((animated = true) => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated }), 80);
  }, []);

  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
      scrollToBottom(true);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible, scrollToBottom]);

  useEffect(() => {
    if (!visible || !entityId) return;
    setSendError(null);
    const unsub = listenToConversationMessages(conversationId, (list) => {
      setMessages(list);
      scrollToBottom(true);
    });
    return () => unsub();
  }, [visible, conversationId, entityId, scrollToBottom]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draft).trim();
    if (!text || sending) return;
    if (!currentUserId) {
      setSendError('Please sign in to send messages.');
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      await sendConversationMessage({
        conversationId,
        entityType,
        entityId,
        tripId,
        travelerId: travelerId || currentUserId,
        operatorId,
        driverUid: driverUid ?? (senderRole === 'driver' ? currentUserId : null),
        senderId: currentUserId,
        senderRole,
        text,
      });
      if (!overrideText) setDraft('');
      scrollToBottom(true);
    } catch (err: any) {
      setSendError(err?.message || 'Could not send message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const partnerIcon: keyof typeof MaterialCommunityIcons.glyphMap =
    entityType === 'assignment' ? 'car-outline' : 'headset';

  const hasMessages = messages.length > 0;
  const keyboardOpen = keyboardHeight > 0;
  const sheetHeight = keyboardOpen
    ? Math.max(300, Math.min(windowHeight * 0.88, windowHeight - keyboardHeight - insets.top - 16))
    : windowHeight * 0.88;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      scrollable={false}
      showHeader={false}
      showHandle
      paddedContent={false}
      maxHeightRatio={0.92}
      sheetStyle={{ height: sheetHeight }}
      contentContainerStyle={{ flex: 1, paddingBottom: 0 }}
    >
      <View style={{ flex: 1 }} className="px-2 pb-1">
        {/* ── Header (matches AssistantChatScreen pill header) ── */}
        <View
          className="bg-tics-amber/25 border border-tics-amber/10 p-2 rounded-full"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close chat"
            style={{
              height: 46,
              width: 46,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            className="bg-tics-amber/35 border border-tics-amber/20 rounded-full active:opacity-80"
          >
            <Ionicons name="chevron-down" size={20} color="#fff" />
          </Pressable>

          <View style={{ flex: 1 }}>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 17 }}
              numberOfLines={1}
            >
              {title}
            </SafeText>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}
              numberOfLines={1}
            >
              {subtitle || 'Direct TICS coordination thread'}
            </SafeText>
          </View>

          {sending ? <ActivityIndicator size={16} color="#60A5FA" /> : null}

          <View
            style={{
              width: 46,
              height: 46,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            className="bg-tics-amber/35 border border-tics-amber/20 rounded-full"
          >
            <MaterialCommunityIcons name={partnerIcon} size={20} color="#fff" />
          </View>
        </View>

        {/* ── Error Banner ── */}
        {sendError ? (
          <View
            style={{
              marginHorizontal: 8,
              marginTop: 8,
              borderRadius: 18,
              backgroundColor: 'rgba(239,68,68,0.12)',
              borderWidth: 1,
              borderColor: 'rgba(239,68,68,0.3)',
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#FCA5A5', fontSize: 12, textAlign: 'center' }}
              numberOfLines={2}
            >
              {sendError}
            </SafeText>
          </View>
        ) : null}

        {/* ── Messages (matches AssistantChatScreen bubbles & avatars) ── */}
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 14, paddingTop: 16, paddingBottom: 20, paddingHorizontal: 4 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {/* Welcome bubble */}
          <View style={{ alignItems: 'flex-start' }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, maxWidth: '90%' }}>
              <View
                className="rounded-full"
                style={{
                  width: 35,
                  height: 35,
                  backgroundColor: 'rgba(59,130,246,0.3)',
                  borderWidth: 1,
                  borderColor: 'rgba(59,130,246,0.1)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <MaterialCommunityIcons name={partnerIcon} size={17} color="#60A5FA" />
              </View>
              <View
                style={{
                  flexShrink: 1,
                  borderRadius: 18,
                  borderTopLeftRadius: 4,
                  backgroundColor: 'rgba(59,130,246,0.30)',
                  borderWidth: 1,
                  borderColor: 'rgba(59,130,246,0.1)',
                  padding: 14,
                }}
              >
                <Text
                  style={{
                    fontFamily: 'ShareTech_400Regular',
                    color: '#f8fafc',
                    fontSize: 14,
                    lineHeight: 21,
                  }}
                >
                  Direct TICS coordination thread — flight updates, pickup shifts, and operator messages appear here in real time.
                </Text>
              </View>
            </View>
          </View>

          {/* Suggested quick replies when empty (matches AI chat "TRY ASKING") */}
          {!hasMessages && (
            <View style={{ gap: 8 }}>
              <SafeText
                style={{
                  fontFamily: 'ShareTech_400Regular',
                  color: '#475569',
                  fontSize: 10,
                  letterSpacing: 0.8,
                }}
              >
                QUICK REPLIES
              </SafeText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(senderRole === 'driver' ? DRIVER_QUICK_REPLIES : TRAVELER_QUICK_REPLIES).map((qr) => (
                  <Pressable
                    key={qr}
                    onPress={() => handleSend(qr)}
                    style={{
                      borderRadius: 20,
                      borderWidth: 1,
                      borderColor: 'rgba(59,130,246,0.25)',
                      backgroundColor: 'rgba(59,130,246,0.07)',
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                    }}
                  >
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 12 }}>
                      {qr}
                    </SafeText>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Conversation messages */}
          {messages.map((msg) => {
            const isSystem = msg.senderRole === 'system' || msg.type === 'system_event';
            const isMine = msg.senderId === currentUserId;

            if (isSystem) {
              return (
                <View
                  key={msg.id}
                  style={{
                    alignSelf: 'center',
                    maxWidth: '90%',
                    borderRadius: 20,
                    borderWidth: 1,
                    borderColor: 'rgba(59,130,246,0.25)',
                    backgroundColor: 'rgba(59,130,246,0.1)',
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                  }}
                >
                  <SafeText
                    style={{
                      fontFamily: 'ShareTech_400Regular',
                      color: '#cbd5e1',
                      fontSize: 11,
                      textAlign: 'center',
                    }}
                  >
                    {msg.text}
                  </SafeText>
                </View>
              );
            }

            const roleLabel = isMine
              ? 'You'
              : msg.senderRole
                ? msg.senderRole.charAt(0).toUpperCase() + msg.senderRole.slice(1)
                : 'Operator';

            const senderIcon: keyof typeof MaterialCommunityIcons.glyphMap =
              msg.senderRole === 'driver' ? 'car-outline' : 'headset';

            return (
              <View key={msg.id} style={{ alignItems: isMine ? 'flex-end' : 'flex-start' }}>
                <View
                  style={{
                    flexDirection: isMine ? 'row-reverse' : 'row',
                    alignItems: 'flex-end',
                    gap: 8,
                    maxWidth: '88%',
                  }}
                >
                  <View
                    className="rounded-full"
                    style={{
                      width: 35,
                      height: 35,
                      backgroundColor: isMine ? 'rgba(150,199,179, 0.3)' : 'rgba(59,130,246,0.3)',
                      borderWidth: 1,
                      borderColor: isMine ? 'rgba(150,199,179, 0.1)' : 'rgba(59,130,246,0.1)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {isMine ? (
                      <Feather name="user" size={14} color="#C4B5FD" />
                    ) : (
                      <MaterialCommunityIcons name={senderIcon} size={16} color="#60A5FA" />
                    )}
                  </View>

                  <View
                    style={{
                      flexShrink: 1,
                      borderRadius: 18,
                      borderTopRightRadius: isMine ? 4 : 18,
                      borderTopLeftRadius: isMine ? 18 : 4,
                      backgroundColor: isMine ? 'rgba(150,199,179, 0.3)' : 'rgba(59,130,246,0.3)',
                      borderWidth: 1,
                      borderColor: isMine ? 'rgba(150,199,179, 0.1)' : 'rgba(59,130,246,0.1)',
                      padding: 13,
                    }}
                  >
                    <SafeText
                      style={{
                        fontFamily: 'ShareTech_400Regular',
                        color: isMine ? '#A7F3D0' : '#93C5FD',
                        fontSize: 10,
                        letterSpacing: 0.5,
                        marginBottom: 4,
                      }}
                    >
                      {roleLabel.toUpperCase()}
                    </SafeText>
                    <Text
                      style={{
                        fontFamily: 'ShareTech_400Regular',
                        color: '#f8fafc',
                        fontSize: 14,
                        lineHeight: 21,
                      }}
                    >
                      {msg.text}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}
        </ScrollView>

        {/* Compact quick-reply strip when conversation has started and keyboard is closed */}
        {hasMessages && !keyboardOpen && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 8, gap: 8, paddingVertical: 6 }}
            style={{ maxHeight: 44 }}
          >
            {(senderRole === 'driver' ? DRIVER_QUICK_REPLIES : TRAVELER_QUICK_REPLIES).map((qr) => (
              <Pressable
                key={qr}
                onPress={() => handleSend(qr)}
                style={{
                  justifyContent: 'center',
                  borderRadius: 20,
                  borderWidth: 1,
                  borderColor: 'rgba(59,130,246,0.25)',
                  backgroundColor: 'rgba(59,130,246,0.07)',
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                }}
              >
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 11 }}>
                  {qr}
                </SafeText>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {/* ── Input bar (matches AssistantChatScreen pill input bar) ── */}
        <View
          style={{
            gap: 8,
            marginBottom: keyboardOpen ? 4 : Math.max(insets.bottom, 6),
          }}
          className="flex-row items-center p-2 bg-tics-amber/25 rounded-full border border-tics-amber/10"
        >
          <View
            className="border border-tics-amber/35 bg-white/[0.06] rounded-full"
            style={{ flex: 1, paddingHorizontal: 14, minHeight: 46, justifyContent: 'center' }}
          >
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={sending ? 'Sending...' : 'Message your operator or driver...'}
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
              onSubmitEditing={() => handleSend()}
              onFocus={() => scrollToBottom(true)}
            />
          </View>
          <Pressable
            disabled={!draft.trim() || sending}
            onPress={() => handleSend()}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            style={{
              width: 46,
              height: 46,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: draft.trim() && !sending ? 1 : 0.45,
            }}
            className="bg-tics-amber/35 border border-tics-amber/20 rounded-full active:opacity-80"
          >
            {sending ? (
              <ActivityIndicator size={16} color="#fff" />
            ) : (
              <Ionicons name="send" size={18} color="#fff" />
            )}
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
