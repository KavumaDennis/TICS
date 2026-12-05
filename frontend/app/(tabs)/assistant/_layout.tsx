import { View } from 'react-native';
import { Stack } from 'expo-router';
import AppBackgroundLayer from '@/src/components/AppBackgroundLayer';

const renderScreenLayout = ({ children }: { children: React.ReactElement }) => (
  <View style={{ flex: 1 }}>
    <AppBackgroundLayer />
    {children}
  </View>
);

export default function AssistantLayout() {
  return (
    <Stack
      screenLayout={renderScreenLayout}
      screenOptions={{
        headerShown: false,
        animation: 'none',
        contentStyle: { backgroundColor: 'transparent' },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="last-mile" />
    </Stack>
  );
}
