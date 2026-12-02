/**
 * NearMeFilters.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Hick's Law (Principle 9): surfaces Sort + Distance + Rating + 2 high-impact
 *    quick toggles ("Open Now", "Free") and tucks secondary attributes
 *    ("Family Friendly", "Indoor", "Outdoor", "Accessible") under an expandable
 *    "More filters" disclosure.
 *  - Pulse to Confirm (Principle 1): animated checkmark pulse on "Apply filters".
 *  - Crossfade Icons (Principle 3): MorphIcon on toggle checkmarks & disclosure.
 *  - Fitts's Law (Principle 8): ≥44pt height on all chips, rows, and footer CTAs.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  View,
  TouchableOpacity,
  ScrollView,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NearbyFilters, NearbySortOption } from '@/src/modules/explore/types/nearme';
import { SafeText } from '@/src/components/responsive/SafeText';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { haptics } from '@/src/motion/haptics';

interface NearMeFiltersProps {
  filters: NearbyFilters;
  sortBy: NearbySortOption;
  isVisible: boolean;
  onClose: () => void;
  onApplyFilters: (filters: Partial<NearbyFilters>) => void;
  onApplySort: (sort: NearbySortOption) => void;
  onReset: () => void;
}

const SORT_OPTIONS: { key: NearbySortOption; label: string; icon: string }[] = [
  { key: 'distance', label: 'Distance', icon: 'location-outline' },
  { key: 'rating', label: 'Highest Rated', icon: 'star-outline' },
  { key: 'popularity', label: 'Most Popular', icon: 'trending-up-outline' },
  { key: 'travel_time', label: 'Travel Time', icon: 'time-outline' },
];

interface ToggleFilterProps {
  label: string;
  icon: string;
  value: boolean;
  onToggle: () => void;
}

const ToggleFilter = memo(({ label, icon, value, onToggle }: ToggleFilterProps) => (
  <TouchableOpacity
    style={{ minHeight: 48 }}
    className={`flex-row items-center justify-between px-4 py-3 rounded-full mb-2 ${
      value
        ? 'bg-tics-amber/35 border border-tics-amber/20'
        : 'bg-white/[0.05] border border-tics-amber/30'
    }`}
    onPress={() => {
      haptics.selection();
      onToggle();
    }}
    activeOpacity={0.75}
    accessibilityRole="switch"
    accessibilityState={{ checked: value }}
  >
    <View className="flex-row items-center gap-3">
      <Ionicons name={icon as any} size={20} color={value ? '#3B82F6' : '#888'} />
      <SafeText className={`text-[14px] font-sharetech ${value ? 'text-white' : 'text-gray-400'}`}>
        {label}
      </SafeText>
    </View>
    <View
      className={`w-7 h-7 rounded-full items-center justify-center ${
        value
          ? 'bg-tics-amber/40 border border-tics-amber/30'
          : 'bg-white/[0.08] border border-white/15'
      }`}
    >
      <MorphIcon
        active={value}
        activeName="checkmark"
        inactiveName="add"
        size={15}
        activeColor="#FFF"
        inactiveColor="rgba(148,163,184,0.5)"
      />
    </View>
  </TouchableOpacity>
));
ToggleFilter.displayName = 'ToggleFilter';

interface SliderFilterProps {
  label: string;
  icon: string;
  value: number;
  options: number[];
  unit: string;
  onChange: (value: number) => void;
}

const DISTANCE_OPTIONS = [1, 2, 5, 10, 20, 50];
const RATING_OPTIONS = [0, 3, 3.5, 4, 4.5];

const SliderFilter = memo(({ label, icon, value, options, unit, onChange }: SliderFilterProps) => (
  <View className="mb-3">
    <View className="flex-row items-center justify-between px-1 mb-2">
      <View className="flex-row items-center gap-2">
        <Ionicons name={icon as any} size={18} color="#888" />
        <SafeText className="text-gray-400 font-sharetech text-[14px]">{label}</SafeText>
      </View>
      <SafeText className="text-gray-300 text-[14px] font-sharetech">
        {value === 0 ? 'Any' : `${value}${unit}`}
      </SafeText>
    </View>
    <ScrollView
      horizontal
      bounces
      overScrollMode="always"
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8 }}
    >
      {options.map((opt) => (
        <TouchableOpacity
          key={opt}
          style={{ minHeight: 44 }}
          className={`px-4 py-2.5 justify-center rounded-full ${
            value === opt ? 'bg-tics-amber/35 border border-tics-amber/20' : 'bg-white/[0.07]'
          }`}
          onPress={() => {
            haptics.selection();
            onChange(opt);
          }}
        >
          <SafeText className={`text-[13px] font-sharetech ${value === opt ? 'text-white' : 'text-gray-400'}`}>
            {opt === 0 ? 'Any' : `${opt}${unit}`}
          </SafeText>
        </TouchableOpacity>
      ))}
    </ScrollView>
  </View>
));
SliderFilter.displayName = 'SliderFilter';

function NearMeFiltersComponent({
  filters,
  sortBy,
  isVisible,
  onClose,
  onApplyFilters,
  onApplySort,
  onReset,
}: NearMeFiltersProps) {
  const [localFilters, setLocalFilters] = useState(filters);
  const [localSort, setLocalSort] = useState(sortBy);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [applied, setApplied] = useState(false);

  useEffect(() => {
    if (isVisible) {
      setLocalFilters(filters);
      setLocalSort(sortBy);
      setApplied(false);
      // Auto-expand if user already has a secondary attribute active
      const hasSecondary = Boolean(
        filters.familyFriendly || filters.indoor || filters.outdoor || filters.accessible,
      );
      setShowMoreFilters(hasSecondary);
    }
  }, [isVisible, filters, sortBy]);

  const handleApply = useCallback(() => {
    onApplyFilters(localFilters);
    if (localSort !== sortBy) {
      onApplySort(localSort);
    }
    setApplied(true);
    setTimeout(() => {
      onClose();
    }, 260);
  }, [localFilters, localSort, sortBy, onApplyFilters, onApplySort, onClose]);

  const handleReset = useCallback(() => {
    setLocalFilters({
      maxDistance: 50,
      minRating: 0,
      minPopularity: 0,
      openNow: false,
      free: false,
      familyFriendly: false,
      indoor: false,
      outdoor: false,
      accessible: false,
    });
    setLocalSort('distance');
    onReset();
    onClose();
  }, [onReset, onClose]);

  const toggleFilter = useCallback((key: keyof NearbyFilters) => {
    setLocalFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const secondaryActiveCount =
    (localFilters.familyFriendly ? 1 : 0) +
    (localFilters.indoor ? 1 : 0) +
    (localFilters.outdoor ? 1 : 0) +
    (localFilters.accessible ? 1 : 0);

  return (
    <BottomSheet
      visible={isVisible}
      onClose={onClose}
      title="Filters & Sort"
      maxHeightRatio={0.92}
      actions={[
        {
          label: 'Apply filters',
          confirmed: applied,
          confirmedLabel: 'Applied',
          onPress: handleApply,
          variant: 'primary',
        },
      ]}
      secondaryActions={[
        {
          label: 'Reset all filters',
          onPress: handleReset,
          variant: 'ghost',
        },
      ]}
    >
      <View>
        {/* Sort */}
        <SafeText className="text-white text-[16px] font-sharetech mb-3">Sort By</SafeText>
        <View className="flex-row flex-wrap gap-2 mb-5">
          {SORT_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option.key}
              style={{ minHeight: 44 }}
              className={`flex-row items-center px-4 py-2.5 rounded-full ${
                localSort === option.key
                  ? 'bg-tics-amber/35 border border-tics-amber/20'
                  : 'bg-white/[0.07]'
              }`}
              onPress={() => {
                haptics.selection();
                setLocalSort(option.key);
              }}
            >
              <Ionicons
                name={option.icon as any}
                size={16}
                color={localSort === option.key ? '#FFF' : '#888'}
              />
              <SafeText
                className={`text-[13px] font-sharetech ml-1.5 ${
                  localSort === option.key ? 'text-white' : 'text-gray-400'
                }`}
              >
                {option.label}
              </SafeText>
            </TouchableOpacity>
          ))}
        </View>

        {/* Distance & Rating */}
        <SafeText className="text-white text-[16px] font-sharetech mb-3">Distance & Rating</SafeText>
        <SliderFilter
          label="Max Distance"
          icon="location-outline"
          value={localFilters.maxDistance}
          options={DISTANCE_OPTIONS}
          unit="km"
          onChange={(v) => setLocalFilters((prev) => ({ ...prev, maxDistance: v }))}
        />
        <SliderFilter
          label="Minimum Rating"
          icon="star-outline"
          value={localFilters.minRating}
          options={RATING_OPTIONS}
          unit=""
          onChange={(v) => setLocalFilters((prev) => ({ ...prev, minRating: v }))}
        />

        {/* High-priority Quick Toggles (Hick's Law) */}
        <SafeText className="text-white text-[16px] font-sharetech mb-3 mt-3">Quick Filters</SafeText>
        <ToggleFilter
          label="Open Now"
          icon="time-outline"
          value={localFilters.openNow}
          onToggle={() => toggleFilter('openNow')}
        />
        <ToggleFilter
          label="Free"
          icon="cash-outline"
          value={localFilters.free}
          onToggle={() => toggleFilter('free')}
        />

        {/* Secondary Attributes Disclosure */}
        <Pressable
          onPress={() => {
            haptics.selection();
            setShowMoreFilters((v) => !v);
          }}
          style={{ minHeight: 44 }}
          className="mt-2 mb-2 px-4 rounded-2xl bg-white/[0.04] border border-white/10 flex-row items-center justify-between"
        >
          <SafeText className="text-slate-300 text-[13px] font-sharetech">
            More attributes{secondaryActiveCount > 0 ? ` (${secondaryActiveCount} active)` : ''}
          </SafeText>
          <MorphIcon
            active={showMoreFilters}
            activeName="chevron-up"
            inactiveName="chevron-down"
            size={18}
            activeColor="#93C5FD"
            inactiveColor="#94A3B8"
            pulseOnActivate={false}
          />
        </Pressable>

        {showMoreFilters && (
          <View className="mt-1">
            <ToggleFilter
              label="Family Friendly"
              icon="people-outline"
              value={localFilters.familyFriendly}
              onToggle={() => toggleFilter('familyFriendly')}
            />
            <ToggleFilter
              label="Indoor"
              icon="home-outline"
              value={localFilters.indoor}
              onToggle={() => toggleFilter('indoor')}
            />
            <ToggleFilter
              label="Outdoor"
              icon="sunny-outline"
              value={localFilters.outdoor}
              onToggle={() => toggleFilter('outdoor')}
            />
            <ToggleFilter
              label="Accessible"
              icon="accessibility-outline"
              value={localFilters.accessible}
              onToggle={() => toggleFilter('accessible')}
            />
          </View>
        )}
      </View>
    </BottomSheet>
  );
}

export const NearMeFilters = memo(NearMeFiltersComponent);
