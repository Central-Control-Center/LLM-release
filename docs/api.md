# 맥 앱 API (세션 상태 · 알림 · 작업 보드 · 실제 작업 모드)

웹 화면과 휴대폰 앱이 함께 쓰는 맥 쪽 API입니다. 모두 JSON이고, 서버 주소는 기본 `http://127.0.0.1:4317`입니다.
여기에는 v0.2.0에서 새로 생긴 부분만 적습니다. 대화방, 참가자, 동기화 API는 `server.js`와 `docs/sync-protocol.md`를 보세요.

## 인증

- 같은 컴퓨터(loopback)에서는 토큰이 없어도 됩니다.
- `LLMCC_TOKEN`이 정해져 있으면(맥 앱은 늘 켜져 있음) 모든 `/api/*` 요청에 `Authorization: Bearer <token>`을 붙입니다. 휴대폰은 맥 메뉴 "휴대폰 연결"의 6자리 코드로 `/pair`에서 토큰을 받습니다.
- 다른 사이트에서 온 요청(Origin이 다름)은 막힙니다. 휴대폰 앱처럼 브라우저가 아닌 클라이언트는 Origin을 보내지 않으면 됩니다.

## 실시간 이벤트: `GET /api/events`

Server-Sent Events 스트림 하나로 화면 전체의 변화를 알려 줍니다. 대화방 안의 메시지는 기존처럼 `/api/rooms/:id/events`를 씁니다.

| event | data | 언제 |
|---|---|---|
| `hello` | `{}` | 연결 직후 |
| `notify` | 알림 하나 (아래 "알림" 모양) | 알림이 나갈 때 |
| `inbox` | `{ "changed": true }` | 받은 일 목록(`/api/inbox`)이 바뀌었을 때. 다시 불러오면 됩니다 |
| `session-status` | `{ "id": "...", "status": "waiting" }` | 세션 상태가 바뀌었을 때 (10초마다 확인) |

끊기면 다시 연결하고, 놓친 알림은 `/api/notifications?since=<마지막 createdAt>`으로 채웁니다.

## 세션 모음: 실시간 상태

`GET /api/sessions` 항목에 다음 필드가 붙습니다.

| 필드 | 값 |
|---|---|
| `status` | `working`(작업 중) · `waiting`(내 답 기다림) · `done`(끝남) · `saved`(가져온 기록, 상태 없음) |
| `lastActivityAt` | 원래 도구가 마지막으로 파일을 쓴 시각 (ms) |
| `waitingFor` | `waiting`일 때 AI가 마지막으로 물은 한 줄 (140자 이내) |

상태는 Claude Code, Codex, Gemini CLI, Copilot CLI, OpenCode, pi 세션에만 붙습니다. 판단 기준은 `src/sessionStatus.js`에 있습니다. 45초 안에 파일이 바뀌면 작업 중, 마지막 말이 AI이고 30분이 안 지났으면 내 답 기다림, 그 밖은 끝남입니다.

### `POST /api/sessions/:id/open`

세션을 원래 도구에서 이어서 엽니다. 맥에서는 터미널을 열어 명령을 실행하고, 다른 기기에서는 명령만 돌려줍니다.

```json
{ "tool": "Claude Code", "command": "cd '/Users/me/dev/app' && claude --resume 6f2c…", "cwd": "/Users/me/dev/app", "opened": true }
```

`opened: false`이면 `reason`에 이유가 있고, 화면은 `command`를 복사하게 보여 줍니다. 이어서 열 수 없는 도구의 세션은 `command` 없이 `opened: false`, 모르는 세션은 `404`입니다.

## 받은 일: `GET /api/inbox`

휴대폰 첫 화면과 맥의 "내 차례" 표시가 쓰는 묶음입니다.

```json
{
  "approvals": [{ "id": "e_…", "roomId": "…", "roomTitle": "로그인 오류 고치기", "agent": "Claude",
                  "folder": "/Users/me/dev/app", "files": [{ "path": "src/login.js", "added": 3, "removed": 1, "created": false }],
                  "state": "pending", "createdAt": 1765780000000 }],
  "waiting": [{ "kind": "session", "id": "…", "title": "…", "source": "claude-code", "waitingFor": "어느 쪽으로 할까요?", "since": 1765780000000 },
              { "kind": "room", "id": "…", "roomId": "…", "title": "대화방 이름", "waitingFor": "Muse의 답을 붙여 넣어 주세요", "since": "2026-12-15T08:05:00.000Z" }],
  "tasks": [ /* 최근 작업 50개, 아래 "작업 보드" 모양 */ ]
}
```

## 알림

알림 하나의 모양:

```json
{ "id": "n_…", "kind": "waiting", "title": "Claude가 내 답을 기다려요", "body": "어느 쪽으로 할까요?",
  "roomId": null, "sessionId": "…", "createdAt": 1765780000000 }
```

`kind`는 `waiting` · `done` · `failed` · `rounds` · `summary`(조용한 시간이 끝난 뒤 모아 보내는 것) · `test`입니다.

| 요청 | 설명 |
|---|---|
| `GET /api/notifications?since=<ms>` | 그 뒤에 나간 알림 (최근 200개까지) |
| `GET /api/notify` | 알림 설정 |
| `PUT /api/notify` | 알림 설정 바꾸기 (바꿀 필드만 보내도 됨) |
| `POST /api/notify/test` | 시험 알림 보내기 |

설정 필드: `waiting`, `done`, `failed`, `rounds`(언제), `mac`, `phone`, `ntfy`(어디로), `ntfyServer`(https만), `ntfyTopic`(12~64자, ntfy를 켤 때 비어 있으면 자동으로 만듦), `quiet`, `quietStart`, `quietEnd`(`HH:MM`).
ntfy로는 제목만 보내고 대화 내용은 보내지 않습니다. 알림 설정은 기기마다 따로이며 계정 동기화에 실리지 않습니다.

휴대폰 앱은 `phone`이 켜져 있을 때 `/api/events`의 `notify`를 받아 휴대폰 알림으로 띄우면 됩니다.

## 작업 보드

팀장 모드 대화방에서 팀장이 일을 나누면 `room.tasks`가 생깁니다. `GET /api/rooms/:id/tasks`로 받고, 대화방 SSE의 `tasks` 이벤트로 바뀐 목록 전체가 옵니다.

```json
{ "id": "t_…", "title": "로그인 오류 고치기", "owner": "Claude", "state": "waiting",
  "msgId": "m_…", "editId": "e_…", "updatedAt": 1765780000000 }
```

`state`: `todo`(할 일) · `doing`(하는 중) · `waiting`(내 답 기다림: 붙여 넣기 또는 파일 수정 허락) · `done`(끝남). 실패한 일은 `done`에 `failed: true`가 붙습니다. `msgId`로 그 일을 한 메시지로 이동합니다.

## 실제 작업 모드

기본은 꺼져 있고, 켜도 허락한 폴더 안에서만, 고치기 전마다 허락을 받습니다. AI는 디스크에 직접 손대지 않고 바꿀 파일 내용을 제안만 하며, 맥 앱이 허락을 받은 뒤 씁니다. 명령 실행은 아직 지원하지 않습니다(`allowCommands`는 늘 `false`).

| 요청 | 설명 |
|---|---|
| `GET /api/work` | `{ enabled, allowCommands, folders: [{ path, write, addedAt }] }` |
| `PUT /api/work` | `{ "enabled": true }` |
| `POST /api/work/folders` | `{ "path": "~/dev/app", "write": true, "enable": true }` 폴더 허락. 홈 폴더 전체, `/`, 시스템 폴더는 거절 |
| `DELETE /api/work/folders` | `{ "path": "…" }` 허락 빼기 |
| `PATCH /api/rooms/:id` | `{ "workFolder": "…" }` 이 대화방이 쓸 폴더 (허락한 폴더만, `null`이면 대화만) |

### 파일 수정 허락

| 요청 | 설명 |
|---|---|
| `GET /api/approvals?roomId=&state=` | 요청 목록 (요약) |
| `GET /api/approvals/:id` | 파일별 전/후 내용까지 |
| `POST /api/approvals/:id` | `{ "decision": "approve" \| "reject" \| "revert" }` |

`state`: `pending` · `applied` · `rejected` · `reverted` · `conflict`. 허락하는 사이 파일이 바뀌었거나, 되돌리는 사이 다시 바뀌었으면 `409`와 함께 `conflict`가 됩니다. 수정 기록은 `data/edits/`에 이 기기에만 남고 동기화되지 않습니다.

대화방 메시지에는 `editId`(또는 실패 시 `editError`)가 붙고, 대화방 SSE `edit` 이벤트로 상태 변화가 옵니다.
