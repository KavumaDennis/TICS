/**
 * VerifiedReviewModal.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Verified Two-Way Trust Graph review sheet presented as a TICS BottomSheet.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React, { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { showAppAlert } from '@/src/components/AlertModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { submitVerifiedReview } from '@/src/services/EcosystemService';

const REVIEW_TAGS = ['On-Time Pickup', 'Clean Vehicle', 'Great Communication', 'Smooth Recovery', 'Fair Pricing'];

interface VerifiedReviewModalProps {
  visible: boolean;
  onClose: () => void;
  entityType: 'travelRequest' | 'assignment';
  entityId: string;
  operatorId: string;
  operatorName?: string;
  onSubmitted?: () => void;
}

export default function VerifiedReviewModal({
  visible,
  onClose,
  entityType,
  entityId,
  operatorId,
  operatorName = 'your operator',
  onSubmitted,
}: VerifiedReviewModalProps) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>(['On-Time Pickup']);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setSubmitted(false);
    try {
      const res = await submitVerifiedReview({
        entityType,
        entityId,
        operatorId,
        rating,
        comment,
        tags: selectedTags,
      });
      setSubmitting(false);
      setSubmitted(true);
      await new Promise((r) => setTimeout(r, 700));
      setSubmitted(false);
      onSubmitted?.();
      onClose();
      showAppAlert(
        'Verified Review Recorded',
        `Thank you! +${res.xpAwarded} XP added to your TICS Travel Passport.`,
      );
    } catch (err: any) {
      setSubmitting(false);
      showAppAlert('Review', err?.message || 'Could not submit review.');
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Rate ${operatorName}`}
      description="Verified reviews build the TICS Trust Graph and earn you +50 Passport XP."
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
          label: 'Submit (+50 XP)',
          confirmedLabel: 'Submitted!',
          variant: 'primary',
          effect: 'celebrate',
          loading: submitting,
          confirmed: submitted,
          disabled: submitting || submitted,
          onPress: handleSubmit,
        },
      ]}
    >
      {/* Star Selector */}
      <View className="flex-row justify-center gap-3 py-2">
        {[1, 2, 3, 4, 5].map((star) => (
          <Pressable key={star} onPress={() => setRating(star)}>
            <Ionicons
              name={star <= rating ? 'star' : 'star-outline'}
              size={34}
              color={star <= rating ? '#60A5FA' : 'rgba(226,232,240,0.28)'}
            />
          </Pressable>
        ))}
      </View>

      {/* Highlight Tags */}
      <View className="flex-row flex-wrap gap-2">
        {REVIEW_TAGS.map((tag) => {
          const active = selectedTags.includes(tag);
          return (
            <Pressable
              key={tag}
              onPress={() => toggleTag(tag)}
              className={`rounded-full border px-3.5 py-2 ${
                active
                  ? 'border-tics-amber/35 bg-tics-amber/35'
                  : 'border-tics-amber/35 bg-white/[0.05]'
              }`}
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-[11px] text-tics-text"
              >
                {tag}
              </SafeText>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        multiline
        numberOfLines={3}
        value={comment}
        onChangeText={setComment}
        placeholder="Share how your operator or driver performed..."
        placeholderTextColor="rgba(248,250,252,0.4)"
        style={{ fontFamily: 'ShareTech_400Regular', minHeight: 78, textAlignVertical: 'top' }}
        className="rounded-3xl border border-tics-amber/30 bg-white/[0.05] p-4 text-[12px] text-tics-text"
      />
    </BottomSheet>
  );
}
