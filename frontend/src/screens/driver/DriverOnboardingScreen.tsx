/**
 * DriverOnboardingScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Allows an existing TICS user to create their in-app Driver Account from
 * Settings ("Want to be a Driver?"), enter vehicle/contact details, and
 * optionally link directly to a registered Tour Operator.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import DriverTabBar from '@/src/components/DriverTabBar';
import { SafeText } from '@/src/components/responsive/SafeText';
import { showAppAlert } from '@/src/components/AlertModal';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useDriverModeStore } from '@/src/store/driverModeStore';
import {
  fetchAvailableOperators,
  registerDriverAccount,
  type OperatorOption,
} from '@/src/services/DriverService';

export default function DriverOnboardingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const userDoc = useUserDocStore((s) => s.doc);
  const setMode = useDriverModeStore((s) => s.setMode);

  const [name, setName] = useState(userDoc?.driverProfile?.name || userDoc?.name || user?.name || '');
  const [phone, setPhone] = useState(userDoc?.driverProfile?.phone || userDoc?.phone || '');
  const [vehicle, setVehicle] = useState(userDoc?.driverProfile?.vehicle || '');
  const [plateNumber, setPlateNumber] = useState(userDoc?.driverProfile?.plateNumber || '');
  const [licenseNumber, setLicenseNumber] = useState(userDoc?.driverProfile?.licenseNumber || '');

  const [operators, setOperators] = useState<OperatorOption[]>([]);
  const [loadingOperators, setLoadingOperators] = useState(true);
  const [selectedOperator, setSelectedOperator] = useState<OperatorOption | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchAvailableOperators()
      .then((list) => {
        if (cancelled) return;
        setOperators(list);
        if (userDoc?.driverProfile?.operatorId) {
          const match = list.find((o) => o.id === userDoc.driverProfile?.operatorId);
          if (match) setSelectedOperator(match);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingOperators(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userDoc?.driverProfile?.operatorId]);

  const canSubmit =
    name.trim().length >= 2 &&
    phone.trim().length >= 7 &&
    vehicle.trim().length >= 2 &&
    plateNumber.trim().length >= 3 &&
    !submitting;

  const handleCreateDriverAccount = async () => {
    if (!canSubmit) {
      showAppAlert('Missing Details', 'Please fill in your name, phone, vehicle, and plate number.');
      return;
    }
    haptics.medium();
    setSubmitting(true);
    try {
      await registerDriverAccount({
        name: name.trim(),
        phone: phone.trim(),
        vehicle: vehicle.trim(),
        plateNumber: plateNumber.trim().toUpperCase(),
        licenseNumber: licenseNumber.trim() || undefined,
        operatorId: selectedOperator?.id ?? null,
        operatorName: selectedOperator?.name ?? null,
      });
      setMode('driver');
      toast.success('Driver account ready! Welcome to Driver Mode.');
      router.replace('/driver' as any);
    } catch (e: any) {
      showAppAlert('Could not create driver account', e?.message || 'Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyle = {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderWidth: 1,
    borderColor: 'rgba(30,86,205,0.45)',
    color: '#f8fafc',
    fontSize: 14,
    fontFamily: 'ShareTech_400Regular',
  } as const;

  return (
    <ScreenBackground variant="blue">
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className='p-1' style={{ flex: 1}}>
          {/* Header */}
          <View className="flex-row items-center gap-3 rounded-full border border-tics-amber/10 bg-tics-amber/25 p-2">
            <Pressable
              onPress={() => {
                haptics.light();
                if (router.canGoBack()) {
                  router.back();
                } else {
                  router.replace('/driver' as any);
                }
              }}
              style={{ width: 46, height: 46 }}
              className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35"
            >
              <Ionicons name="chevron-back" size={22} color="#f8fafc" />
            </Pressable>
            <View className="flex-1">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">
                {userDoc?.isDriver ? 'Driver Profile & Vehicle' : 'Become a TICS Driver'}
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-300">
                Receive pickups, share GPS & chat in-app
              </SafeText>
            </View>
          </View>

          <ScrollView
            className="mt-4"
            contentContainerStyle={{ gap: 14, paddingBottom: insets.bottom + 10 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Driver Identity & Vehicle */}
            <Card className="px-1">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-xl text-tics-amber">
                Driver & Vehicle details
              </SafeText>

              <View className="mt-4 gap-3.5">
                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mb-1.5 text-[11px] text-slate-300">
                    FULL NAME *
                  </SafeText>
                  <TextInput
                    style={inputStyle}
                    placeholder="e.g. Samuel Kato"
                    placeholderTextColor="#64748b"
                    value={name}
                    onChangeText={setName}
                  />
                </View>

                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mb-1.5 text-[11px] text-slate-300">
                    PHONE NUMBER (CALL / WHATSAPP) *
                  </SafeText>
                  <TextInput
                    style={inputStyle}
                    placeholder="+256 7xx xxx xxx"
                    placeholderTextColor="#64748b"
                    keyboardType="phone-pad"
                    value={phone}
                    onChangeText={setPhone}
                  />
                </View>

                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mb-1.5 text-[11px] text-slate-300">
                    VEHICLE MODEL & COLOR *
                  </SafeText>
                  <TextInput
                    style={inputStyle}
                    placeholder="e.g. White Toyota Land Cruiser"
                    placeholderTextColor="#64748b"
                    value={vehicle}
                    onChangeText={setVehicle}
                  />
                </View>

                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mb-1.5 text-[11px] text-slate-300">
                    LICENSE PLATE NUMBER *
                  </SafeText>
                  <TextInput
                    style={inputStyle}
                    placeholder="e.g. UBK 123A"
                    placeholderTextColor="#64748b"
                    autoCapitalize="characters"
                    value={plateNumber}
                    onChangeText={setPlateNumber}
                  />
                </View>

                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mb-1.5 text-[11px] text-slate-300">
                    DRIVER LICENSE / PERMIT NO. (OPTIONAL)
                  </SafeText>
                  <TextInput
                    style={inputStyle}
                    placeholder="e.g. DL-904821"
                    placeholderTextColor="#64748b"
                    value={licenseNumber}
                    onChangeText={setLicenseNumber}
                  />
                </View>
              </View>
            </Card>

            {/* Operator Selection */}
            <Card className="px-1">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-xl text-tics-amber">
                Link to a tour operator (Optional)
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1.5 text-[12px] leading-5 text-slate-400">
                Select your operator so you appear in their fleet right away, or register independently and link later by email.
              </SafeText>

              <View className="mt-3 gap-2">
                <Pressable
                  onPress={() => {
                    haptics.selection();
                    setSelectedOperator(null);
                  }}
                  className={`flex-row items-center justify-between rounded-full border px-4 py-4 ${
                    !selectedOperator
                      ? 'border-tics-amber/20 bg-tics-amber/35'
                      : 'border-white/10 bg-white/[0.04]'
                  }`}
                >
                  <View className="flex-1 pr-2">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-white">
                      Independent Driver (Link Later)
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                      Operators can link you using your account email
                    </SafeText>
                  </View>
                  <Ionicons
                    name={!selectedOperator ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                    color={!selectedOperator ? '#60A5FA' : '#64748b'}
                  />
                </Pressable>

                {loadingOperators ? (
                  <View className="items-center py-4">
                    <ActivityIndicator size="small" color="#60A5FA" />
                  </View>
                ) : (
                  operators.map((op) => {
                    const active = selectedOperator?.id === op.id;
                    return (
                      <Pressable
                        key={op.id}
                        onPress={() => {
                          haptics.selection();
                          setSelectedOperator(op);
                        }}
                        className={`flex-row items-center justify-between rounded-full border px-4 py-4 ${
                          active
                            ? 'border-tics-amber/20 bg-tics-amber/35'
                            : 'border-white/10 bg-white/[0.04]'
                        }`}
                      >
                        <View className="flex-1 pr-2">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-white">
                            {op.name}
                          </SafeText>
                          {op.location ? (
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                              {op.location}
                            </SafeText>
                          ) : null}
                        </View>
                        <Ionicons
                          name={active ? 'checkmark-circle' : 'ellipse-outline'}
                          size={20}
                          color={active ? '#60A5FA' : '#64748b'}
                        />
                      </Pressable>
                    );
                  })
                )}
              </View>
            </Card>

            {/* Submit CTA */}
            <Pressable
              onPress={handleCreateDriverAccount}
              disabled={!canSubmit}
              className={`flex-row items-center justify-center gap-2 bg-tics-amber/35 border border-tics-amber/20 rounded-full py-6 `}
            >
              {submitting ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="car-sport" size={18} color="#fff" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[15px] text-white">
                    {userDoc?.isDriver ? 'Save Driver Profile' : 'Create Driver Account'}
                  </SafeText>
                </>
              )}
            </Pressable>
          </ScrollView>
          {userDoc?.isDriver ? <DriverTabBar /> : null}
        </View>
      </KeyboardAvoidingView>
    </ScreenBackground>
  );
}
