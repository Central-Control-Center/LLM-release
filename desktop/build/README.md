# desktop/build

electron-builder가 쓰는 파일이에요.

- `icon.png`: 앱 아이콘
- `entitlements.mac.plist`: hardened runtime 권한
- `background.png`, `background@2x.png`: dmg를 열면 나오는 540×380 창의 배경. Figma `v0.2.0` 페이지 `installer` 섹션의 "dmg 배경" 프레임을 1x·2x로 내보낸 것이에요. electron-builder가 두 장을 합쳐 레티나용 TIFF로 만들어요. 아이콘 위치(150,190 / 390,190)는 `package.json`의 `build.dmg.contents`와 맞춰 그렸으니 둘 중 하나를 바꾸면 다른 쪽도 같이 바꿔요.
