import { create } from 'zustand';

export type AppMode = 'traveler' | 'driver';

interface DriverModeState {
  mode: AppMode;
  online: boolean;
  setMode: (mode: AppMode) => void;
  setOnline: (online: boolean) => void;
}

export const useDriverModeStore = create<DriverModeState>((set) => ({
  mode: 'traveler',
  online: true,
  setMode: (mode) => set({ mode }),
  setOnline: (online) => set({ online }),
}));
