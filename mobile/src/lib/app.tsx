// One app state for all screens: the local store, account sync, the room runner
// and the optional link to the Mac.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import * as QuickCrypto from 'react-native-quick-crypto';
import { AppStore } from '../core/store';
import { SyncClient } from '../core/sync';
import { RoomRunner, type RunEvent } from '../core/rooms';
import { makeSyncCrypto, type CryptoLike } from '../core/crypto';
import { MacClient, pair as pairMac, type Inbox, type MacLink, type MacSession } from '../core/mac';
import { FileKV, secureSecrets } from './platform';

export type MacStatus = { state: 'none' | 'connected' | 'offline'; name?: string; checkedAt?: number; error?: string };

type Ctx = {
  ready: boolean;
  store: AppStore;
  sync: SyncClient;
  runner: RoomRunner;
  mac: MacClient | null;
  macStatus: MacStatus;
  macSessions: MacSession[] | null;
  inbox: Inbox | null;
  typing: Record<string, string | null>; // roomId → who is answering
  version: number; // bumps on any change, so screens re-render
  onboarded: boolean;
  setOnboarded: (v: boolean) => Promise<void>;
  pair: (address: string, code: string) => Promise<void>;
  unpair: () => Promise<void>;
  refreshMac: () => Promise<void>;
};

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider missing');
  return c;
};

const POLL_MS = 5000;

export function AppProvider({ children }: { children: ReactNode }) {
  const core = useMemo(() => {
    const kv = new FileKV();
    const store = new AppStore(kv, secureSecrets);
    const C = QuickCrypto as unknown as CryptoLike;
    const sync = new SyncClient({
      store,
      kv,
      secrets: secureSecrets,
      crypto: makeSyncCrypto(C),
      randomBytes: (n) => new Uint8Array(C.randomBytes(n)),
      deviceName: Device.modelName || (Platform.OS === 'ios' ? 'iPhone' : 'Android'),
    });
    return { kv, store, sync, runner: new RoomRunner(store) };
  }, []);
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [onboarded, setOnboardedState] = useState(true);
  const [link, setLink] = useState<MacLink | null>(null);
  const [macStatus, setMacStatus] = useState<MacStatus>({ state: 'none' });
  const [macSessions, setMacSessions] = useState<MacSession[] | null>(null);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [typing, setTyping] = useState<Record<string, string | null>>({});
  const mac = useMemo(() => (link ? new MacClient(link) : null), [link]);
  const foreground = useRef(true);

  useEffect(() => {
    (async () => {
      await core.store.load();
      await core.sync.load();
      setOnboardedState((await core.kv.get('app.onboarded')) === '1');
      const raw = await secureSecrets.get('mac.link');
      if (raw) setLink(JSON.parse(raw));
      setReady(true);
      if (core.sync.signedIn) core.sync.start();
    })();
    const offStore = core.store.onChange(bump);
    const offSync = core.sync.onStatus(bump);
    const offRun = core.runner.on((roomId: string, e: RunEvent) => {
      if (e.type === 'typing') setTyping((t) => ({ ...t, [roomId]: e.name }));
      if (e.type === 'idle') setTyping((t) => ({ ...t, [roomId]: null }));
    });
    // Long-poll only while the app is on screen; the OS stops it in the background anyway.
    const sub = AppState.addEventListener('change', (st) => {
      foreground.current = st === 'active';
      if (st === 'active') core.sync.start();
      else core.sync.stop();
    });
    return () => {
      offStore();
      offSync();
      offRun();
      sub.remove();
      core.sync.stop();
    };
  }, [core]);

  const refreshMac = async () => {
    if (!mac) {
      setMacStatus({ state: 'none' });
      return;
    }
    try {
      const [sessions, box] = await Promise.all([mac.sessions(), mac.inbox()]);
      setMacSessions(sessions);
      setInbox(box);
      setMacStatus({ state: 'connected', name: mac.link.name, checkedAt: Date.now() });
    } catch (err: any) {
      if (err.status === 401) {
        // The Mac cut this phone off ("연결된 휴대폰 모두 끊기"): pair again.
        await secureSecrets.set('mac.link', null);
        setLink(null);
        setMacStatus({ state: 'none', error: '맥에서 연결을 끊었어요. 다시 연결해 주세요' });
        return;
      }
      setMacStatus((s) => ({ state: 'offline', name: mac.link.name, checkedAt: s.checkedAt, error: err.message }));
    }
  };

  useEffect(() => {
    refreshMac();
    if (!mac) return;
    const t = setInterval(() => foreground.current && refreshMac(), POLL_MS);
    return () => clearInterval(t);
  }, [mac]);

  const value: Ctx = {
    ready,
    ...core,
    mac,
    macStatus,
    macSessions,
    inbox,
    typing,
    version,
    onboarded,
    async setOnboarded(v) {
      await core.kv.set('app.onboarded', v ? '1' : '0');
      setOnboardedState(v);
    },
    async pair(address, code) {
      const l = await pairMac(address, code);
      await secureSecrets.set('mac.link', JSON.stringify(l));
      setLink(l);
    },
    async unpair() {
      await secureSecrets.set('mac.link', null);
      setLink(null);
      setMacSessions(null);
      setInbox(null);
    },
    refreshMac,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

// "방금", "3분 전", "어제", "12월 9일"
export function ago(iso?: string) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  const d = Date.now() - t;
  if (!isFinite(d)) return '';
  if (d < 60_000) return '방금';
  if (d < 3600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86400_000) return `${Math.floor(d / 3600_000)}시간 전`;
  if (d < 2 * 86400_000) return '어제';
  const dt = new Date(t);
  return `${dt.getMonth() + 1}월 ${dt.getDate()}일`;
}
