## 새로 바뀐 점

- **세션 실시간 상태**: Claude Code, Codex, Gemini CLI 세션이 작업 중인지, 내 답을 기다리는지 보여요. 내 차례가 오면 Mac 알림으로 알려 주고, 누르면 원래 도구에서 이어서 열어요.
- **작업 보드**: 팀장 AI가 나눠 맡긴 일이 대화방마다 할 일 · 하는 중 · 내 답 기다림 · 끝남으로 모여요.
- **실제 작업 모드 (선택, 기본 꺼짐)**: 허락한 폴더에서만, 바뀔 내용을 보고 허락할 때만 앱이 파일을 고쳐요. 고친 뒤에도 되돌릴 수 있어요.
- **휴대폰 앱**: iPhone과 Android 앱이 Mac 앱과 같은 버전으로 나와요. 무료 AI 키만 있으면 Mac 없이도 쓰고, Mac과 연결하면 세션 상태와 파일 수정 허락도 휴대폰에서 해요.
- 새 화면 디자인, 처음 안내와 다음 할 일 힌트, Mac 설치 파일을 칩별로 나눠 용량을 줄였어요.

## 설치

**Mac** — 내 Mac에 맞는 파일 하나를 받아 열고, 앱을 응용 프로그램 폴더로 끌어 놓으세요.
- Apple Silicon(M1 이후): `LLM-Control-Center-mac-arm64.dmg`
- Intel: `LLM-Control-Center-mac-x64.dmg`

어느 쪽인지 모르겠으면 Apple 메뉴 → **이 Mac에 관하여**에서 "칩"이 Apple M으로 시작하면 Apple Silicon이에요.

**Android** — `LLM-Control-Center-android.apk`를 휴대폰에서 받아 설치하세요. 처음이면 "출처를 알 수 없는 앱 설치"를 허용해야 해요. Android 7 이상.

**iPhone** — TestFlight로 배포해요. iOS 16.4 이상.

휴대폰 앱은 혼자서도 써요. Mac 앱과 같이 쓰려면 Mac 앱 메뉴 **LLM Control Center → 휴대폰 연결…**에 나오는 6자리 코드를 휴대폰에 입력하세요.

파일이 바뀌지 않았는지 확인하려면 `SHA256SUMS.txt`와 비교하세요.
