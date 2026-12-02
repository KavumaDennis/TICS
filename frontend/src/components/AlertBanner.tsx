import { View, StyleSheet } from 'react-native';

import { colors } from '@/src/constants/theme';
import { SafeText } from '@/src/components/responsive/SafeText';
import { MaskReveal } from '@/src/components/ui/MaskReveal';

export default function AlertBanner({ message }: { message: string }) {
  return (
    <MaskReveal direction="down" distance={18} triggerKey={message}>
      <View style={styles.root}>
        <SafeText style={styles.title}>Alert</SafeText>
        <SafeText style={styles.message}>{message}</SafeText>
      </View>
    </MaskReveal>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: 'rgba(255, 94, 118, 0.15)',
    borderColor: 'rgba(255, 94, 118, 0.35)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  title: { color: colors.danger, fontWeight: '700', marginBottom: 4 },
  message: { color: colors.text },
});
