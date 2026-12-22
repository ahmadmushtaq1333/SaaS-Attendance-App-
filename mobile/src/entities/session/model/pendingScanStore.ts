import { create } from 'zustand';

export interface PendingNativeScan {
  tokenUuid: string;
  source: 'native_camera';
  receivedAt: number;
}

interface PendingScanState {
  pendingScan: PendingNativeScan | null;
  setPendingScan: (tokenUuid: string) => void;
  consumePendingScan: () => PendingNativeScan | null;
  clearPendingScan: () => void;
}

export const usePendingScanStore = create<PendingScanState>((set, get) => ({
  pendingScan: null,
  setPendingScan: (tokenUuid: string) =>
    set({
      pendingScan: {
        tokenUuid,
        source: 'native_camera',
        receivedAt: Date.now(),
      },
    }),
  consumePendingScan: () => {
    const current = get().pendingScan;
    if (current) {
      set({ pendingScan: null });
    }
    return current;
  },
  clearPendingScan: () => set({ pendingScan: null }),
}));
