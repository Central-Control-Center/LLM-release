// One app state for all screens: the local store, account sync, the room runner
// and the optional link to the Mac.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import * as QuickCrypto from 'react-native-quick-crypto';
import { AppStore } from '../core/store';
import { SyncClient } from '../core/sync';
import { RoomRunner, type RunEvent } from '../core/rooms';
import * as Notifications from 'expo-notifications';
import { Answerer, shortPc, type Via } from '../core/answer';
import { SkillStore } from '../core/skills';
import { makeSyncCrypto, type CryptoLike } from '../core/crypto';
import { RemoteInbox, type Decided, type Decision, type Pc, type RemoteApproval } from '../core/remote';
import { Push } from './push';
import { MacClient, pair as pairMac, type FileDiff, type Inbox, type WaitingItem, type MacLink, type MacSession } from '../core/mac';
import { FileKV, secureSecrets } from './platform';

export type MacStatus = { state: 'none' | 'connected' | 'offline'; name?: string; checkedAt?: number; error?: string };

export type Typing = { name: string; where?: string; text?: string; via?: Via };

// 내 차례 from every computer: the paired Mac (same Wi-Fi) and, over the hub, all of the account's.
export type InboxApproval = Omit<RemoteApproval, 'pc'> & { pc: Pc; direct?: boolean };
export type AllInbox = { approvals: InboxApproval[]; waiting: (WaitingItem & { pc?: Pc })[]; tasks: Inbox['tasks'] };

type Ctx = {
  ready: boolean;
  store: AppStore;
  sync: SyncClient;
  runner: RoomRunner;
  skills: SkillStore; // 스킬 보관함, this phone only
  mac: MacClient | null;
  macStatus: MacStatus;
  macSessions: MacSession[] | null;
  inbox: AllInbox;
  approval: (id: string) => InboxApproval | null; // also one that was just answered
  decide: (id: string, d: Decision) => Promise<Decided>;
  diff: (id: string) => Promise<FileDiff[]>;
  push: Push;
  answerer: Answerer; // computer's subscription → API → wait
  setAutoApi: (v: boolean) => Promise<void>;
  typing: Record<string, Typing | null>; // roomId → who is answering, and what is written so far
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
    const skills = new SkillStore(kv);
    const answerer = new Answerer(sync);
    const remote = new RemoteInbox(sync, kv);
    return { kv, store, sync, skills, answerer, remote, runner: new RoomRunner(store, undefined, skills, answerer) };
  }, []);
  const [ready, setReady] = useState(false);
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [onboarded, setOnboardedState] = useState(true);
  const [link, setLink] = useState<MacLink | null>(null);
  const [macStatus, setMacStatus] = useState<MacStatus>({ state: 'none' });
  const [macSessions, setMacSessions] = useState<MacSession[] | null>(null);
  const [macInbox, setInbox] = useState<Inbox | null>(null);
  const answered = useRef(new Map<string, InboxApproval>()); // over the direct link, for the approval screen
  const [typing, setTyping] = useState<Record<string, Typing | null>>({});
  const push = useMemo(() => new Push(core.sync, core.kv, () => setVersion((v) => v + 1)), [core]);
  const mac = useMemo(() => (link ? new MacClient(link) : null), [link]);
  const foreground = useRef(true);

  useEffect(() => {
    (async () => {
      await core.store.load();
      await core.skills.load();
      await core.sync.load();
      await core.remote.load();
      await push.load();
      core.answerer.autoApi = (await core.kv.get('app.autoApi')) !== '0';
      setOnboardedState((await core.kv.get('app.onboarded')) === '1');
      const raw = await secureSecrets.get('mac.link');
      if (raw) setLink(JSON.parse(raw));
      setReady(true);
      if (core.sync.signedIn) core.sync.start();
      push.register();
    })();
    const offStore = core.store.onChange((type) => {
      bump();
      if (type === 'settings') core.runner.resumeWaiting().catch(() => {}); // a key was connected
    });
    let account = '';
    const offSync = core.sync.onStatus(() => {
      bump();
      const now = core.sync.info().deviceId || '';
      if (now === account) return;
      if (account && !now) core.remote.clear();
      account = now;
      push.register();
    });
    const offToken = Notifications.addPushTokenListener((t) => push.register(String(t.data))); // a new or late address
    const offRemote = core.remote.onChange(bump);
    const offLive = core.sync.onLive((type) => {
      if (type === 'message') return;
      bump();
      if (type === 'devices') core.runner.resumeWaiting().catch(() => {});
    });
    const offSkills = core.skills.onChange(bump);
    const offRun = core.runner.on((roomId: string, e: RunEvent) => {
      if (e.type === 'typing') setTyping((t) => ({ ...t, [roomId]: { name: e.name, where: e.where } }));
      if (e.type === 'partial') setTyping((t) => ({ ...t, [roomId]: { ...t[roomId], name: e.name, text: e.text, via: e.via } }));
      if (e.type === 'idle') {
        setTyping((t) => ({ ...t, [roomId]: null }));
        // It answered, so older questions still waiting can go now too.
        if (core.store.getRoom(roomId)?.messages.at(-1)?.author.type === 'agent') core.runner.resumeWaiting().catch(() => {});
      }
    });
    // Connected only while the app is on screen; the OS stops it in the background anyway.
    const sub = AppState.addEventListener('change', (st) => {
      foreground.current = st === 'active';
      if (st === 'active') {
        core.sync.start();
        push.register();
      } else core.sync.stop();
    });
    return () => {
      offToken.remove();
      offStore();
      offSync();
      offRemote();
      offLive();
      offSkills();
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

  // The same request can come both ways: the direct link wins while it works.
  const macPc: Pc = { id: 'mac', name: macStatus.name ? shortPc(macStatus.name) : '맥', online: macStatus.state === 'connected' };
  const direct = macStatus.state === 'connected' ? macInbox : null;
  const inbox = useMemo<AllInbox>(() => {
    const far = core.remote.inbox();
    const a = direct || macInbox || { approvals: [], waiting: [], tasks: [] };
    const here = <X extends { id: string }>(l: X[], id: string) => l.some((x) => x.id === id);
    const pending = a.approvals.filter((x) => (x.state || 'pending') === 'pending' && core.remote.approval(x.id)?.decidedAt == null);
    return {
      approvals: [...pending.map((x) => ({ ...x, pc: core.remote.approval(x.id)?.pc || macPc, direct: true })), ...far.approvals.filter((x) => !here(pending, x.id) && !answered.current.has(x.id))],
      waiting: [...a.waiting, ...far.waiting.filter((x) => !here(a.waiting, x.id))],
      tasks: [...a.tasks, ...far.tasks.filter((x) => !here(a.tasks, x.id))],
    };
  }, [macInbox, macStatus, version]);
  useEffect(() => {
    if (ready) push.tidy(inbox.approvals.length);
  }, [ready, inbox.approvals.length]);

  const value: Ctx = {
    ready,
    ...core,
    mac,
    macStatus,
    macSessions,
    inbox,
    push,
    approval(id) {
      const far = core.remote.approval(id);
      return answered.current.get(id) || (far?.decidedAt ? far : null) || inbox.approvals.find((a) => a.id === id) || far;
    },
    async decide(id, d) {
      if (!direct || !mac || (d !== 'revert' && !direct.approvals.some((a) => a.id === id)) || (d === 'revert' && !answered.current.has(id))) return core.remote.decide(id, d);
      const pc = core.remote.approval(id)?.pc || macPc;
      try {
        const a = await mac.decide(id, d);
        answered.current.set(id, { ...a, pc, direct: true });
        await refreshMac();
        return { ok: true, approval: a };
      } catch (err: any) {
        return err.offline ? core.remote.decide(id, d) : { ok: false, code: 'failed', message: err.message };
      }
    },
    diff: (id) => (direct && mac && !core.remote.approval(id)?.pc.online ? mac.diff(id) : core.remote.diff(id)),
    typing,
    version,
    onboarded,
    async setOnboarded(v) {
      await core.kv.set('app.onboarded', v ? '1' : '0');
      setOnboardedState(v);
    },
    async setAutoApi(v) {
      core.answerer.autoApi = v;
      await core.kv.set('app.autoApi', v ? '1' : '0');
      bump();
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

export { ago } from '../core/time';
