import { NativeModules, Platform } from 'react-native';

export type LiveJourneyStatusTone =
  | 'on_time'
  | 'delayed'
  | 'boarding'
  | 'airborne'
  | 'at_risk'
  | 'idle';

export interface LiveJourneySnapshot {
  hasActiveTrip: boolean;
  tripId: string | null;
  title: string;
  fromCode: string;
  fromCity: string;
  toCode: string;
  toCity: string;
  flightNumber: string;
  airline: string;
  statusLabel: string;
  statusTone: LiveJourneyStatusTone;
  gate: string;
  terminal: string;
  departureLabel: string;
  weatherTemp: string;
  weatherSummary: string;
  alertCount: number;
  topAlertTitle: string | null;
  lastMileLabel: string;
  progressPercent: number;
  deepLink: string;
  updatedAtLabel: string;
}

type TicsWidgetNativeModule = {
  updateWidgetData?: (jsonPayload: string) => Promise<boolean>;
  clearWidgetData?: () => Promise<boolean>;
  canPinWidget?: () => Promise<boolean>;
  requestPinWidget?: () => Promise<boolean>;
};

function getNativeModule(): TicsWidgetNativeModule | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as Record<string, any>)?.TicsWidgetModule as
    | TicsWidgetNativeModule
    | undefined;
  return mod ?? null;
}

export const WidgetBridge = {
  isAvailable(): boolean {
    return getNativeModule() !== null;
  },

  async update(snapshot: LiveJourneySnapshot): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod?.updateWidgetData) return false;
    try {
      return await mod.updateWidgetData(JSON.stringify(snapshot));
    } catch {
      return false;
    }
  },

  async clear(): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod?.clearWidgetData) return false;
    try {
      return await mod.clearWidgetData();
    } catch {
      return false;
    }
  },

  async canPin(): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod?.canPinWidget) return false;
    try {
      return await mod.canPinWidget();
    } catch {
      return false;
    }
  },

  async requestPin(): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod?.requestPinWidget) return false;
    try {
      return await mod.requestPinWidget();
    } catch {
      return false;
    }
  },
};
