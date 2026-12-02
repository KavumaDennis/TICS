import { Ionicons } from '@expo/vector-icons';
import { Fragment } from 'react';
import { View } from 'react-native';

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
    <View className="flex-row items-center p-2 bg-tics-amber/30 border border-tics-amber/20 rounded-full">
      {steps.map((s, idx) => {
        const isDone = s.state === 'done';
        const isActive = s.state === 'active';

        const circleClasses = [
          'items-center justify-center rounded-full border',
          isDone
            ? 'border-tics-green/20 bg-tics-green/40'
            : isActive
              ? 'border-sky-400/20 bg-sky-400/40'
              : 'border-white/15 bg-white/5',
        ].join(' ');

        const iconColor = isDone
          ? '#22C55E'
          : isActive
            ? 'rgba(125,211,252,0.95)'
            : 'rgba(234,242,255,0.60)';

        return (
          <Fragment key={`${s.label}-${idx}`}>
            <View
              className={circleClasses}
              style={{ width: CIRCLE_SIZE, height: CIRCLE_SIZE }}
            >
              <Ionicons name={isDone ? 'checkmark' : s.icon} size={18} color={iconColor} />
            </View>

            {idx < steps.length - 1 ? (
              <View
                className={[
                  'flex-1 rounded-full',
                  isDone ? 'bg-tics-green/60' : 'bg-tics-amber/40',
                ].join(' ')}
                style={{
                  height: CONNECTOR_HEIGHT,
                  marginHorizontal: 6,
                }}
              />
            ) : null}
          </Fragment>
        );
      })}
    </View>
  );
}
