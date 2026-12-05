import React from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import EcosystemChatModal from '@/src/components/EcosystemChatModal';
import { useAuthStore } from '@/src/store/useAuthStore';

export default function ChatThreadRoute() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token) || '';
  const { conversationId, entityType, entityId, operatorId, tripId, title } = useLocalSearchParams<{
    conversationId: string;
    entityType?: 'travelRequest' | 'assignment' | 'recovery';
    entityId?: string;
    operatorId?: string;
    tripId?: string;
    title?: string;
  }>();

  const resolvedType = entityType || (conversationId?.startsWith('assignment_') ? 'assignment' : conversationId?.startsWith('recovery_') ? 'recovery' : 'travelRequest');
  const resolvedId = entityId || (conversationId?.split('_').slice(1).join('_') ?? '');

  return (
    <EcosystemChatModal
      visible
      onClose={() => router.back()}
      title={title || 'Operator Coordination'}
      entityType={resolvedType}
      entityId={resolvedId}
      tripId={tripId || null}
      travelerId={uid}
      operatorId={operatorId || null}
      currentUserId={uid}
    />
  );
}
