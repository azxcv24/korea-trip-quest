# Korea Trip Quest

[![CI](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml/badge.svg)](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml)
[![Pages](https://github.com/azxcv24/korea-trip-quest/actions/workflows/pages.yml/badge.svg)](https://github.com/azxcv24/korea-trip-quest/actions/workflows/pages.yml)

**바로 쓰기: <https://azxcv24.github.io/korea-trip-quest/>** — 설치 없이 브라우저에서 열고, 홈 화면에 추가하면 앱처럼 쓸 수 있다.

> **English** — A planner for trips around South Korea under self-imposed transport rules
> ("city buses only", "trains only"). It builds a multi-day plan with a primary and backup route for
> every leg, re-plans from where you are when a bus is missed or a train is cancelled, and works
> offline as a PWA. Try it at <https://azxcv24.github.io/korea-trip-quest/>. Routes follow real tracks
> and roads from OpenStreetMap. It is a static site with no server: planning runs in the browser, and
> live timetables use each traveller's own free API keys (TAGO, ODsay, TMAP, Kakao), kept in their
> browser only. See [docs/status.md](docs/status.md) for what is real and what is still simulated.

"시내버스만으로 전국일주", "기차만으로 해안선 일주"처럼 **이동수단 제약을 걸고** 떠나는 국내 여행 플래너.
구간마다 주 경로와 백업 경로를 미리 준비하고, 이동 중 문제가 생기면 현재 위치에서 남은 일정을 다시 계획한다.
모바일·태블릿·PC 모두 지원하는 PWA이며, 오프라인에서도 계획을 보고 다시 짤 수 있다.

**서버가 없는 정적 사이트**다(GitHub Pages로 무료 배포). 경로 계산은 브라우저 안에서 하고, 실제 시간표가 필요하면
각자 발급한 무료 API 키를 앱의 **API 키 설정**에 넣는다. 키는 그 브라우저에만 저장되고 각 서비스로 바로 간다.

> 무엇이 실제 데이터이고 무엇이 아직 모의인지는 [docs/status.md](docs/status.md)에 정리했다. 키가 없으면 열차·버스 출발 시각과 도시 안 시내버스 노선은 모의 데이터이고, 화면에 `모의`로 표시된다.

## 기능

- **경로 데이터**: 실제 철도 노선·정차역, 고속·시외버스터미널, 제주행 여객선, 제주 간선버스로 된 자체 노선망에서 환승 포함 경로를 찾는다. 열차는 실제 선로, 버스는 실제 도로, 환승 도보는 실제 보행로를 따라가며(OpenStreetMap으로 미리 계산) 거리·시간·요금도 그 길이로 계산한다. 시각은 TAGO 시간표(키가 있을 때) 또는 합성 시간표. 도시 내 경로는 ODsay·TMAP, 장소 검색은 카카오. 구간마다 시각 출처(`시간표`/`추정`/`모의`)를 표시한다
- **목표**: 테마(전국일주, 해안선 일주, 동해안 7번 국도, 제주 시내버스 일주, 일반열차 여행) 또는 직접 고른 경유지. 방문 순서 자동 최적화(경유지 13곳까지는 정확한 최적해, 그 이상은 근사)
- **제약**: 허용 이동수단, 한 번에 걷는 최대 거리, 하루 이동 가능 시간대, 환승 여유, 구간당 최대 환승
- **플랜**: 구간별 주 경로 + 백업 경로. 백업은 서로 다른 실패 상황에 대비해 고른다 (결행 → 다른 노선, 놓침 → 같은 노선 다음 편). 막차 이후에는 숙박 후 다음 날 출발로 자동 분할
- **재계획**: 놓침·결행·지연·경유지 불가 → 현재 위치·시각 기준으로 남은 일정 재탐색. 결행 노선 제외, 경유지 건너뛰기, 제약 완화 지원
- **지도**: OpenStreetMap 벡터 지도(MapLibre + OpenFreeMap, 키 없음), 한글 라벨. 도보·버스 경로선은 실제 도로 모양(OSRM). 지도 서버에 닿지 않으면 앱에 내장한 한국 지도(OpenStreetMap 기반, 주요 도로·철도·지명)로 바뀌어 오프라인에서도 지도가 보인다
- **오프라인**: 계획은 기기(IndexedDB)에 저장. 플래너가 기기에서 돌기 때문에 연결이 없어도 계획 열람·백업 전환·재계획·새 계획까지 된다(이때 시각은 내장 노선망의 모의 시각). 본 지역의 지도 타일도 기기에 저장된다

## 구조

```
apps/web/            Next.js 16 (TypeScript, Tailwind v4) — 정적 내보내기한 반응형 PWA
  src/engine/        플래너 · 제약 검증 · 노선망 · 경로 제공자 어댑터 (브라우저에서 실행)
  src/app/settings/  API 키 설정 화면
  scripts/network/   OpenStreetMap에서 정류장 사이 실제 경로를 미리 계산하는 스크립트 (Python)
workers/tago-relay/  TAGO 시간표용 CORS 중계 (Cloudflare Worker, 선택)
docs/
  api-research.md    국내 지도·대중교통 API 조사와 역할 분담
```

```
TripRequest ─▶ Planner ─┬─▶ RouteProvider[]
                        │     ├ network  자체 노선망 ─▶ 경로 후보(환승 포함) ─▶ 시간표 (TAGO │ 합성)
                        │     ├ odsay / tmap  도시 내 경로 (키가 있을 때)
                        │     └ mock  도시 내 모의 교통 (도시 내 API 키가 없을 때)
                        │        │ 후보 경로
                        │        ▼
                        ├─ constraints.violations()  ← 제약은 API 파라미터가 아니라 여기서 강제
                        ├─ score() → 주 경로 (실제 시간표 우선)
                        └─ pickBackups() → 백업 경로 (주 경로와 같은 편을 공유하지 않는 것 우선)
```

국내 API 중 이동수단 제약을 요청 파라미터로 받는 곳은 거의 없다. 그래서 제공자는 후보 경로를 넉넉히 받아오고, 제약은 플래너가 한곳에서 검증한다. 자세한 조사 결과는 [docs/api-research.md](docs/api-research.md)에 있다.

외부 API는 브라우저가 직접 부른다. TAGO 시간표와 경로선(OSRM)은 기기(IndexedDB)에 캐시해 무료 한도를 아끼고, 카카오·ODsay 결과는 약관에 따라 저장하지 않는다.

## 실행

필요: Node 24 + pnpm

```bash
cd apps/web
pnpm install
pnpm dev            # http://localhost:3000
```

API 키가 없어도 동작한다. 노선은 실제 노선망 기준이지만 **시각과 요금은 합성(모의) 데이터**다. 앱의 **API 키 설정**(홈 오른쪽 위)에서 키를 넣으면 해당 부분만 실제 데이터로 바뀐다. 각 키 옆의 **연결 확인**으로 키·사이트 등록·브라우저 접근이 되는지 바로 확인할 수 있다.

| 키 | 발급 | 바뀌는 것 |
|---|---|---|
| 카카오 JavaScript 키 | [카카오 개발자](https://developers.kakao.com/console/app) → 앱 키. 플랫폼 → Web → 사이트 도메인에 앱 주소 등록 | 장소 검색 → 카카오, (선택) 배경 지도 → 카카오 지도 |
| ODsay LAB 키 | [ODsay LAB](https://lab.odsay.com/) → 플랫폼 Web, URI에 앱 주소 등록. 무료 하루 약 30건 | 도시 안 경로 → 실제 노선 (모의 교통은 꺼짐) |
| TMAP appKey | [SK open API](https://openapi.sk.com/) 대중교통. 무료 하루 10건 | ODsay 키가 없을 때 도시 안 경로 |
| TAGO 서비스 키 | [공공데이터포털](https://www.data.go.kr/) 국토교통부 열차정보·고속버스정보·시외버스정보 활용신청 | 열차·고속·시외버스 시각과 요금 → 실제 시간표 |

공공데이터포털이 브라우저에서 바로 부르는 것을 막으면 [`workers/tago-relay`](workers/tago-relay/README.md)를 Cloudflare Workers(무료)에 올리고 그 주소를 설정의 **TAGO 중계 주소**에 넣는다.

지도는 키 없이 OpenFreeMap 벡터 타일을 쓴다. 다른 지도 스타일은 `apps/web/.env.local`의 `NEXT_PUBLIC_MAP_STYLE_URL`로 바꾼다. 도보·버스 경로선(FOSSGIS 공개 OSRM, 공정 사용)은 설정에서 끌 수 있다.

휴대폰에서 GPS("현재 위치")와 PWA 설치를 테스트하려면 HTTPS가 필요하다. `pnpm dev --experimental-https`를 쓰거나 터널을 이용한다.

## 배포 (GitHub Pages)

1. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 바꾼다.
2. `main`에 푸시하면 `.github/workflows/pages.yml`이 테스트·빌드 후 `https://<user>.github.io/<저장소>/`에 올린다. 하위 경로(`/<저장소>`)는 워크플로가 알아서 맞추고, 사용자 도메인을 연결하면 루트로 바뀐다.
3. 각 키를 발급할 때 사이트 주소로 `https://<user>.github.io`를 등록한다(카카오 사이트 도메인, ODsay URI).

포크해서 자기 계정에 올려도 같은 방법으로 된다. 배포한 사이트에는 키가 들어 있지 않다.

로컬에서 Pages와 같은 모양으로 확인하려면:

```bash
cd apps/web
NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm build
NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm preview   # http://localhost:4173/korea-trip-quest/
```

## 테스트

```bash
cd apps/web && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

`pnpm test`(vitest)는 플래너·노선망·순서 최적화·외부 API 어댑터를 검사한다. 플래너와 노선망은 이전 Python 구현과 같은 결과를 내는지 기준 결과(`src/engine/__tests__/golden/`)로 비교한다. GitHub Actions(`.github/workflows/ci.yml`)가 push·PR마다 같은 검사를 돌린다.

## 공개 배포 시 주의

- **키는 사용자 브라우저(localStorage)에만** 있다. 사이트에도 저장소에도 키를 넣지 않는다. 다른 사람이 쓰는 기기에서는 설정의 '모두 지우기'로 지운다.
- **같은 출처**: `<user>.github.io` 아래의 다른 프로젝트 페이지는 이 앱과 출처가 같아 저장된 키(localStorage)를 읽을 수 있다. 그 계정에 믿지 못하는 페이지를 올리지 말고, 키는 이 앱 전용 무료 키로 발급한다. 카카오 JavaScript 키와 ODsay Web 키는 등록한 사이트에서만 동작한다.
- **보안 헤더**: GitHub Pages는 응답 헤더를 바꿀 수 없어 이전 서버의 `X-Frame-Options`·`Permissions-Policy` 같은 헤더가 빠진다. 헤더가 필요하면 Cloudflare Pages 같은 호스팅에서 `apps/web/out`을 올리고 헤더를 설정한다.
- **공개 무료 서버**: 기본 지도(OpenFreeMap)와 경로선(FOSSGIS OSRM)은 공정 사용만 허용한다. 사용자가 많아지면 지도는 자체 호스팅 스타일로(`NEXT_PUBLIC_MAP_STYLE_URL`) 바꾸고, 경로선은 설정에서 끌 수 있다.
- **API 호출 한도**: 무료 한도는 키를 넣은 사람 각자의 것이다. TAGO 시간표는 기기에 6시간, 역·터미널 목록은 30일 저장해 호출을 줄인다.
- **약관**: 카카오·ODsay는 결과 저장을 금지하므로 앱은 이들의 결과를 캐시하지 않는다. 데이터 출처 표시(지도 하단)를 지우지 않는다.

## 라이선스

코드는 [MIT](LICENSE). 앱에 들어 있는 지도·경로 데이터는 각자의 라이선스를 따른다: OpenStreetMap 기반 데이터(`korea.pmtiles`, `shapes.json.gz`)는 ODbL, Natural Earth는 퍼블릭 도메인, Noto Sans 글리프는 OFL. 자세한 내용은 [NOTICE.md](NOTICE.md).

## 로드맵

자세한 내용은 [docs/status.md](docs/status.md).

1. 실제 키로 어댑터 검증(설정 화면의 연결 확인), 브라우저 직접 호출(CORS) 가능 여부 확인, TAGO 역·터미널 이름 보정
2. 시내버스 릴레이 실제 데이터: 시 경계를 넘는 시내버스 환승 체인
3. 고속·시외버스 노선을 TAGO 실제 노선 목록으로, 여객선 운항 스케줄 연동
4. 실시간 상태로 재계획 자동 제안: TAGO 버스·고속버스 도착 정보, 여객선 운항 상태
5. 계정 동기화(여러 기기 간 계획 공유), 푸시 알림(막차·환승 임박)
