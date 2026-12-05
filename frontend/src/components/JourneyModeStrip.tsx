/**
 * JourneyModeStrip.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Context-morphing top strip for DashboardScreen using TICS signature
 * bluish-white UI (`bg-tics-amber/25`, `rounded-4xl`, royal-blue pill buttons).
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeText } from '@/src/components/responsive/SafeText';
import type { JourneyModeState } from '@/src/utils/journeyMode';

interface JourneyModeStripProps {
  modeState: JourneyModeState;
}

export default function JourneyModeStrip({ modeState }: JourneyModeStripProps) {
  const router = useRouter();
  const isDisrupted = modeState.badge.includes('DISRUPTION');

  return (
    <View className="my-3 rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
      <View className="mb-2.5 flex-row items-center justify-between">
        <View
          className={`rounded-full border px-3 py-1 ${
            isDisrupted
              ? 'border-tics-red/35 bg-tics-red/20'
              : 'border-tics-amber/20 bg-tics-amber/35'
          }`}
        >
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular', letterSpacing: 0.9 }}
            className={`text-[10px] ${isDisrupted ? 'text-red-200' : 'text-tics-text'}`}
          >
            {modeState.badge}
          </SafeText>
        </View>
        <View className="flex-row items-center gap-1.5 rounded-full border border-white/10 bg-tics-green px-2.5 py-1">
          <View className="h-2 w-2 rounded-full bg-tics-bg" />
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[10px] text-tics-text uppercase"
          >
            Live reminder
          </SafeText>
        </View>
      </View>

      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular' }}
        className="text-[18px] text-tics-text"
      >
        {modeState.headline}
      </SafeText>
      <Text
        style={{ fontFamily: 'ShareTech_400Regular', lineHeight: 18 }}
        className="mt-1 text-[12px] text-tics-muted"
      >
        {modeState.subheadline}
      </Text>

      {modeState.highlights.length > 0 && (
        <View className="mt-3 flex-row flex-wrap gap-2">
          {modeState.highlights.map((item) => (
            <View
              key={item}
              className="rounded-full border border-tics-amber/25 bg-tics-amber/10 px-3 py-1"
            >
              <Text
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-[10px] text-tics-text/90"
              >
                {item}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Signature TICS Bluish-White Pill Buttons */}
      <View className="mt-4 flex-row gap-2.5">
        <Pressable
          onPress={() => router.push(modeState.primaryCta.route as any)}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-full border border-tics-amber/20 bg-tics-amber/35 px-4 py-5 active:opacity-80"
        >
          <MaterialCommunityIcons
            name={(modeState.primaryCta.icon as any) || 'arrow-right'}
            size={15}
            color="#F8FAFC"
          />
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[12px] text-tics-text"
            numberOfLines={1}
          >
            {modeState.primaryCta.label}
          </SafeText>
        </Pressable>

        <Pressable
          onPress={() => router.push(modeState.secondaryCta.route as any)}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-full border border-tics-amber/50 bg-white/[0.06] px-4 py-5 active:opacity-80"
        >
          <MaterialCommunityIcons
            name={(modeState.secondaryCta.icon as any) || 'compass-outline'}
            size={15}
            color="#93C5FD"
          />
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[12px] text-tics-text"
            numberOfLines={1}
          >
            {modeState.secondaryCta.label}
          </SafeText>
        </Pressable>
      </View>
    </View>
  );
}
