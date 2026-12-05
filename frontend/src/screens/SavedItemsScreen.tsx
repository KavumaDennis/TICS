/**
 * SavedItemsScreen — shows all items the user has saved for later.
 * Loaded from users/{uid}/saved collection via Firestore listener.
 */
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSaveStore, type SavedItem } from '@/src/store/saveStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useAlertModal } from '@/src/components/AlertModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import { startOperatorMatchForDestination } from '@/src/utils/operatorMatchBridge';

const TYPE_META: Record<SavedItem['itemType'], { icon: string; color: string; label: string }> = {
  alert:          { icon: 'warning-outline',   color: '#EF4444', label: 'Alert'          },
  recommendation: { icon: 'bulb-outline',       color: '#22C55E', label: 'Recommendation' },
  insight:        { icon: 'analytics-outline',  color: '#3B82F6', label: 'Insight'        },
};

type Filter = 'all' | SavedItem['itemType'];

export default function SavedItemsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((s) => s.token);
  const { items, clearAll } = useSaveStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [clearing, setClearing] = useState(false);
  const { modal: clearModal, showAlert: showClearAlert } = useAlertModal();

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((i) => i.itemType === filter);
  }, [items, filter]);

  function Chip({ id, label }: { id: Filter; label: string }) {
    const active = filter === id;
    return (
      <Pressable onPress={() => setFilter(id)}>
        <View style={{ borderRadius: 99, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: active ? '#22C55E' : 'rgba(255,255,255,0.1)', backgroundColor: active ? 'rgba(34,197,94,0.15)' : 'rgba(255,255,255,0.04)' }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', fontSize: 12, color: active ? '#fff' : 'rgba(148,163,184,0.8)' }}>
            {label}
          </SafeText>
        </View>
      </Pressable>
    );
  }

  return (
    <View className="flex-1" style={{ paddingTop: insets.top + 8 }}>
      {/* Header */}
      <View className="flex-row items-center gap-3 px-2 pb-4">
        <Pressable onPress={() => router.back()} className="h-11 w-11 items-center justify-center rounded-xl border border-[#96C7B3]/50 bg-white/[0.05]">
          <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
        </Pressable>
        <View className="flex-1">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[17px]">Saved Items</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px]">
            {items.length} item{items.length !== 1 ? 's' : ''} saved
          </SafeText>
        </View>
      </View>

      {/* Filters */}
      <View className="flex-row gap-2 px-2 pb-4">
        <Chip id="all" label={`All (${items.length})`} />
        <Chip id="recommendation" label="Recommendations" />
        <Chip id="alert" label="Alerts" />
        <Chip id="insight" label="Insights" />
      </View>

      {/* Clear all button */}
      {items.length > 0 && (
        <Pressable
          disabled={clearing}
          onPress={() => {
            showClearAlert(
              'Clear all saved items',
              `This will permanently delete all ${items.length} saved item(s). This action cannot be undone.`,
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Clear all',
                  style: 'destructive',
                  onPress: async () => {
                    if (!uid || clearing) return;
                    setClearing(true);
                    try {
                      await clearAll(uid);
                      showClearAlert('Saved items cleared', 'All saved items have been removed.', [
                        { text: 'OK', style: 'primary' },
                      ]);
                    } catch (e: any) {
                      showClearAlert(
                        'Could not clear items',
                        e?.message ?? 'Your saved items were not deleted. Please try again.',
                        [{ text: 'OK', style: 'primary' }],
                      );
                    } finally {
                      setClearing(false);
                    }
                  },
                },
              ]
            );
          }}
          className="bg-tics-red/20 border border-tics-red/30 rounded-xl px-4 py-3 mx-2 mb-3"
        >
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-red text-[13px] text-center">
            {clearing ? 'Clearing…' : 'Clear all saved items'}
          </SafeText>
        </Pressable>
      )}

      {clearModal}

      <ScrollView
        contentContainerStyle={{ gap: 12, paddingHorizontal: 8, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        {filtered.map((item) => {
          const meta = TYPE_META[item.itemType] ?? TYPE_META.insight;
          const title = (item.data?.title as string) ?? item.itemId;
          const message = (item.data?.message as string) ?? '';
          const savedTime = item.savedAt?.toDate
            ? new Date(item.savedAt.toDate()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
            : 'Saved';

          return (
            <View
              key={item.savedId}
              style={{ borderRadius: 16, backgroundColor: `${meta.color}30`, padding: 16 }}
            >
              <View className="flex-row items-start gap-3">
                <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: `${meta.color}20`, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name={meta.icon as any} size={18} color={meta.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <View className="flex-row items-center justify-between mb-1">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: meta.color, fontSize: 10, letterSpacing: 0.8 }}>
                      {meta.label.toUpperCase()}
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: 'rgba(148,163,184,0.5)', fontSize: 10 }}>
                      {savedTime}
                    </SafeText>
                  </View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 14, lineHeight: 20 }}>
                    {title}
                  </SafeText>
                  {message ? (
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, lineHeight: 18, marginTop: 4 }} numberOfLines={2}>
                      {message}
                    </SafeText>
                  ) : null}
                  {item.tags?.length > 0 && (
                    <View className="flex-row flex-wrap gap-1 mt-3">
                      {item.tags.map((tag: string) => (
                        <View key={tag} style={{ borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.07)', paddingHorizontal: 8, paddingVertical: 3 }}>
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 10 }}>{tag}</SafeText>
                        </View>
                      ))}
                    </View>
                  )}
                  {item.itemType === 'recommendation' && (
                    <Pressable
                      onPress={() =>
                        startOperatorMatchForDestination(router, {
                          name: title,
                          country: (item.data?.country as string) ?? undefined,
                          destinationId: (item.data?.destinationId as string) ?? null,
                          category: (item.data?.category as string) ?? undefined,
                        })
                      }
                      style={{
                        marginTop: 10,
                        alignSelf: 'flex-start',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        borderRadius: 99,
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        backgroundColor: 'rgba(59,130,246,0.2)',
                        borderWidth: 1,
                        borderColor: 'rgba(59,130,246,0.35)',
                      }}
                    >
                      <Ionicons name="business-outline" size={12} color="#60A5FA" />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#bfdbfe', fontSize: 11 }}>
                        Find matching operators
                      </SafeText>
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          );
        })}

        {!filtered.length && (
          <View style={{ alignItems: 'center', paddingVertical: 60 }}>
            <Ionicons name="bookmark-outline" size={48} color="rgba(248,250,252,0.1)" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 16, marginTop: 16 }}>
              Nothing saved yet
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 13, marginTop: 8, textAlign: 'center', paddingHorizontal: 32, lineHeight: 20 }}>
              Tap the bookmark icon on any alert or recommendation to save it here.
            </SafeText>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
