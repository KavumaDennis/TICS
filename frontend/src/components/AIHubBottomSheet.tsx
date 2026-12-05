/**
 * AIHubBottomSheet
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Hick's Law (Principle 9): prioritizes the 2 primary AI actions + top 3
 *    suggestions immediately; tucks secondary previews/insights behind a clean
 *    collapsible "More from TICS AI" section.
 *  - Fitts's Law (Principle 8): swipe-to-dismiss + thumb-zone "Done" footer
 *    button instead of a tiny corner X.
 *  - Crossfade Icons (Principle 3): MorphIcon on the disclosure chevron.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { SafeText } from '@/src/components/responsive/SafeText';
import { useAIHub, type AIHubInsight } from '@/src/hooks/useAIHub';
import { useAIHubStore } from '@/src/store/aiHubStore';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { haptics } from '@/src/motion/haptics';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/* ── Sub-Components ────────────────────────────────────────────────────────── */

function ActionCard({
  icon,
  title,
  description,
  buttonText,
  onPress,
  accent = 'blue',
}: {
  icon: IoniconName;
  title: string;
  description: string;
  buttonText: string;
  onPress: () => void;
  accent?: 'blue' | 'purple';
}) {
  const accentColor = accent === 'purple' ? '#8B5CF6' : '#3B82F6';
  return (
    <Pressable
      onPress={() => {
        haptics.light();
        onPress();
      }}
      className="flex-1 rounded-3xl border border-tics-amber/10 bg-tics-amber/20 p-4 active:opacity-80"
    >
      <View className="flex-row items-center gap-3 mb-2.5">
        <View
          className="w-11 h-11 rounded-full items-center justify-center"
          style={{ backgroundColor: `${accentColor}30` }}
        >
          <Ionicons name={icon} size={22} color={accentColor} />
        </View>
      </View>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 15, marginBottom: 4 }}>
        {title}
      </SafeText>
      <SafeText
        numberOfLines={3}
        style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, lineHeight: 16, marginBottom: 12 }}
      >
        {description}
      </SafeText>
      <View
        style={{
          minHeight: 44,
          backgroundColor: `${accentColor}80`,
          borderWidth: 1,
          borderColor: `${accentColor}40`,
        }}
        className="rounded-full py-2.5 items-center justify-center mt-auto"
      >
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 12 }}>
          {buttonText}
        </SafeText>
      </View>
    </Pressable>
  );
}

function InsightChip({ insight }: { insight: AIHubInsight }) {
  return (
    <View className="flex-row items-center gap-2.5 bg-white/[0.04] rounded-2xl p-3 border border-tics-amber/30">
      <Ionicons name={insight.icon} size={16} color={insight.color} />
      <Text className="text-tics-muted flex-1" style={{ fontSize: 13, lineHeight: 19, fontFamily: 'ShareTech_400Regular' }}>
        {insight.text}
      </Text>
    </View>
  );
}

function SuggestionPill({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={{ minHeight: 44 }}
      className="rounded-full bg-tics-amber/15 border border-tics-amber/20 px-4 py-2.5 justify-center active:opacity-70"
    >
      <SafeText className="text-tics-muted" style={{ fontFamily: 'ShareTech_400Regular', fontSize: 12 }}>
        {text}
      </SafeText>
    </Pressable>
  );
}

function ConversationPreview({ text, onContinue }: { text: string; onContinue: () => void }) {
  if (!text) return null;
  return (
    <Pressable onPress={onContinue} className="bg-white/[0.04] rounded-2xl p-4 border border-white/[0.06] active:opacity-80">
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginBottom: 6 }}>
        Last AI conversation
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#e2e8f0', fontSize: 13, lineHeight: 20 }}>
        &ldquo;{text}&rdquo;
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#3B82F6', fontSize: 11, marginTop: 8 }}>
        Continue →
      </SafeText>
    </Pressable>
  );
}

function DiscoveryPreview({ item, onExplore }: { item: any; onExplore: () => void }) {
  if (!item) return null;
  const name = item.destination?.name || item.name || item.title || 'Unknown destination';
  const description = item.aiInsight || item.description || item.destination?.description || 'Perfect for your next adventure.';
  return (
    <Pressable onPress={onExplore} className="bg-white/[0.04] rounded-2xl p-4 border border-white/[0.06] active:opacity-80">
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginBottom: 6 }}>
        AI Discovery
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fbbf24', fontSize: 16, marginBottom: 4 }}>
        {name}
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
        {description.slice(0, 100)}
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#3B82F6', fontSize: 11 }}>
        Explore →
      </SafeText>
    </Pressable>
  );
}

function ActivityChip({ label, time }: { label: string; time: string }) {
  return (
    <View className="flex-row items-center gap-2 bg-white/[0.04] rounded-full px-3 py-1.5 border border-white/[0.06]">
      <View className="w-1.5 h-1.5 rounded-full bg-tics-amber" />
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#cbd5e1', fontSize: 10 }}>
        {label}
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 10 }}>
        {time}
      </SafeText>
    </View>
  );
}

/* ── Main Sheet Component ──────────────────────────────────────────────────── */

function AIHubBottomSheetContent({
  open,
  onClose,
  onClosed,
}: {
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const { data, actions, loading, refresh } = useAIHub();
  const [showMore, setShowMore] = useState(false);

  useEffect(() => {
    if (open) {
      setShowMore(false);
      refresh();
    }
  }, [open, refresh]);

  const hasSecondaryContent =
    data.insights.length > 0 ||
    Boolean(data.lastConversation) ||
    Boolean(data.discoveryItem) ||
    data.recentActivities.length > 0 ||
    data.suggestions.length > 3;

  // Hick's Law: surface top 3 highest-priority suggestions first
  const visibleSuggestions = showMore ? data.suggestions : data.suggestions.slice(0, 3);

  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      onClosed={onClosed}
      title="TICS AI"
      description="Choose how you'd like AI to help"
      maxHeightRatio={0.78}
      thumbDismissLabel="Done"
      contentContainerStyle={{ gap: 18 }}
    >
      {/* Primary Action Cards (2 focused choices) */}
      <View className="flex-row gap-3">
        <ActionCard
          icon="chatbubble-ellipses-outline"
          title="AI Assistant"
          description="Plan trips, modify itineraries, packing lists, and live travel help."
          buttonText="Open Assistant"
          onPress={actions.openAssistant}
          accent="blue"
        />
        <ActionCard
          icon="compass-outline"
          title="AI Discovery"
          description="Destinations, hidden gems, events, and weekend escapes."
          buttonText="Start Discovering"
          onPress={actions.startDiscovering}
          accent="purple"
        />
      </View>

      {/* Top 3 Suggested Quick Actions */}
      {visibleSuggestions.length > 0 && (
        <View>
          <SafeText className="text-tics-text" style={{ fontFamily: 'ShareTech_400Regular', fontSize: 13, marginBottom: 10 }}>
            Quick Prompts
          </SafeText>
          <View className="flex-row flex-wrap gap-2">
            {visibleSuggestions.map((suggestion, i) => (
              <SuggestionPill
                key={i}
                text={suggestion}
                onPress={() => actions.onSuggestionTap(suggestion)}
              />
            ))}
          </View>
        </View>
      )}

      {/* Secondary / Overflow Context (Hick's Law) */}
      {hasSecondaryContent && (
        <View className="border-t border-white/10 pt-3">
          <Pressable
            onPress={() => {
              haptics.selection();
              setShowMore((v) => !v);
            }}
            style={{ minHeight: 44 }}
            className="flex-row items-center justify-between px-3 rounded-full bg-tics-amber/25 border border-tics-amber/15"
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#CBD5E1', fontSize: 13 }}>
              {showMore ? 'Hide insights & recent activity' : 'More insights & recent activity'}
            </SafeText>
            <MorphIcon
              active={showMore}
              activeName="chevron-up"
              inactiveName="chevron-down"
              size={18}
              activeColor="#93C5FD"
              inactiveColor="#94A3B8"
              pulseOnActivate={false}
            />
          </Pressable>

          {showMore && (
            <View className="mt-4 gap-4">
              {data.insights.length > 0 && (
                <View>
                  <SafeText className="text-tics-text" style={{ fontFamily: 'ShareTech_400Regular', fontSize: 12, marginBottom: 8 }}>
                    {"Today's Insights"}
                  </SafeText>
                  <View className="gap-2">
                    {data.insights.map((insight, i) => (
                      <InsightChip key={i} insight={insight} />
                    ))}
                  </View>
                </View>
              )}

              {data.lastConversation && (
                <ConversationPreview text={data.lastConversation.text} onContinue={actions.openAssistant} />
              )}

              {data.discoveryItem && (
                <DiscoveryPreview item={data.discoveryItem} onExplore={actions.startDiscovering} />
              )}

              {data.recentActivities.length > 0 && (
                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, marginBottom: 8 }}>
                    Recent Activity
                  </SafeText>
                  <View className="flex-row flex-wrap gap-2">
                    {data.recentActivities.map((activity, i) => (
                      <ActivityChip key={i} label={activity.label} time={activity.time} />
                    ))}
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
      )}

      {loading && (
        <View className="items-center py-2">
          <ActivityIndicator size="small" color="#3B82F6" />
        </View>
      )}
    </BottomSheet>
  );
}

/**
 * Lightweight shell — avoids subscribing to 5+ Zustand stores via `useAIHub()`
 * when the AI Hub sheet is closed, eliminating background re-renders app-wide.
 */
export default function AIHubBottomSheet() {
  const open = useAIHubStore((s) => s.open);
  const setOpen = useAIHubStore((s) => s.setOpen);
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  const handleClosed = useCallback(() => {
    setMounted(false);
  }, []);

  if (!mounted) return null;

  return (
    <AIHubBottomSheetContent
      open={open}
      onClose={handleClose}
      onClosed={handleClosed}
    />
  );
}
