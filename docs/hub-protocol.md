# Hub protocol: live link (v1)

The central hub (`relay-worker/hub.js`, Cloudflare Workers) does two things for every customer account:

1. **Sync**: the same HTTP API as the self-hosted relay, see [sync-protocol.md](sync-protocol.md).
2. **Live link**: one WebSocket per device, so a phone sees which computers are on and can ask the AI signed in on them. This file.

A client knows a server has the live link when `GET /v1/health` answers `live: 1`. A self-hosted relay (`npm run relay`) has none; the app then works with sync only.

Code: `relay-worker/hub.js` (hub), `src/sync/live.js` + `src/hubAnswer.js` (computer), `mobile/src/core/live.ts` + `answer.ts` (phone).

## What the hub can and cannot see

| sees | never sees |
|---|---|
| username, device names, role (`computer` / `phone`) | password, account key |
| whether a device is connected, since when | rooms, questions, answers |
| message sizes and times, which device sent to which | API keys, which AIs a computer has and their state |
| a phone's Apple / Google notification address, the kind (`approval`, `waiting`, …) and number of things waiting | what is waiting: room, AI and file names |

Claude, ChatGPT and other subscription sign-ins stay in the official CLI on the customer's computer. Nothing in this protocol carries them, and no message type may be added that does.

Each account is one Durable Object with its own SQLite database. Tokens are `h_<object id>_<secret>`, so a request can only reach the object it was issued by.

## Connecting

`GET wss://<hub>/v1/live?a=<object id from the token>`, then as the first message within 10 s:

```json
{ "type": "hello", "token": "h_…", "role": "computer" }
```

The token travels in the message, not in the URL, so it can't end up in a log. The hub answers `{ type: "ready", deviceId, last, keyEpoch, pingMs }`.

Send exactly `{"type":"ping"}` every `pingMs` (10 s). The runtime answers `{"type":"pong"}` without waking the object, which keeps an idle connection free. A device not heard from for 22 s counts as off.

### Hub → device

| type | fields | meaning |
|---|---|---|
| `ready` | see above | signed in |
| `presence` | `devices: [{ id, name, role, online, since, lastSeenAt, createdAt, status, push }]` | full list, sent on every change. `status` is encrypted. `push`: this phone takes notifications |
| `ops` | `last` | another device pushed changes; pull now |
| `msg` | `from, id, blob` | a message from another device of this account |
| `gone` | `to, id` | that device is not connected; the message was not delivered and is not stored |

### Device → hub

| type | fields |
|---|---|
| `status` | `blob` (≤ 16 KB, or `null`) |
| `send` | `to, id, blob` (whole message ≤ 900 KB) |
| `notify` | `kind, n, ref` (computers only), see [Phone notifications](#phone-notifications) |

At most 1,200 messages a minute per device.

### Close codes

| code | meaning | client |
|---|---|---|
| 4000 | the same device connected again | ignore if the newer connection is ours, otherwise reconnect |
| 4001 | signed out, removed, or no hello | stop, sync will ask to sign in |
| 4002 / 4009 | not JSON / too large | reconnect |
| 4008 | no ping | reconnect |
| 4029 | too many messages | reconnect later |

## Encryption

Blobs use the format of sync blobs (AES-256-GCM, account `masterKey`) with this additional data:

- message: `<accountId>|live|<from>|<to>`, so the hub can't redirect a message or replay it to another device
- status: `<accountId>|live|<from>|*`

## Computer status

```json
{ "v": 1, "answer": true,
  "ais": [{ "id": "claude-cli", "name": "Claude", "state": "ready", "model": "sonnet" }],
  "busy": [{ "ai": "Claude", "for": "아이폰" }] }
```

`state`: `ready`, `login` (sign-in ended) or `limit` (plan limit used up, shown for 15 minutes, then the AI is tried again). `answer` is false when the customer turned off "이 컴퓨터의 AI가 답하기".

## Asking a computer

Inside encrypted `msg` blobs. A computer answers only devices of its own account.

| from | message |
|---|---|
| phone | `{ t: "ask", id, ai, model, system, messages }` |
| computer | `{ t: "ack", id }` at once |
| computer | `{ t: "working", id }` every 5 s until done |
| computer | `{ t: "delta", id, at, text }`: `text` goes at character `at` |
| computer | `{ t: "done", id, text }`: the whole answer |
| computer | `{ t: "error", id, code, message, resets }` |
| phone | `{ t: "stop", id }` |

Error codes: `login`, `limit`, `busy` (3 at a time), `off`, `bad`, `stopped`, `failed`. Asking again with the same `id` never runs the AI twice: a finished answer is kept for 10 minutes. If the phone disappears, the computer finishes the answer but stops after 5 minutes alone.

## 내 차례 and approvals

Inside encrypted `msg` blobs, like asking. Code: `src/hubInbox.js` (computer), `mobile/src/core/remote.ts` (phone).

| from | message |
|---|---|
| phone | `{ t: "inbox?" }` when it sees a computer come on |
| computer | `{ t: "inbox", v, canApprove, approvals, waiting, tasks, recent }`, and again by itself when it changes. `recent`: approvals answered lately |
| phone | `{ t: "edit?", id, edit }` |
| computer | `{ t: "edit", id, files: [{ path, created, added, removed, lines: [{ k, s }], more }] }` or `{ t: "edit", id, gone: true }`. `k`: `+`, `-`, space, or `…` for skipped lines |
| phone | `{ t: "decide", id, edit, decision }` with `approve`, `reject` or `revert` |
| computer | `{ t: "decided", id, ok, code, message, approval }` |

`code`: `taken` (someone answered first; that answer stands), `conflict` (the file changed meanwhile, nothing written), `off` (the customer turned off "휴대폰에서 승인하기"), `gone`, `failed`. The computer checks and writes the files; a phone can only decide on what an AI already proposed, inside allowed folders. Decisions are never queued: when the computer is off, the phone asks again once it is back.

## Phone notifications

The hub calls Apple (APNs) and Google (FCM HTTP v1) itself; no other push service is involved. A phone registers with its token:

- `POST /v1/push` `{ platform: "ios" | "android", token, kinds, quiet: { from, to, tz } | null }` → `{ ready }`. `ready: false`: the hub has no key for that platform yet.
- `DELETE /v1/push`

A computer sends `{ type: "notify", kind, n, ref }`; `kind` is `approval`, `waiting`, `done`, `failed` or `test`. The hub writes a fixed sentence such as "승인할 일이 있어요", so Apple and Google never get a room, AI or file name. During quiet hours it only counts, and sends one notification at the end. An address Apple or Google calls dead is dropped.

`ref` says where a tap leads, `{ edit?, room?, session? }`, encrypted with `<accountId>|live|<from>|*`. It travels with the notification (`body: { kind, ref, from }` on Apple, `data: { kind, ref, sender }` on Google, which refuses a message with its own name `from` in `data`) and is opened on the phone.

## Who answers (phone)

1. The computer's subscription AI, if a computer is on and that AI is `ready`.
2. Otherwise, or if the answer fails midway, the same company's API with the customer's own key on the phone. It starts the answer again from the beginning and the message says "API로 답했어요". No question is asked first; settings has a switch to turn it off.
3. With no key, the question waits and is sent when the computer comes back, or the customer hands it to another AI.

Only the customer's own key is used today. A key paid by us would be another entry in the route list in `mobile/src/core/answer.ts`; it does not exist yet, and its answers would not be end-to-end encrypted.
