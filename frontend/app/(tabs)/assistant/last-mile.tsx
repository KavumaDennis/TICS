import { Redirect } from 'expo-router';

import { useTripStore } from '@/src/store/tripStore';

export default function LastMileRoute() {
  const tripId = useTripStore((s) => s.trips[0]?.id ?? null);
  if (!tripId) return <Redirect href={'/operator/describe-trip?service=transport' as any} />;
  return <Redirect href={({ pathname: `/last-mile/${tripId}` } as any)} />;
}
