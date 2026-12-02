# 이북 단말기 읽기 모드

책을 연 뒤 **읽기 설정 → 이북 단말기**를 선택한다. 같은 브라우저나 앱에서는 다음 책을 열 때에도 테마, 글자 크기, 줄 간격이 유지된다. 브라우저 데이터 삭제, 다른 기기 또는 다른 앱에는 설정이 이어지지 않는다.

- 흰 배경과 검은 글씨, 한 페이지 보기, 움직임 없는 페이지 전환을 사용한다.
- 화면 양옆 터치와 아래의 이전/다음 버튼으로 넘긴다. 가로 밀기 제스처 뒤의 클릭이 중복 실행되지 않는다.
- 단말기 모드의 본문 터치는 낭독을 시작하지 않는다. 상단 듣기 버튼으로 선택 성우 낭독을 시작하며, 읽는 문단은 밑줄로 표시한다.
- 읽기 설정을 조절할 때와 화면 크기가 바뀔 때는 페이지 번호 대신 현재 보이는 글자 위치로 페이지를 다시 찾는다. 재생 중인 음성은 기존 낭독 위치 추적을 사용한다.
- 방향키와 PageUp/PageDown을 지원한다. 설정이나 입력창에서는 페이지를 넘기지 않는다. 기기의 물리 버튼이 이 키 입력을 보내는지는 모델별로 다르다.

대상은 웹 브라우저 또는 명작무료책방 Android 앱을 실행할 수 있는 단말기다. LUNA X(Android 11), BOOX, 외부 앱 설치를 허용하는 크레마 등은 실제 기기에서 브라우저/WebView 버전, 글꼴 표시, 페이지 넘김, 로그인, 오디오를 확인해야 한다. Kindle/Kobo의 전용 앱 설치나 EPUB 내보내기는 이 변경에 포함하지 않는다.

## 검증

- 타입 검사, 전체 테스트, 배포 빌드.
- 저장소 오류/손상된 설정, 설정 유지, 긴 문단의 글자 위치, 두 페이지에서 한 페이지 전환 단위 검사.
- 음성 재생·일시정지·레이아웃 변경 회귀 검사.
- 브라우저 화면 검사는 실행 환경의 사용량 한도로 진행하지 못함. 실제 단말기 검사는 미실시.

배포 후 기기 확인: 책 열기 → 단말기 모드 선택 → 여러 페이지 넘기기 → 글자 크기/줄 간격 변경 → 가로/세로 전환 → 다시 열어 설정 확인. 기존 음성 재생 및 일시정지도 확인한다.

## Older browser compatibility

Older LUNA X browser builds may discard Tailwind 4's native CSS layers entirely,
leaving the logo at its natural size and all controls in plain document flow.
Production builds also generate a hashed Tailwind 3 compatibility stylesheet.
An early feature check loads it only when cascade layers or modern CSS colors
are unavailable; it does not switch the whole site to a different theme. Its
brand colors/fonts and custom reader rules come from `client/src/index.css`,
while utility classes are scanned from the same client sources on every build.
The legacy asset is emitted directly so Vite's modern CSS processing cannot
reintroduce native layers. Layout/color compilation is checked by tests.

Reader height falls back to `100vh`; UUIDs use secure `getRandomValues` when
`randomUUID` is missing. Reader audio helpers do not require `Array.at`.
Actual device rendering still needs confirmation on the user's LUNA X. This
compatibility path does not promise every optional control in very old browsers
(for example, selectors using `:has`) or background audio while asleep.

## Loading recovery

Public catalog, book, Drive-content and donation reads use independent requests.
An available login token is retained, but public reads continue as a guest if
session initialization fails or takes more than one second. Server publication
and administrator checks still apply. Private requests fail if session lookup
does not complete within ten seconds; they never silently fall back to a guest.
An administrator whose session arrives late re-fetches the current book.

Public API requests time out after thirty seconds, including a stalled response
body. The reader offers retry/back controls; the catalog retries only once before
its existing recovery screen. Audio-generation and write-request network timing
is unchanged. Tests exercise pending authentication, independent requests,
download stalls, and slow audio generation. Desktop browser loading is checked;
the user's LUNA X still needs a device check after deployment.
