/**
 * TravelPassportCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * TICS Travel Passport — bluish-white signature TICS UI (`bg-tics-amber/25`,
 * `rounded-4xl`, royal-blue pill buttons).
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeText } from '@/src/components/responsive/SafeText';
import { ExplorerLevelService } from '@/src/services/profile/ExplorerLevelService';

export interface PassportPerk {
  levelRequired: number;
  title: string;
  description: string;
  icon: string;
}

export const PASSPORT_PERKS: PassportPerk[] = [
  {
    levelRequired: 1,
    title: 'Live Flight & Weather Shield',
    description: '15-minute disruption monitoring & alerts',
    icon: 'shield-check-outline',
  },
  {
    levelRequired: 2,
    title: 'Priority Operator Matching',
    description: 'Verified high-SLA operators surfaced first',
    icon: 'star-circle-outline',
  },
  {
    levelRequired: 4,
    title: 'Zero Booking Service Fee',
    description: 'Fee waiver on in-app escrow operator bookings',
    icon: 'cash-check',
  },
  {
    levelRequired: 6,
    title: 'Complimentary Recovery Desk',
    description: 'Priority operator re-dispatch during delays',
    icon: 'lifebuoy',
  },
];

interface TravelPassportCardProps {
  totalXP: number;
  visitedCountries: string[];
  completedTrips: number;
  lastXpReason?: string | null;
  lastXpAwarded?: number | null;
  isPremium?: boolean;
}

export default function TravelPassportCard({
  totalXP,
  visitedCountries,
  completedTrips,
  lastXpReason,
  lastXpAwarded,
  isPremium = false,
}: TravelPassportCardProps) {
  const router = useRouter();
  const info = ExplorerLevelService.calculate(totalXP);
  const title = ExplorerLevelService.getLevelTitle(info.level);

  return (
    <View className="rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
      <View className="mb-3 flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <View className="h-9 w-9 items-center justify-center rounded-full border border-tics-amber/25 bg-tics-amber/35">
            <MaterialCommunityIcons name="passport" size={18} color="#F8FAFC" />
          </View>
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[15px] text-tics-text"
          >
            TICS TRAVEL PASSPORT
          </SafeText>
        </View>
        <View className="rounded-full border border-tics-amber/30 bg-tics-amber/35 px-3 py-1">
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[10px] text-tics-text"
          >
            {isPremium ? 'TICS PRO' : `LVL ${info.level} · ${title.toUpperCase()}`}
          </SafeText>
        </View>
      </View>

      {/* Country Stamps */}
      <View className="mb-3">
        <SafeText
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="mb-1.5 text-[10px] text-tics-muted"
        >
          PASSPORT STAMPS ({visitedCountries.length}) · {completedTrips} COMPLETED TRIPS
        </SafeText>
        {visitedCountries.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5">
            {visitedCountries.slice(0, 12).map((code) => (
              <View
                key={code}
                className="rounded-full border border-tics-amber/40 bg-white/[0.07] px-3 py-1"
              >
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[11px] text-tics-text"
                >
                  {code.toUpperCase()}
                </SafeText>
              </View>
            ))}
          </View>
        ) : (
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[11px] text-tics-muted"
          >
            Complete your first trip or save destinations to stamp your TICS Passport.
          </SafeText>
        )}
      </View>

      {/* Recent XP Activity */}
      {lastXpReason && (
        <View className="mb-3 flex-row items-center gap-2 rounded-full border border-tics-blue/30 bg-tics-blue/15 px-3.5 py-2">
          <Ionicons name="trophy" size={14} color="#93C5FD" />
          <Text
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="flex-1 text-[11px] text-tics-text"
          >
            Last reward: +{lastXpAwarded ?? 0} XP — {lastXpReason}
          </Text>
        </View>
      )}

      {/* Utility Perks */}
      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular' }}
        className="mb-2 text-[10px] text-tics-muted"
      >
        ECOSYSTEM PERKS
      </SafeText>
      <View className="gap-2">
        {PASSPORT_PERKS.map((perk) => {
          const unlocked = isPremium || info.level >= perk.levelRequired;
          return (
            <View
              key={perk.title}
              className={`flex-row items-center gap-3 rounded-full border px-3.5 py-3 ${
                unlocked
                  ? 'border border-tics-amber/15 bg-tics-amber/25'
                  : 'border-white/10 bg-white/[0.02] opacity-60'
              }`}
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-tics-amber/30">
                <MaterialCommunityIcons
                  name={perk.icon as any}
                  size={17}
                  color={unlocked ? '#F8FAFC' : '#94A3B8'}
                />
              </View>
              <View className="flex-1">
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[12px] text-tics-text"
                >
                  {perk.title}
                </SafeText>
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[10px] text-tics-muted"
                >
                  {perk.description}
                </SafeText>
              </View>
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className={`text-[10px] ${unlocked ? 'text-tics-green' : 'text-blue-300'}`}
              >
                {unlocked ? 'ACTIVE' : `LVL ${perk.levelRequired}`}
              </SafeText>
            </View>
          );
        })}
      </View>

      {!isPremium && (
        <Pressable
          onPress={() => router.push('/premium/benefits' as any)}
          className="mt-4 items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 px-5 py-4 active:opacity-80"
        >
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[13px] text-tics-text"
          >
            Unlock All Perks with TICS Pro
          </SafeText>
        </Pressable>
      )}
    </View>
  );
}
