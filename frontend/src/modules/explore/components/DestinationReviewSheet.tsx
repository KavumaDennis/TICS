/**
 * DestinationReviewSheet.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * TICS BottomSheet for posting a traveler review on DestinationDetailScreen.
 * Follows the exact VerifiedReviewModal visual language (star selector,
 * quick highlight tags, comment box, confirm action).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';

const DESTINATION_REVIEW_TAGS = [
  'Scenic Views',
  'Great Value',
  'Safe & Welcoming',
  'Family Friendly',
  'Hidden Gem',
  'Must Visit',
];

interface DestinationReviewSheetProps {
  visible: boolean;
  destinationName: string;
  onClose: () => void;
  onSubmit: (input: { rating: number; text: string }) => Promise<boolean>;
}

export function DestinationReviewSheet({
  visible,
  destinationName,
  onClose,
  onSubmit,
}: DestinationReviewSheetProps) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['Scenic Views']);
  const [submitting, setSubmitting] = useState(false);

  const toggleTag = (tag: string) => {
    haptics.selection();
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSubmit = async () => {
    const tagPrefix = selectedTags.length > 0 ? `[${selectedTags.join(' · ')}] ` : '';
    const finalText = comment.trim() ? `${tagPrefix}${comment.trim()}` : selectedTags.join(', ');
    if (!finalText.trim()) return;

    setSubmitting(true);
    const ok = await onSubmit({ rating, text: finalText });
    setSubmitting(false);
    if (ok) {
      setComment('');
      setRating(5);
      setSelectedTags(['Scenic Views']);
      onClose();
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Review ${destinationName}`}
      description="Share your firsthand experience to help other TICS travelers plan smarter."
      maxHeightRatio={0.85}
      actionsLayout="row"
      contentContainerStyle={{ gap: 16 }}
      actions={[
        {
          label: 'Cancel',
          variant: 'ghost',
          onPress: onClose,
          disabled: submitting,
        },
        {
          label: 'Publish Review',
          variant: 'primary',
          loading: submitting,
          disabled: submitting || (!comment.trim() && selectedTags.length === 0),
          onPress: handleSubmit,
        },
      ]}
    >
      {/* Star Rating Selector */}
      <View className="flex-row justify-center gap-3 py-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable
            key={star}
            onPress={() => {
              haptics.selection();
              setRating(star);
            }}
            accessibilityLabel={`Rate ${star} out of 5`}
          >
            <Ionicons
              name={star <= rating ? 'star' : 'star-outline'}
              size={34}
              color={star <= rating ? '#FBBF24' : 'rgba(226,232,240,0.28)'}
            />
          </Pressable>
        ))}
      </View>

      {/* Quick Highlight Tags */}
      <View className="flex-row flex-wrap gap-2">
        {DESTINATION_REVIEW_TAGS.map((tag) => {
          const active = selectedTags.includes(tag);
          return (
            <Pressable
              key={tag}
              onPress={() => toggleTag(tag)}
              className={`px-3 py-1.5 rounded-full border ${
                active
                  ? 'bg-tics-amber/35 border-tics-amber/50'
                  : 'bg-white/[0.05] border-white/12'
              }`}
            >
              <SafeText
                className={`text-xs font-sharetech ${
                  active ? 'text-tics-text' : 'text-tics-muted'
                }`}
              >
                {tag}
              </SafeText>
            </Pressable>
          );
        })}
      </View>

      {/* Comment Input */}
      <View className="bg-white/[0.05] border border-white/12 rounded-2xl p-3">
        <TextInput
          value={comment}
          onChangeText={setComment}
          placeholder={`What stood out about ${destinationName}?`}
          placeholderTextColor="#64748B"
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          style={{
            color: '#F8FAFC',
            fontFamily: 'ShareTech_400Regular',
            fontSize: 14,
            minHeight: 92,
          }}
        />
      </View>
    </BottomSheet>
  );
}
