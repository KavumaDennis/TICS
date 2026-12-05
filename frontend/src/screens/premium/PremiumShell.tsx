import type { PropsWithChildren } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import ScreenBackground from '@/src/components/ScreenBackground';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  InteractiveActionButton,
  type ButtonEffect,
} from '@/src/components/ui/InteractiveActionButton';

type Props = PropsWithChildren<{
  title: string;
  subtitle: string;
  primaryLabel: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  primaryLoading?: boolean;
  primaryConfirmed?: boolean;
  primaryConfirmedLabel?: string;
  primaryEffect?: ButtonEffect;
  showBack?: boolean;
}>;

export default function PremiumShell({
  title,
  subtitle,
  primaryLabel,
  onPrimary,
  primaryDisabled = false,
  primaryLoading = false,
  primaryConfirmed = false,
  primaryConfirmedLabel = 'Success',
  primaryEffect = 'pulse',
  showBack,
  children,
}: Props) {
  const router = useRouter();
  return (
    <ScreenBackground variant="blue">
      <View className="flex-1 p-1 pb-4">
        {/* Signature TICS Bluish-White Pill Header */}
        <View className="flex-row items-center gap-3 rounded-full border border-tics-amber/15 bg-tics-amber/25 p-2">
          {showBack ? (
            <Pressable
              onPress={() => router.back()}
              style={{ width: 46, height: 46 }}
              className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 active:opacity-80"
            >
              <Ionicons name="chevron-back" size={20} color="#F8FAFC" />
            </Pressable>
          ) : (
            <View style={{ width: 46, height: 46 }} />
          )}
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="flex-1 text-[17px] text-tics-text"
          >
            TICS Pro
          </SafeText>
        </View>

        <ScrollView
          className="mt-4 flex-1 px-1"
          contentContainerStyle={{ gap: 14, paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="">
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[22px] text-tics-text"
              numberOfLines={2}
            >
              {title}
            </SafeText>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', lineHeight: 20 }}
              className="mt-2 text-[13px] text-tics-muted"
              numberOfLines={4}
            >
              {subtitle}
            </SafeText>
            {children ? <View className="mt-5 gap-3">{children}</View> : null}
          </View>
        </ScrollView>

        <InteractiveActionButton
          label={primaryLabel}
          confirmedLabel={primaryConfirmedLabel}
          loading={primaryLoading}
          confirmed={primaryConfirmed}
          disabled={primaryDisabled}
          onPress={onPrimary}
          effect={primaryEffect}
          dotColor="#93C5FD"
          containerClassName="mt-3"
          className="rounded-full border border-tics-amber/20 bg-tics-amber/35 p-6"
          textClassName="text-center text-[14px] text-tics-text"
        />
      </View>
    </ScreenBackground>
  );
}
