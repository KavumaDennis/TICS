import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import { useTripStore } from '@/src/store/tripStore';
// import { Text } from '@/src/components/responsive/Text';

export default function TripsPreferencesScreen() {
  const router = useRouter();
  const trips = useTripStore((s) => s.trips);

  return (

    <View className="flex-1 p-1">
    <View className="flex-row items-center bg-tics-amber/25 border border-tics-amber/10 rounded-full p-2 gap-2">
        <Pressable
          onPress={() => router.back()}
          style={{ height: 46, width: 46 }}
          className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full">
          <Ionicons name="chevron-back" size={22} color="#f8fafc" />
        </Pressable>
        <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">Trips & preferences</Text>
        <View className="w-10" />
      </View>

      <ScrollView className="mt-6" contentContainerClassName="gap-4 pb-28">
        <Card accent="blue" className="px-2 py-5">
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Trip library</Text>
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[13px] leading-5 text-slate-400">
            You have <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white">{trips.length}</Text> saved trip{trips.length === 1 ? '' : 's'}.
            Default monitoring uses your most recently active itinerary.
          </Text>
        </Card>

        <Card className="px-2 py-5">
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-slate-400">Preferred cabin</Text>
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[15px] text-white">Economy (default)</Text>
        </Card>

        <Card className="px-2 py-5">
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-slate-400">Airport buffer</Text>
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[15px] text-white">Standard · 3h international</Text>
          <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[12px] text-slate-500">Editable preferences sync from Firestore in a future release.</Text>
        </Card>
      </ScrollView>
    </View>

  );
}
