import { Ionicons } from '@expo/vector-icons';
import { Fragment } from 'react';
import { View } from 'react-native';
import { SafeText } from '@/src/components/responsive/SafeText';

type Step = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  state: 'done' | 'active' | 'todo';
};

export type ProgressTrackerProps = {
  steps: Step[];
};

const CIRCLE_SIZE = 48;
const CONNECTOR_HEIGHT = 4;

export default function ProgressTracker({ steps }: ProgressTrackerProps) {
  return (
    <View className="flex-row items-start px-2 py-3">
      {steps.map((s, idx) => {
        const isDone = s.state === 'done';
        const isActive = s.state === 'active';

        const circleClasses = [
          'items-center justify-center rounded-full border',
          isDone
            ? 'border-tics-green bg-tics-green/20'
            : isActive
              ? 'border-sky-400/60 bg-sky-400/15'
              : 'border-white/15 bg-white/5',
        ].join(' ');

        const iconColor = isDone
          ? '#22C55E'
          : isActive
            ? 'rgba(125,211,252,0.95)'
            : 'rgba(234,242,255,0.60)';

        const labelClasses = [
          'text-[11px] font-sharetech',
          isDone
            ? 'text-tics-green'
            : isActive
              ? 'text-sky-300'
              : 'text-tics-muted',
        ].join(' ');

        return (
          <Fragment key={`${s.label}-${idx}`}>
            <View className="items-center" style={{ width: 64 }}>
              <View
                className={circleClasses}
                style={{ width: CIRCLE_SIZE, height: CIRCLE_SIZE }}
              >
                <Ionicons name={isDone ? 'checkmark' : s.icon} size={18} color={iconColor} />
              </View>
              <SafeText
                className={labelClasses}
                style={{ marginTop: 6, width: 72, textAlign: 'center', letterSpacing: 0.4 }}
              >
                {s.label}
              </SafeText>
            </View>

            {idx < steps.length - 1 ? (
              <View
                className={[
                  'flex-1 rounded-full',
                  isDone ? 'bg-tics-green/60' : 'bg-white/10',
                ].join(' ')}
                style={{
                  height: CONNECTOR_HEIGHT,
                  marginTop: CIRCLE_SIZE / 2 - CONNECTOR_HEIGHT / 2,
                  marginHorizontal: 2,
                }}
              />
            ) : null}
          </Fragment>
        );
      })}
    </View>
  );
}
