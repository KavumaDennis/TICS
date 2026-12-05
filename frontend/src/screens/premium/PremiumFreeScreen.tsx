import { useRouter } from 'expo-router';
import PremiumShell from '@/src/screens/premium/PremiumShell';

export default function PremiumFreeScreen() {
  const router = useRouter();
  return (
    <PremiumShell
      showBack
      title="Open Ecosystem Access"
      subtitle="Every TICS tool — recovery desk, live share links, travel passport, and AI concierge — is accessible to all users. Upgrade to TICS Pro anytime for 0% escrow booking fees."
      primaryLabel="View Pro Hub"
      onPrimary={() => router.push('/premium/benefits' as any)}
    />
  );
}
