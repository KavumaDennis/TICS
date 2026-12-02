/**
 * TravelRequestOperatorDetailsScreen.tsx
 * Step 3 of the traveler workflow: "Operator Details".
 * Shows the operator's profile, services, contact info, and a "Send Request"
 * action that carries the operator choice to the confirmation screen.
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { doc, getDoc } from 'firebase/firestore';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import ProgressTracker from '@/src/components/ProgressTracker';
import { SafeText } from '@/src/components/responsive/SafeText';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { FLOW_STEP_STATES, buildFlowSteps } from './flowSteps';
import type { OperatorDoc } from '@/src/firebase/lastMileTypes';
import OperatorGallerySection from '@/src/components/operator/OperatorGallerySection';
import { getOperatorGalleryImages } from '@/src/utils/operatorGallery';

export default function TravelRequestOperatorDetailsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { operatorId } = useLocalSearchParams<{ operatorId: string }>();
  const uid = useAuthStore((s) => s.token);
  const storeSetSelectedOperator = useTripRequestStore((s) => s.setSelectedOperator);
  const draftReady = useTripRequestStore(
    (s) => !!s.draft.destination.name && !!s.draft.departureDate,
  );

  const [operator, setOperator] = useState<OperatorDoc & { id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!operatorId) return;
    (async () => {
      try {
        setLoading(true);
        setError(null);
        const db = getFirebaseFirestore();

        let opData: OperatorDoc & { id: string } | null = null;

        try {
          const snap = await getDoc(doc(db, 'users', operatorId));
          if (snap.exists()) {
            opData = { id: snap.id, ...snap.data() } as OperatorDoc & { id: string };
          }
        } catch {}

        if (!opData) {
          try {
            const snap = await getDoc(doc(db, 'operators', operatorId));
            if (snap.exists()) {
              opData = { id: snap.id, ...snap.data() } as OperatorDoc & { id: string };
            }
          } catch {}
        } else if (!opData.gallery || !opData.gallery.images?.length) {
          // The canonical profile lives in users; the legacy operators doc may
          // hold the gallery if the profile was saved before the users mirror.
          try {
            const snap = await getDoc(doc(db, 'operators', operatorId));
            if (snap.exists()) {
              const legacy = snap.data() as OperatorDoc;
              if (legacy.gallery) opData.gallery = legacy.gallery;
            }
          } catch {}
        }

        if (opData) setOperator(opData);
        else setError('Operator not found.');
      } catch (e: any) {
        setError(e.message || 'Failed to load operator details.');
      } finally {
        setLoading(false);
      }
    })();
  }, [operatorId]);

  const handleSendRequest = useCallback(() => {
    if (!operator || !uid) return;
    storeSetSelectedOperator(operator.id);
    // From the matching flow the traveler has already described the trip;
    // from the standalone directory they must describe the service first.
    if (draftReady) {
      router.push({ pathname: '/operator/request-confirm' } as any);
    } else {
      router.push(`/operator/describe-trip?operatorId=${operator.id}` as any);
    }
  }, [operator, uid, router, storeSetSelectedOperator, draftReady]);

  const handleCall = useCallback((phone: string) => {
    Linking.openURL(`tel:${phone}`).catch(() => {
      Alert.alert('Error', 'Unable to initiate call.');
    });
  }, []);

  const handleWhatsApp = useCallback((phone: string) => {
    Linking.openURL(`https://wa.me/${phone.replace(/[^0-9]/g, '')}`).catch(() => {
      Alert.alert('Error', 'Unable to open WhatsApp.');
    });
  }, []);

  if (loading) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e', }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (error || !operator) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle" size={48} color="#EF4444" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 16 }}>
            {error || 'Operator not found.'}
          </SafeText>
          <Pressable onPress={() => router.back()} className="rounded-full p-4" style={{ backgroundColor: 'rgba(59,130,246,0.15)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.2)' }}>
            <Ionicons name="arrow-back" size={20} color="#3B82F6" style={{ marginRight: 8 }} />
            <SafeText style={{ color: '#3B82F6', fontSize: 14 }}>Back</SafeText>
          </Pressable>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  const displayName = operator.lodgeName || operator.name || 'Operator';
  const phone = operator.phone || operator.contactPhone;
  const email = operator.email || operator.contactEmail;
  const canSend = !!uid;
  const galleryImages = getOperatorGalleryImages(operator);

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
      <ScrollView style={{ flex: 1 }} className='p-2' contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ alignItems: 'center', marginBottom: 20 }}>
          {operator.profileImage || operator.logoUrl ? (
            <Image
              source={{ uri: operator.profileImage || operator.logoUrl }}
              style={{ width: 80, height: 80, borderRadius: 40 }}
            />
          ) : (
            <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="business" size={36} color="#3B82F6" />
            </View>
          )}
          <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 18, marginTop: 14 }}>
            {displayName}
          </SafeText>
          {operator.description && (
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginTop: 6 }}>
              {operator.description}
            </SafeText>
          )}
        </View>

        <OperatorGallerySection
          images={galleryImages}
          operatorName={displayName}
          title="Showcase Your Place"
        />

        <View style={{ marginBottom: 16 }}>
          <SafeText className='px-2' style={{ color: '#A78BFA', fontSize: 10, letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
            Contact
          </SafeText>
          {phone && (
            <Pressable
              onPress={() => handleCall(phone)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}
              className='rounded-full'
            >
              <Ionicons name="call" size={20} color="#3B82F6" />
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 14 }}>Call {displayName}</SafeText>
            </Pressable>
          )}
          {phone && (
            <Pressable
              onPress={() => handleWhatsApp(phone)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)', marginTop: 8 }}
              className='rounded-full'
            >
              <Ionicons name="logo-whatsapp" size={20} color="#4FCE63" />
              <SafeText className='font-sharetech' style={{ color: '#4FCE63', fontSize: 14 }}>WhatsApp {displayName}</SafeText>
            </Pressable>
          )}
          {email && (
            <Pressable
              onPress={() => Linking.openURL(`mailto:${email}`).catch(() => {})}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)', marginTop: 8 }}
              className='rounded-full'
            >
              <Ionicons name="mail" size={20} color="#60A5FA" />
              <SafeText className='font-sharetech' style={{ color: '#60A5FA', fontSize: 14 }}>Email {displayName}</SafeText>
            </Pressable>
          )}
        </View>

        {(operator.services || operator.languages || operator.location) && (
          <View style={{ marginBottom: 16 }}>
            <SafeText style={{ color: '#A78BFA', fontSize: 10, letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
              About
            </SafeText>
            {operator.location && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <Ionicons name="map" size={16} color="#64748b" />
                <SafeText style={{ color: '#E2E8F0', fontSize: 13 }}>{operator.location}</SafeText>
              </View>
            )}
            {operator.languages && operator.languages.length > 0 && (
              <View style={{ marginBottom: 6 }}>
                <SafeText style={{ color: 'rgba(226,232,240,0.72)', fontSize: 11, marginBottom: 4 }}>
                  Languages
                </SafeText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {operator.languages.map((lang, i) => (
                    <View key={i} style={{ borderRadius: 99, backgroundColor: 'rgba(139,92,246,0.15)', paddingHorizontal: 8, paddingVertical: 2 }}>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 10 }}>{lang}</SafeText>
                    </View>
                  ))}
                </View>
              </View>
            )}
            {operator.averageRating != null && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="star" size={16} color="#F59E0B" />
                <SafeText style={{ color: '#F8FAFC', fontSize: 14 }}>
                  {operator.averageRating.toFixed(1)} ({operator.totalRatings ?? 0} reviews)
                </SafeText>
              </View>
            )}
          </View>
        )}

        <Pressable
          onPress={handleSendRequest}
          disabled={!canSend}
          style={{
            alignItems: 'center',
            marginBottom: 24,
            opacity: canSend ? 1 : 0.5,
          }}
          className='rounded-full p-6 bg-tics-amber/30 border border-tics-amber/30'
        >
          <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 15, }}>
            Send Travel Request
          </SafeText>
        </Pressable>
      </ScrollView>
      <PersistentTabBar />
    </View>
  );
}