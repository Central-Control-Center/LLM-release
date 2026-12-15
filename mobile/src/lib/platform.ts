// Phone storage: plain app data as files in the app's private document folder,
// keys and tokens in the OS secret store (iOS Keychain / Android Keystore),
// readable only on this device and only while it's unlocked.
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import type { KV } from '../core/types';
import type { Secrets } from '../core/store';

const SECURE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

// "room:r_abc" → "room~r_abc.json" (keys only contain letters, digits, _ - : .)
const fileName = (key: string) => key.replace(/[^\w.-]/g, (c) => (c === ':' ? '~' : '_')) + '.json';
const keyName = (file: string) => file.replace(/\.json$/, '').replace(/~/g, ':');

export class FileKV implements KV {
  private dir: Directory;
  constructor(name = 'llmcc') {
    this.dir = new Directory(Paths.document, name);
    if (!this.dir.exists) this.dir.create({ intermediates: true });
  }
  private file(key: string) {
    return new File(this.dir, fileName(key));
  }
  async get(key: string) {
    const f = this.file(key);
    return f.exists ? f.text() : null;
  }
  async set(key: string, value: string) {
    const f = this.file(key);
    if (!f.exists) f.create({ overwrite: true });
    f.write(value);
  }
  async remove(key: string) {
    const f = this.file(key);
    if (f.exists) f.delete();
  }
  async keys(prefix: string) {
    return this.dir
      .list()
      .filter((e): e is File => e instanceof File)
      .map((f) => keyName(f.name))
      .filter((k) => k.startsWith(prefix));
  }
}

// SecureStore keys may only use letters, digits, "." "-" "_".
export const secureSecrets: Secrets = {
  async get(key) {
    return SecureStore.getItemAsync('llmcc.' + key, SECURE);
  },
  async set(key, value) {
    if (value) await SecureStore.setItemAsync('llmcc.' + key, value, SECURE);
    else await SecureStore.deleteItemAsync('llmcc.' + key, SECURE);
  },
};
