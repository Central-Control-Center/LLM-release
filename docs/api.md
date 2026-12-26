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
| `sync` | `{}` | 기기 연결, 답하는 중인 AI처럼 동기화 상태가 바뀌었을 때. `/api/sync`를 다시 불러오면 됩니다 |
| `session-status` | `{ "id": "...", "status": "waiting" }` | 세션 상태가 바뀌었을 때 (10초마다 확인) |

끊기면 다시 연결하고, 놓친 알림은 `/api/notifications?since=<마지막 createdAt>`으로 채웁니다.

## 계정 · 기기 동기화

| 요청 | 하는 일 |
|---|---|
| `GET /api/sync` | 로그인 상태. `ownServer`(직접 띄운 서버인지), `keys`(`[{ key, paid, on, sent }]`, 값은 없음), `rooms`(대화방 수), `live`(`{ state, devices }`, 실시간 연결이 없는 서버면 `null`) |
| `PUT /api/sync/options` | `{ secrets, sessions, answer, secretKeys }` 중 바꿀 것만. `answer`는 휴대폰 질문에 이 컴퓨터의 AI가 답할지, `secretKeys`는 휴대폰으로 보낼 키 이름 |
| `POST /api/sync/answers/stop` | 휴대폰 질문에 답하던 것을 모두 멈춤 |

기기 사이 규약은 `docs/hub-protocol.md`에 있습니다.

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

## 계정으로 연결: Claude · ChatGPT (Figma v0.3.0 28–29, 휴대폰 M14)

API 키 없이 이 Mac에 설치된 공식 `claude`(Claude Code)와 `codex`(Codex CLI)에 본인 계정으로 로그인해서 써요. 앱은 비밀번호나 토큰을 보지도, 저장하지도 않아요. 프로그램이 없으면 공식 설치 파일(`claude.ai/install.sh`, `chatgpt.com/codex/install.sh`)로 먼저 설치해요. `GET /api/setup`의 `claude-cli`·`codex-cli` 항목은 `account: true`, `login`(아래 로그인 상태), `model`, 로그인이 풀렸으면 `expired: true`가 붙어요.

`:id`는 `claude-cli` 또는 `codex-cli`예요.

| 요청 | 설명 |
|---|---|
| `POST /api/accounts/:id/login` | `{ from: "mac" \| "phone" }` 로그인 시작. `phone`이면 Mac에서 브라우저를 열지 않아요 |
| `GET /api/accounts/:id/login` | `{ step: idle·install·browser·check·done·error, installing, url, takesCode, codeSent, from, error }`. `url`은 프로그램이 만든 공식 로그인 링크예요 |
| `POST /api/accounts/claude-cli/login/code` | `{ code }` 승인 뒤 보인 일회용 코드를 기다리는 Claude Code에 바로 넘겨요. 저장하지 않아요. 기다리는 로그인이 없으면 `409`, 형식이 틀리면 `400` |
| `DELETE /api/accounts/:id/login` | 취소 |
| `POST /api/accounts/:id/logout` | `claude auth logout` · `codex logout` |
| `GET·PUT /api/accounts/:id` | `{ model }` (GET은 `status`, `plan`, `expired`, `models`도). 이 기기에만 저장해요. 빈 값이면 프로그램 기본 모델 |

Codex는 Mac 브라우저에서 로그인이 끝나서(`takesCode: false`) 휴대폰에서 이어 할 수 없어요. 코드는 이 Mac에서 기다리는 Claude Code의 비밀값과 짝이 맞아야만 쓸 수 있어요(PKCE). 사용량 막대는 아직 없어요(`usage: null`).

## 계정으로 연결: Muse Code (Figma v0.3.0 30–31)

`GET /api/setup`의 `muse-cli` 항목은 `account: true`이고, 로그인되어 있으면 `usage: { plan, window, weekly }`(각각 `{ percent, resetsAt }`, 못 읽으면 `null`)와 `model`이 붙어요. `status`에는 `needs-subscription`이 더 있고, 로그인이 풀렸으면 `expired: true`예요. `?fresh=1`이면 1분 캐시를 버리고 다시 물어요.

| 요청 | 설명 |
|---|---|
| `POST /api/accounts/muse-cli/login` | 로그인 시작. 없으면 공식 설치부터 해요 |
| `GET /api/accounts/muse-cli/login` | `{ step: idle·install·browser·check·done·error, installing, url, code, error, status }`. `url`을 열고 `code`를 비교하게 해요 |
| `DELETE /api/accounts/muse-cli/login` | 취소 |
| `POST /api/accounts/muse-cli/logout` | `muse logout` |
| `GET·PUT /api/accounts/muse-cli` | `{ model, training, alert }` (GET은 `status`, `usage`, `models`도). 이 기기에만 저장해요 |

사용량이 80%를 넘으면 `kind: "usage"` 알림을 한도가 다시 찰 때까지 한 번만 보내요(`alert: false`면 안 보내요).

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

설정 필드: `waiting`, `done`, `failed`, `rounds`(언제), `mac`, `phone`(어디로), `quiet`, `quietStart`, `quietEnd`(`HH:MM`).
`phone`이 켜져 있고 동기화에 로그인되어 있으면 허브가 Apple·Google을 거쳐 휴대폰을 깨웁니다. 알림의 종류와 개수만 나가고 제목과 내용은 나가지 않습니다([허브 규약](hub-protocol.md)). 알림 설정은 기기마다 따로이며 계정 동기화에 실리지 않습니다.

## 작업 보드

진행 담당 모드 대화방에서 진행 담당이 일을 나누면 `room.tasks`가 생깁니다. `GET /api/rooms/:id/tasks`로 받고, 대화방 SSE의 `tasks` 이벤트로 바뀐 목록 전체가 옵니다.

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
| `GET /api/approvals/:id` | 파일별 전/후 내용까지. `?view=diff`면 바뀐 줄만 |
| `POST /api/approvals/:id` | `{ "decision": "approve" \| "reject" \| "revert" }` |

`state`: `pending` · `applied` · `rejected` · `reverted` · `conflict`. `by`는 답한 기기 이름입니다(이 컴퓨터에서 답했으면 없음). 먼저 답한 쪽만 반영됩니다. 허락하는 사이 파일이 바뀌었거나, 되돌리는 사이 다시 바뀌었으면 `409`와 함께 `conflict`가 됩니다. 수정 기록은 `data/edits/`에 이 기기에만 남고 동기화되지 않습니다.

대화방 메시지에는 `editId`(또는 실패 시 `editError`)가 붙고, 대화방 SSE `edit` 이벤트로 상태 변화가 옵니다.

## 방 규칙과 진행 지침

대화방에는 `rules`(방 규칙, 최대 1,200자)와 `leadRules`(진행 지침, 최대 800자)가 있어요. 한 줄에 하나씩이고, 빈 줄과 앞뒤 공백은 저장할 때 지워요. 방 규칙은 모든 AI의 시스템 프롬프트에, 진행 지침은 진행 담당에게만 붙어요. 새 방의 `leadRules`는 기본 지침 4줄로 시작해요. 동기화로 다른 기기에 그대로 옮겨져요.

| 요청 | 설명 |
|---|---|
| `PATCH /api/rooms/:id` | `{ "rules": "…", "leadRules": "…" }` 바꾸기. 대화가 이미 있으면 "방 규칙을 바꿨어요" 안내 메시지가 남아요 |
| `POST /api/rooms/:id/rules/draft` | `{ "draft": "…" }` 진행 담당(또는 첫 AI)이 쓴 방 규칙 초안. 저장하지 않아요 |

### 지침 (내 기본 지침 · AI별 기본 지침)

설정 › 지침에 적은 지침은 모든 방에 같이 가요. 공유 설정 `INSTRUCTIONS`(내 기본 지침, 최대 1,000자)와 `AI_INSTRUCTIONS`(`{ "Claude": "…" }` JSON 문자열, AI마다 최대 800자)로 저장되고, 동기화하면 휴대폰과 같아요. AI는 LLM 이름으로 찾아요(닉네임이나 CLI여도 "Claude"면 같은 지침). 시스템 프롬프트 순서: 기본 안내·보안 → 대화 주제 → 내 기본 지침 → 그 AI 기본 지침 → 강점·역할/성격 → 방 규칙 → 진행 지침 → 이전 방 요약 → 진행 방식·넘기기 → 스킬. 겹치면 뒤쪽(더 좁은 지침)을 따라요.

| 요청 | 설명 |
|---|---|
| `GET /api/instructions` | `{ global, ais: [{ name, via, connected, rooms, text }], max }` 연결한 AI, 방에 있는 AI, 지침이 있는 AI 모두 |
| `PUT /api/instructions` | `{ global?, ai?: { "Claude": "…" } }` 바꾸기. AI 값이 `""`이면 그 AI 지침을 지워요 |
| `PATCH /api/rooms/:id` | `{ instructionsMode: "follow" \| "some" \| "off", instructionsSkip: ["뺄 줄"], aiInstructions: true \| false }` 이 방의 예외 |

## 팀 구성 · 넘기기 · 승인 (Figma v0.3.0 18–21)

직급이나 위아래 관계는 없어요. AI 이름은 기본이 LLM 이름이고, 닉네임을 정하면 닉네임으로 보여요.

- 참가자: `name`(보이는 이름, 닉네임), `llm`(원래 LLM 이름), `autonomy`(`auto` 혼자 진행 · `ask` 물어보고 진행), `muted`(벨 끔: 이 AI 글은 알림 없이 쌓여요), `lastSeenAt`.
- 대화방: `leadId`, `coLeadId`(공동 진행 담당: 사람 요청마다 번갈아 맡아요), `askFor`(나에게 물어볼 일: `scope` `money` `files` `noOwner`), `handoff`(못 하는 일을 다른 AI에게 넘기기, 기본 켜짐).
- AI는 답에 `[승인 요청] 할 일` 한 줄을 쓰면 그 일을 멈추고 기다려요. 메시지에 `approval: { text, state: pending|approved|rejected }`이 붙어요.
- AI는 `[넘기기] 이름: 일`로 다른 AI에게 넘겨요. 그 AI가 바로 이어받고 `kind: 'handoff'` 줄이 남아요. 맡을 AI가 없으면 `kind: 'no-owner'` 카드가 남아요. 넘기기는 연달아 3번까지예요.

| 요청 | 설명 |
|---|---|
| `GET /api/rooms/:id/ai-status` | AI별 `status`(`working` `idle` `waiting` `quiet` `off`), `role`, `autonomy`, `lastSeenAt`, `lastPostAt`, `posts`, `connect` |
| `POST /api/rooms/:id/approval` | `{ messageId, decision: "approve"\|"reject" }`. 결과를 방에 남기고 그 AI가 이어서 답해요 |
| `POST /api/rooms/:id/no-owner` | `{ messageId, choice: "mine"\|"connect" }` |
| `POST /api/rooms/:id/nudge` | `{ agentId }` 뜸한 AI를 다시 불러요 (붙여넣기 AI는 웹훅을 다시 보내요) |

## 다른 AI에게 검토 요청 (Figma v0.3.0 38, 휴대폰 M24)

| 요청 | 설명 |
|---|---|
| `POST /api/rooms/:id/review` | `{ "messageId": "m_…", "reviewers": ["p_…"], "focus": "요금" }` 그 답을 다른 AI에게 검토 맡기기 |
| `POST /api/rooms/:id/review/:reviewId` | `{ "choice": "fix" \| "keep" }` 답을 쓴 AI에게 고쳐 달라고 하기, 또는 그대로 두기 |

메시지 모양: 맡긴 줄 `kind: "review-ask"`(`reviewAsk: { targetId, reviewers, focus, state, failed }`), 의견 `kind: "review"`(`reviewOf`, `review: { state, points }`), 고친 답 `kind: "revised"`(`revises`, `revisedFrom`). 검토하는 AI는 의견만 쓰고, 고칠지는 사람이 정합니다.

## 새 글 알리는 방법 (붙여넣기 AI)

Pickle, Muse처럼 복사·붙여넣기로 참여하는 AI가 새 글을 어떻게 알지 정해요. 설정은 `settings.HOOKS`에 이 기기에만 저장하고 동기화하지 않아요. 복사 카드는 어느 방식이든 늘 같이 떠요.

| 요청 | 설명 |
|---|---|
| `GET /api/hooks` | 붙여넣기 AI 목록과 `mode`(`webhook` `poll` `manual`), `url`, `fallback`, `fails`, `lastTest`, `switchedAt` |
| `PUT /api/hooks/:ai` | `{ mode, url, fallback }`. 웹훅은 http(s) 주소가 있어야 해요 |
| `POST /api/hooks/:ai/test` | 웹훅 주소로 `{ type: "test" }`를 보내 보고 `{ ok, ms, error? }` |
| `GET /api/hooks/pending?ai=pickle` | 간격 확인 방식: 지금 이 AI를 기다리는 글 목록 `{ pending: [{ requestId, room, ai, since, prompt }] }` |
| `POST /api/hooks/reply` | `{ requestId, reply }` 답 보내기 |

웹훅은 새 글이 오면 `{ type: "turn", room, ai, llm, requestId, prompt, reply: { method, path } }`를 POST해요. 3번 연달아 실패하면 `fallback`(기본 5분마다 확인)으로 바꾸고 방에 한 줄 남겨요.

## 스킬 보관함

스킬은 SKILL.md 한 개(앞머리에 `name`, `description`, 그 아래 지침)예요. 이 기기에만 저장하고 동기화하지 않아요(`data/skills.json`). 가져온 스킬은 꺼진 채로 들어오고, 스크립트 파일이 같이 있던 스킬은 `reviewed: true`가 되기 전까지 어느 AI에게도 가지 않아요(`state: "check"`). 스크립트 파일 자체는 가져오지도 실행하지도 않아요.

AI에게 가는 순서는 기본 규칙 → 방 규칙 → 진행 지침 → 스킬 목록이에요. 키나 CLI로 연결한 AI는 평소에 "이름: 한 줄 설명"만 받고, 답 첫 줄에 `스킬 읽기: 이름`을 쓰면 엔진이 본문(최대 12,000자)을 붙여 한 번 더 불러요. 그때 대화에 `kind: "skill"` 안내 한 줄이 남아요(AI들에게는 보내지 않아요). 복사·붙여넣기 AI는 되물을 수 없어서 본문(합쳐서 최대 4,000자)을 복사 카드에 같이 받아요. Claude Code·Codex·Gemini CLI를 켜면 `~/.claude/skills`, `~/.codex/skills`, `~/.gemini/skills` 아래에 설치하고 `.llmcc-managed` 표시 파일을 둬요. 이 표시가 없는 같은 이름 폴더는 사람이 만든 것으로 보고 건드리지 않아요(`installed[target] = "theirs"`).

| 요청 | 설명 |
|---|---|
| `GET /api/skills` | `{ skills, targets, packs }`. `targets`는 줄 수 있는 대상(`claude-cli`, `codex-cli`, `gemini-cli`, `api`, `pickle`, `muse`, `duet`, `manual`) |
| `POST /api/skills/find` | `{ "from": "local" }`, `{ "from": "github", "url": "https://github.com/주인/저장소[/tree/브랜치/폴더]" }`, `{ "from": "pack", "pack": "dev" }` → `{ total, skills }`. 저장하지 않아요 |
| `POST /api/skills` | `{ "items": [찾은 스킬…] }` 또는 `{ name, description, body }` 하나. 같은 곳에서 같은 이름을 다시 가져오면 새 내용으로 바꿔요 |
| `PATCH /api/skills/:id` | `{ "targets": { "pickle": true } }`, `{ "reviewed": true }`, `{ description, body }` |
| `DELETE /api/skills/:id` | 앱이 설치한 CLI 스킬 폴더도 같이 지워요 |
| `PATCH /api/rooms/:id` | `{ "skills": { "sk_…": false } }` 이 방에서만 켜고 끄기, `{ "skills": null }` 보관함 설정 따르기 |

## 방 주소 · AI가 직접 들어오기 (Figma v0.3.0 22–23)

AI마다 방 하나짜리 입장 키를 만들어 MCP로 직접 들어오게 해요. 키는 만들 때 한 번만 돌려주고, 앱에는 SHA-256만 남아요. 키와 기록은 이 기기에만 있어요(동기화 안 함).

- `GET /api/rooms/:id/keys` → `{ keys, outside }`
- `POST /api/rooms/:id/keys` `{ name, where: local|outside, perm: read|write, scope: recent|new|all, days: 1|7|30 }` → `{ key, secret, url, urlWithKey? }` (secret은 이때 한 번만)
- `GET /api/roomkeys` → 모든 방의 키 + 최근 기록 30일 + 바깥 연결 상태
- `PATCH /api/roomkeys/:keyId` `{ paused }` · `DELETE /api/roomkeys/:keyId` · `POST /api/roomkeys/revoke-all` `{ roomId? }`
- `GET|PUT /api/roomkeys/outside` `{ enabled?, relay? }` (relay는 https만, 비우면 공용 중계 서버)

MCP (Streamable HTTP, JSON 응답만):

- 내 컴퓨터: `POST http://127.0.0.1:4317/mcp/r/<roomId>` + `Authorization: Bearer lcc_rk_…`, 또는 헤더를 못 넣는 도구는 `POST /mcp/k/<key>`. 이 컴퓨터(루프백)에서만, 브라우저(Origin) 요청은 거절해요. 앱 접근 토큰은 필요 없어요(방 키가 자격 증명).
- 바깥: `https://<relay>/a/<appId>/mcp/k/<key>`. 앱이 중계 서버(relay-worker/, Cloudflare Workers)에 먼저 WebSocket으로 연결해 두고, 중계는 요청을 넘기기만 해요. 바깥 키는 이 경로로만, 내 컴퓨터 키는 직접 경로로만 통해요.
- 도구: `room_context`, `read_messages {after?, limit?}`, `wait_for_turn {after?, seconds?}` (내 컴퓨터 50초·바깥 25초까지), `post_message {content}` (쓰기 키만, 한 시간 30개, 8,000자).
- AI가 쓴 글은 `author: {type:'agent', id:'rk_<keyId>', name}`, `via: 'mcp'`로 저장돼요. 다른 AI를 자동으로 부르지 않아요.
- 틀린 키 5번째부터 1분 막음, 멈춘 키·기간 끝난 키·다른 방 주소는 거절, 방을 지우면 그 방 키도 같이 끊겨요.

## 긴 방 요약해서 새 방으로 이어가기

AI는 방의 최근 글 60개만 받아요. 그보다 길어지면 `GET /api/rooms/:id`의 `context`가 `{ total, hidden, limit, suggest }`로 알려 줘요. 요약은 진행 담당(없으면 혼자 답할 수 있는 첫 AI)이 써요. 긴 방은 약 12,000자씩 나눠 메모를 받고(최대 8번), 그 메모로 한 번 더 요약해요. 나눠 읽는 동안 방 SSE에 `summary-progress` `{ step, of }`가 와요.

새 방은 `summary`(최대 2,000자)와 `continuedFrom { id, title }`을 갖고, 첫 글이 `kind: "summary"`예요. AI는 이 요약을 시스템 지시의 방 규칙 다음에 매번 받고, 대화 기록으로는 따로 받지 않아요. 원래 방은 `archived: true`, `continuedTo { id, title }`가 되고 새 글(`messages`, `respond`, `auto`, `debate` 등)은 409로 막혀요. 방 주소로 들어온 AI 연결은 새 방으로 옮기지 않아요.

| 요청 | 설명 |
|---|---|
| `POST /api/rooms/:id/continue/draft` | `{ by? }` 요약을 쓸 AI(참가자 id). → `{ summary, by: { id, name }, messages }`. 저장하지 않아요 |
| `POST /api/rooms/:id/continue` | `{ title?, summary, carry?: { rules, team, skills, tasks, recent }, by?: { name } }` → 새 방. `recent`는 최근 글 20개 원문을 옮겨요(기본 끔) |
| `PATCH /api/rooms/:id` | `{ "continueDismissed": true }` 이 방에서 이어가기 제안 그만 보기, `{ "archived": false }` 보관 풀기 |
