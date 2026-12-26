// Notifications on this phone (Figma v0.3.0 M23). The phone gives its Apple / Google address to
// our own hub, which sends to Apple and Google directly: no Expo push service. They carry only
// what kind of thing it is; where a tap leads is sealed for this account (docs/hub-protocol.md).
import { Linking, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { readPush } from '../core/notification';
import type { SyncClient } from '../core/sync';
import type { KV } from '../core/types';

export type PushKind = 'approval' | 'waiting' | 'done';
export type PushPrefs = { on: boolean; asked: boolean; kinds: Record<PushKind, boolean>; quiet: boolean };
export type PushState = PushPrefs & { blocked: boolean; problem: '' | 'hub' | 'app' };

const KEY = 'app.push';
export const QUIET = { from: '23:00', to: '08:00' };
const TOKEN_WAIT_MS = 10000;
const DEFAULTS: PushPrefs = { on: false, asked: false, kinds: { approval: true, waiting: true, done: true }, quiet: false };

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });

export class Push {
  state: PushState = { ...DEFAULTS, blocked: false, problem: '' };
  private sync: SyncClient;
  private kv: KV;
  private onChange: () => void;
  private sent = ''; // what the hub knows, so it isn't told again for nothing

  constructor(sync: SyncClient, kv: KV, onChange: () => void) {
    this.sync = sync;
    this.kv = kv;
    this.onChange = onChange;
  }
  private set(p: Partial<PushState>) {
    this.state = { ...this.state, ...p };
    this.onChange();
  }
  async load() {
    try {
      const saved = JSON.parse((await this.kv.get(KEY)) || '{}');
      this.state = { ...this.state, ...saved, kinds: { ...DEFAULTS.kinds, ...saved.kinds } };
    } catch {}
  }
  private async save(p: Partial<PushPrefs>) {
    this.set(p);
    const { on, asked, kinds, quiet } = this.state;
    await this.kv.set(KEY, JSON.stringify({ on, asked, kinds, quiet }));
  }

  // "알림 켜기": the phone's own question comes now, not when the app first opens.
  async turnOn() {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('turn', { name: '내 차례', importance: Notifications.AndroidImportance.HIGH });
    }
    let p = await Notifications.getPermissionsAsync();
    if (!allowed(p) && p.canAskAgain) p = await Notifications.requestPermissionsAsync();
    const ok = allowed(p);
    await this.save({ asked: true, on: ok });
    this.set({ blocked: !ok });
    this.register(); // Apple's address can take long: the switch doesn't wait for it
  }
  async turnOff() {
    await this.save({ on: false, asked: true });
    this.register();
  }
  later() {
    return this.save({ asked: true });
  }
  async setKind(k: PushKind, v: boolean) {
    await this.save({ kinds: { ...this.state.kinds, [k]: v } });
    await this.register();
  }
  async setQuiet(quiet: boolean) {
    await this.save({ quiet });
    await this.register();
  }
  openSettings() {
    return Linking.openSettings();
  }

  // App opened, signed in, a setting changed, or a new address from Apple / Google.
  // address: given when it just came by itself. Asking for it here would make it come again.
  async register(address?: string) {
    if (!this.sync.signedIn) {
      this.sent = '';
      return;
    }
    const me = this.sync.info().deviceId;
    try {
      const p = await Notifications.getPermissionsAsync();
      const ok = allowed(p);
      // Turned off in the phone's settings after it was on here, or back on.
      if (this.state.blocked !== (!ok && !p.canAskAgain)) this.set({ blocked: !ok && !p.canAskAgain });
      if (!this.state.on || !ok) {
        if (!this.state.asked || this.sent === `${me}|off`) return;
        await this.sync.setPush(null);
        this.sent = `${me}|off`;
        return;
      }
      let token: string;
      try {
        // Without a network (or on some simulators) the answer never comes. If it comes late,
        // the listener in app.tsx registers again.
        const got = address ? { data: address } : await Promise.race([Notifications.getDevicePushTokenAsync(), new Promise<null>((r) => setTimeout(r, TOKEN_WAIT_MS, null))]);
        if (!this.state.on) return; // turned off meanwhile
        if (!got) return this.set({ problem: 'hub' });
        token = String(got.data);
      } catch {
        return this.set({ problem: 'app' }); // simulator without push, or built without Google's settings file
      }
      const kinds = (Object.keys(this.state.kinds) as PushKind[]).filter((k) => this.state.kinds[k]);
      const quiet = this.state.quiet ? { ...QUIET, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : null;
      const body = { platform: Platform.OS === 'ios' ? ('ios' as const) : ('android' as const), token, kinds, quiet };
      const key = `${me}|${JSON.stringify(body)}`;
      if (this.sent === key) return;
      const ready = await this.sync.setPush(body);
      if (ready) this.sent = key; // else ask again next time: the hub may be ready then
      this.set({ problem: ready ? '' : 'hub' });
    } catch {
      // offline: the next time the app opens
    }
  }

  // Nothing left to approve: its notifications go too, also when it was answered elsewhere.
  async tidy(approvals: number) {
    if (approvals || !this.state.on) return;
    for (const n of await Notifications.getPresentedNotificationsAsync().catch(() => [])) {
      if (payload(n)?.kind === 'approval') Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {});
    }
  }
}

function allowed(p: Notifications.NotificationPermissionsStatus) {
  const ios = p.ios?.status;
  return p.granted || ios === Notifications.IosAuthorizationStatus.AUTHORIZED || ios === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export const payload = (n: Notifications.Notification) => readPush(n.request.content.data, n.request.trigger);
