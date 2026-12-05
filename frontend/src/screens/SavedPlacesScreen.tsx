/**
 * SavedPlacesScreen — unified saved library for destinations/places (`savedPlaces`)
 * and saved alerts/recommendations (`users/{uid}/saved`).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { collection, deleteDoc, doc, getDocs, query, where } from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useSaveStore, type SavedItem } from '@/src/store/saveStore';
import { SafeText } from '@/src/components/responsive/SafeText';
import { SearchField } from '@/src/components/SearchField';
import { useAlertModal } from '@/src/components/AlertModal';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { ExploreService } from '@/src/modules/explore/services';
import { fetchCountryImages } from '@/src/services/PexelsService';
import { DestinationCache } from '@/src/modules/explore/services/discovery/DestinationCache';
import type { Destination } from '@/src/modules/explore/types';
import {
  FilterChip,
  HeaderIconButton,
  ScreenHeader,
  StateView,
} from '@/src/components/ui/TicsPrimitives';

type SavedPlace = {
  id: string;
  destinationId: string;
  name: string;
  country?: string;
  countryCode?: string;
  imageUrl?: string;
  description?: string;
  city?: string;
  rating?: number;
  coordinates?: { lat: number; lng: number };
  savedAt?: Date;
};

export default function SavedPlacesScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pexelsImages, setPexelsImages] = useState<Record<string, string[]>>({});
  const [activeTab, setActiveTab] = useState<'places' | 'items'>('places');
  const [searchQuery, setSearchQuery] = useState('');

  const savedItems = useSaveStore((s) => s.items);
  const unsaveItemFromStore = useSaveStore((s) => s.unsave);
  const { modal: alertModal, showAlert } = useAlertModal();

  const loadSavedPlaces = useCallback(async (isRefresh = false) => {
    if (!uid) {
      setSavedPlaces([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);

    try {
      const db = getFirebaseFirestore();
      const q = query(collection(db, 'savedPlaces'), where('userId', '==', uid));
      const snap = await getDocs(q);

      const places: SavedPlace[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            destinationId: data.destinationId || '',
            name: data.name || data.destinationName || data.destinationId || 'Unknown Place',
            country: data.country || '',
            countryCode: data.countryCode || '',
            imageUrl: data.imageUrl || '',
            description: data.description || '',
            city: data.city || '',
            rating: data.rating || 0,
            coordinates: data.coordinates || { lat: 0, lng: 0 },
            savedAt: data.savedAt?.toDate?.() || new Date(),
          };
        })
        .sort((a, b) => (b.savedAt?.getTime() || 0) - (a.savedAt?.getTime() || 0))
        .filter((place, index, arr) =>
          arr.findIndex((p) => p.destinationId === place.destinationId) === index
        );

      setSavedPlaces(places);
    } catch (err: any) {
      console.warn('[SavedPlaces] Error loading:', err);
      setLoadError(err?.message || 'Unable to load saved places right now.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [uid]);

  useEffect(() => {
    void loadSavedPlaces(false);
  }, [loadSavedPlaces]);

  // Fetch Pexels cover images only for places lacking a stored imageUrl
  useEffect(() => {
    if (savedPlaces.length === 0) return;
    let cancelled = false;

    (async () => {
      const results: Record<string, string[]> = {};
      for (const place of savedPlaces) {
        if (cancelled) break;
        if (place.imageUrl) continue;
        if (place.country && place.countryCode) {
          try {
            const imgs = await fetchCountryImages(place.country, place.countryCode);
            if (imgs.length > 0) results[place.id] = imgs;
          } catch {
            // FallbackImage handles missing cover gracefully
          }
        }
      }
      if (!cancelled) setPexelsImages(results);
    })();

    return () => {
      cancelled = true;
    };
  }, [savedPlaces]);

  const handleUnsavePlace = useCallback((place: SavedPlace) => {
    showAlert(
      'Remove saved place?',
      `Remove "${place.name}" from your saved places?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setSavedPlaces((prev) => prev.filter((p) => p.id !== place.id));
            try {
              const db = getFirebaseFirestore();
              await deleteDoc(doc(db, 'savedPlaces', place.id));
              if (uid && place.destinationId) {
                await ExploreService.unsaveDestination(uid, place.destinationId).catch(() => {});
              }
            } catch (err) {
              console.warn('[SavedPlaces] Failed to remove saved place:', err);
              void loadSavedPlaces(false);
            }
          },
        },
      ],
    );
  }, [uid, showAlert, loadSavedPlaces]);

  const handleOpenSavedItem = useCallback((item: SavedItem) => {
    const data = item.data ?? {};
    if (data.destinationId) {
      router.push(`/explore/destination/${String(data.destinationId)}`);
      return;
    }
    if (data.eventId) {
      router.push(`/explore/event/${String(data.eventId)}`);
      return;
    }
    if (item.itemType === 'alert') {
      router.push({ pathname: '/alerts/[id]', params: { id: item.itemId } });
      return;
    }
    if (item.itemType === 'recommendation') {
      router.push({ pathname: '/recommendations/[id]', params: { id: item.itemId } });
      return;
    }
  }, [router]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPlaces = useMemo(() => {
    if (!normalizedQuery) return savedPlaces;
    return savedPlaces.filter((place) =>
      [place.name, place.country, place.city, place.description]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(normalizedQuery)),
    );
  }, [savedPlaces, normalizedQuery]);

  const filteredItems = useMemo(() => {
    if (!normalizedQuery) return savedItems;
    return savedItems.filter((item) => {
      const title = String(item.data?.title ?? item.data?.name ?? '');
      const desc = String(item.data?.message ?? item.data?.description ?? '');
      return (
        title.toLowerCase().includes(normalizedQuery) ||
        desc.toLowerCase().includes(normalizedQuery) ||
        item.itemType.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [savedItems, normalizedQuery]);

  return (
    <View className="flex-1">
      <ScreenHeader
        title="Saved"
        subtitle={`${savedPlaces.length} places · ${savedItems.length} saved items`}
        onBack={() => router.back()}
        rightActions={
          <HeaderIconButton
            icon="refresh-outline"
            onPress={() => void loadSavedPlaces(true)}
            accessibilityLabel="Refresh saved places"
          />
        }
      />

      <View className="px-3 pb-2 gap-2.5">
        <SearchField
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Saved places, alerts, or recommendations..."
          onClear={() => setSearchQuery('')}
        />

        <View className="flex-row gap-2">
          <FilterChip
            label={`Places (${savedPlaces.length})`}
            icon="location-outline"
            active={activeTab === 'places'}
            onPress={() => setActiveTab('places')}
          />
          <FilterChip
            label={`Alerts & Recs (${savedItems.length})`}
            icon="bookmark-outline"
            active={activeTab === 'items'}
            onPress={() => setActiveTab('items')}
          />
        </View>
      </View>

      {activeTab === 'items' ? (
        <ScrollView
          className="flex-1 px-3"
          contentContainerStyle={{ gap: 12, paddingTop: 6, paddingBottom: 40 }}
          showsVerticalScrollIndicator={false}
        >
          {filteredItems.length === 0 ? (
            <StateView
              icon="bookmark-outline"
              title={normalizedQuery ? 'No matching saved items' : 'No saved alerts or recommendations'}
              message={
                normalizedQuery
                  ? 'Try a different search keyword or clear your filter.'
                  : 'Bookmark alerts, recommendations, or AI discoveries to access them quickly here.'
              }
              actionLabel={normalizedQuery ? 'Clear Search' : undefined}
              onAction={normalizedQuery ? () => setSearchQuery('') : undefined}
            />
          ) : (
            filteredItems.map((item) => {
              const title = String(item.data?.title ?? item.data?.name ?? 'Saved Item');
              const desc = String(item.data?.message ?? item.data?.description ?? '');
              const kindLabel = item.data?.destinationId
                ? 'Destination'
                : item.data?.eventId
                  ? 'Event'
                  : item.itemType;

              return (
                <Pressable
                  key={item.savedId || item.itemId}
                  onPress={() => handleOpenSavedItem(item)}
                  className="rounded-3xl border border-tics-amber/20 bg-white/[0.05] p-4 active:opacity-80"
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons
                        name={item.itemType === 'alert' ? 'notifications-outline' : 'bookmark-outline'}
                        size={13}
                        color="#60A5FA"
                      />
                      <SafeText className="text-[10px] uppercase text-blue-300 font-sharetech">
                        {kindLabel}
                      </SafeText>
                    </View>
                    <View className="flex-row items-center gap-3">
                      <Ionicons name="chevron-forward" size={16} color="#94a3b8" />
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          void unsaveItemFromStore(item.itemId);
                        }}
                        hitSlop={8}
                      >
                        <Ionicons name="trash-outline" size={16} color="#94a3b8" />
                      </Pressable>
                    </View>
                  </View>
                  <SafeText className="text-[15px] text-white mt-1.5 font-sharetech">
                    {title}
                  </SafeText>
                  {Boolean(desc) && (
                    <SafeText className="text-[12px] text-slate-400 mt-1 font-sharetech" numberOfLines={3}>
                      {desc}
                    </SafeText>
                  )}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      ) : (
        <ScrollView
          className="flex-1 px-1"
          contentContainerStyle={{ gap: 12, paddingTop: 6, paddingBottom: 40 }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadSavedPlaces(true)}
              tintColor="#3B82F6"
            />
          }
        >
          {loadError ? (
            <StateView
              icon="cloud-offline-outline"
              variant="error"
              title="Could not load saved places"
              message={loadError}
              actionLabel="Retry"
              onAction={() => void loadSavedPlaces(false)}
            />
          ) : (
            filteredPlaces.map((place) => {
              const pexels = pexelsImages[place.id] || [];
              const displayImage = place.imageUrl || pexels[0] || '';

              return (
                <Pressable
                  key={place.id}
                  className="rounded-4xl p-1 overflow-hidden bg-tics-amber/20 border border-tics-amber/20 active:opacity-90"
                  onPress={() => {
                    if (place.destinationId) {
                      DestinationCache.set({
                        id: place.destinationId,
                        name: place.name,
                        slug: place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                        description: place.description || '',
                        country: place.country || '',
                        countryCode: place.countryCode || '',
                        city: place.city || '',
                        coordinates: place.coordinates || { lat: 0, lng: 0 },
                        images: displayImage ? [{ url: displayImage, caption: '', credit: '' }] : [],
                        categories: [],
                        travelTips: [],
                        nearbyAirport: null,
                        nearbyHotels: [],
                        nearbyAttractions: [],
                        weatherSummary: null,
                        bestSeason: '',
                        bestTimeToVisit: '',
                        popularity: 0,
                        rating: place.rating || 0,
                        reviewCount: 0,
                        reviews: [],
                        travelRequirements: [],
                        emergencyContacts: [],
                        currency: '',
                        language: '',
                        timezone: '',
                        timezoneOffset: '',
                        estimatedBudget: null,
                        topAttractions: [],
                        relatedDestinationIds: [],
                        featured: false,
                        trending: false,
                        active: true,
                        createdAt: place.savedAt || new Date(),
                        updatedAt: place.savedAt || new Date(),
                      } as Destination);
                      router.push(`/explore/destination/${place.destinationId}`);
                    }
                  }}
                >
                  <View className="overflow-hidden" style={{ height: 160, position: 'relative', borderRadius: 30 }}>
                    <FallbackImage
                      uri={displayImage}
                      style={{ width: '100%', height: '100%', }}
                      resizeMode="cover"
                    />
                    <View
                      className="rounded-3xl"
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(10,11,30,0.35)',
                      }}
                    />
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        handleUnsavePlace(place);
                      }}
                      hitSlop={8}
                      style={{ position: 'absolute', top: 10, right: 10 }}
                      className="h-9 w-9 rounded-full bg-black/55 border border-white/15 items-center justify-center"
                    >
                      <Ionicons name="bookmark" size={16} color="#F59E0B" />
                    </Pressable>
                    <View style={{ position: 'absolute', bottom: 12, left: 12, right: 12 }}>
                      <SafeText className="text-white text-[16px] font-sharetech" numberOfLines={1}>
                        {place.name}
                      </SafeText>
                      {Boolean(place.country || place.city) && (
                        <SafeText className="text-white/80 text-[12px] mt-0.5 font-sharetech" numberOfLines={1}>
                          {[place.city, place.country].filter(Boolean).join(', ')}
                        </SafeText>
                      )}
                    </View>
                  </View>
                  <View className="p-2 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-2 ml-2">
                      <Ionicons name="time-outline" size={14} color="#F8FAFC" />
                      <SafeText className="text-tics-text text-[11px] font-sharetech">
                        Saved {place.savedAt?.toLocaleDateString?.() || ''}
                      </SafeText>
                    </View>
                    <View className="flex-row items-center gap-2 bg-tics-amber/35 p-1.5 px-2.5 rounded-full">
                      {typeof place.rating === 'number' && place.rating > 0 && (
                        <View className="flex-row items-center gap-1">
                          <Ionicons name="star" size={12} color="#F59E0B" />
                          <SafeText className="text-slate-200 text-[11px] font-sharetech">
                            {place.rating.toFixed(1)}
                          </SafeText>
                        </View>
                      )}
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          handleUnsavePlace(place);
                        }}
                        hitSlop={8}
                        className="p-1"
                      >
                        <Ionicons name="trash-outline" size={15} color="#EF4444" />
                      </Pressable>
                    </View>
                  </View>
                </Pressable>
              );
            })
          )}

          {!loading && !loadError && filteredPlaces.length === 0 && (
            <StateView
              icon="bookmark-outline"
              title={normalizedQuery ? 'No matching saved places' : 'No saved places yet'}
              message={
                normalizedQuery
                  ? 'Try a different keyword or clear the search filter.'
                  : 'Explore destinations and bookmark your favorites to see them here.'
              }
              actionLabel={normalizedQuery ? 'Clear Search' : 'Explore Destinations'}
              onAction={
                normalizedQuery
                  ? () => setSearchQuery('')
                  : () => router.push('/explore')
              }
            />
          )}
        </ScrollView>
      )}

      {alertModal}
    </View>
  );
}