import { useLocalSearchParams } from 'expo-router';
import TravelWrappedScreen from '@/src/screens/TravelWrappedScreen';

export default function TravelWrappedYearRoute() {
  const { year } = useLocalSearchParams<{ year?: string }>();
  const parsed = year ? Number(year) : undefined;
  return <TravelWrappedScreen initialYear={Number.isFinite(parsed) ? parsed : undefined} />;
}
