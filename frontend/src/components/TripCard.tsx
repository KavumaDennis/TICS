import { Pressable, Text, View } from 'react-native';
import Fontisto from '@expo/vector-icons/Fontisto';
import Octicons from '@expo/vector-icons/Octicons';

import type { Trip } from '@/src/store/tripStore';
import Card from '@/src/components/Card';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import { SafeText } from '@/src/components/responsive/SafeText';
import { getStopSummaryBadge } from '@/src/utils/flightConnections';

export default function TripCard({ trip, onPress }: { trip: Trip; onPress: () => void }) {
  const { statusInfo, label, isCompleted, isCancelled } = useTripStatus(trip);
  const stopBadge = getStopSummaryBadge(trip);

  const isCompletedOrCancelled = isCompleted || isCancelled;

  return (
    <Pressable onPress={onPress} className="active:opacity-85">
      <Card
        accent="blue"
        className={`flex-row items-center justify-between p-4 rounded-4xl bg-tics-amber/25 border border-tics-amber/10
          }`}
      >
        <View className='flex-row flex-1 min-w-0 items-center gap-5'>
          <View className={`py-3 px-3 rounded-full ${isCompletedOrCancelled ? 'bg-tics-navy/30' : 'bg-tics-amber/35 border border-tics-amber/20'}`}>
            <Fontisto name="plane" size={24} color={isCompletedOrCancelled ? '#64748B' : 'rgba(226,232,240,0.72)'} />
          </View>
          <View>
            <View className="flex-row items-center">
              <SafeText
                numberOfLines={2}
                ellipsizeMode="tail"
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className={`text-[16px] flex-shrink ${isCompletedOrCancelled ? 'text-tics-muted' : 'text-tics-text'}`}>{trip.title}</SafeText>
            </View>
            <View className='flex-row items-center gap-1 mt-1'>
              <SafeText style={{
                fontFamily: 'ShareTech_400Regular',
              }} className="text-tics-muted text-[12px] mx-1">
                {new Date(trip.departureTime).toLocaleString([], { dateStyle: 'medium' })}
              </SafeText>
              <Octicons name="dash" size={15} color="white" />
              <SafeText style={{
                fontFamily: 'ShareTech_400Regular',
              }} className="text-tics-muted text-[12px]">
                {new Date(trip.arrivalTime).toLocaleString([], { dateStyle: 'medium' })}
              </SafeText>
            </View>
            <View className="flex-row items-center flex-wrap gap-2 mt-2">
              {trip.flightNumber ? (
                <SafeText
                  style={{
                    fontFamily: 'ShareTech_400Regular',
                  }} className={`text-[12px] ${isCompletedOrCancelled ? 'text-tics-muted/60' : 'text-tics-muted'}`}
                >
                  {trip.flightNumber}
                </SafeText>
              ) : null}
              {stopBadge ? (
                <View className="rounded-full bg-tics-purple/20 border border-tics-purple/40 px-2 py-0.5">
                  <SafeText
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-tics-purple text-[10px]"
                  >
                    {stopBadge}
                  </SafeText>
                </View>
              ) : null}
            </View>
          </View>
        </View>
        <View style={{ backgroundColor: statusInfo.bgColor }} className="p-1 px-2 rounded-full border border-tics-amber/10">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: statusInfo.color, fontSize: 11 }}>{statusInfo.label}</SafeText>
        </View>
      </Card>
    </Pressable>
  );
}
