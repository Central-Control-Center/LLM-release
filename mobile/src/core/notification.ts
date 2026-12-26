// What the hub put into a notification (relay-worker/push.js), read back when it is tapped.
export type PushPayload = { kind?: string; ref?: string; from?: string };

// Apple: `body` { kind, ref, from }. Google: `data` { kind, ref, sender }, because `from` is
// Google's own name: tapped with the app closed, `data` also has Google's fields, and `from`
// in there is the Firebase project's number, not the computer.
export function readPush(data: any, trigger?: any): PushPayload | null {
  let p = data?.kind ? data : (trigger?.payload?.body ?? trigger?.remoteMessage?.data);
  if (typeof p === 'string') {
    try {
      p = JSON.parse(p);
    } catch {
      return null;
    }
  }
  return p?.kind ? { kind: p.kind, ref: p.ref, from: p.sender ?? p.from } : null;
}
