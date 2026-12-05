import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import PremiumShell from '@/src/screens/premium/PremiumShell';
import { SafeText } from '@/src/components/responsive/SafeText';
import { showAppAlert } from '@/src/components/AlertModal';
import { activateTicsPro } from '@/src/services/EcosystemService';
import { PRO_PLANS, type ProPlanId } from '@/src/utils/proStatus';

const PLAN_ORDER: ProPlanId[] = ['trial', 'monthly', 'annual'];

export default function ChoosePlanScreen() {
  const router = useRouter();
  const [selectedPlan, setSelectedPlan] = useState<ProPlanId>('monthly');
  const [activating, setActivating] = useState(false);

  const planCfg = PRO_PLANS[selectedPlan];

  const handleContinue = async () => {
    if (selectedPlan === 'trial') {
      setActivating(true);
      try {
        const res = await activateTicsPro({ plan: 'trial', method: 'in_app' });
        router.replace({
          pathname: '/premium/success' as any,
          params: { plan: 'trial', expiresAt: res.expiresAt },
        });
      } catch (err: any) {
        showAppAlert('TICS Pro', err?.message || 'Could not start trial right now.');
      } finally {
        setActivating(false);
      }
      return;
    }

    router.push({
      pathname: '/premium/payment' as any,
      params: { plan: selectedPlan },
    });
  };

  return (
    <PremiumShell
      showBack
      title="Choose Your Plan"
      subtitle="All TICS travel tools remain accessible to every user. Pick a Pro plan to waive the 5% escrow service fee."
      primaryLabel={
        activating
          ? 'Activating…'
          : selectedPlan === 'trial'
            ? 'Start 14-Day Free Trial'
            : `Continue · ${planCfg.priceLabel} ${planCfg.cadenceLabel}`
      }
      primaryLoading={activating}
      onPrimary={() => void handleContinue()}
    >
      <View className="gap-3">
        {PLAN_ORDER.map((id) => {
          const item = PRO_PLANS[id];
          const active = selectedPlan === id;
          return (
            <Pressable
              key={item.id}
              onPress={() => setSelectedPlan(item.id)}
              style={{
                borderColor: active ? 'rgba(96,165,250,0.65)' : 'rgba(255,255,255,0.12)',
                backgroundColor: active ? 'rgba(30,86,205,0.28)' : 'rgba(255,255,255,0.05)',
              }}
              className="rounded-3xl border px-4 py-4 active:opacity-85"
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2">
                  <Ionicons
                    name={active ? 'radio-button-on' : 'radio-button-off'}
                    size={18}
                    color={active ? '#60A5FA' : '#94A3B8'}
                  />
                  <SafeText
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-[15px] text-tics-text"
                  >
                    {item.name}
                  </SafeText>
                  {item.badge ? (
                    <View className="rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-0.5">
                      <SafeText
                        style={{ fontFamily: 'ShareTech_400Regular' }}
                        className="text-[10px] text-emerald-300"
                      >
                        {item.badge}
                      </SafeText>
                    </View>
                  ) : null}
                </View>

                <View className="items-end">
                  <SafeText
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-[17px] text-white"
                  >
                    {item.priceLabel}
                  </SafeText>
                  <SafeText
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-[10px] text-tics-muted"
                  >
                    {item.cadenceLabel}
                  </SafeText>
                </View>
              </View>

              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="mt-2 pl-6 text-[11px] leading-4 text-tics-muted"
              >
                {item.description}
              </SafeText>
            </Pressable>
          );
        })}
      </View>
    </PremiumShell>
  );
}
