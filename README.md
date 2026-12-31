# Korea Trip Quest

[![CI](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml/badge.svg)](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml)
[![Pages](https://github.com/azxcv24/korea-trip-quest/actions/workflows/pages.yml/badge.svg)](https://github.com/azxcv24/korea-trip-quest/actions/workflows/pages.yml)

"시내버스만으로 전국일주", "기차만으로 해안선 일주"처럼 **이동수단 제약을 걸고** 떠나는 국내 여행 플래너.

👉 **<https://azxcv24.github.io/korea-trip-quest/>** — 설치 없이 브라우저에서 바로 쓴다. 휴대폰에서는 홈 화면에 추가하면 앱처럼 열린다.

- 구간마다 **주 경로와 백업 경로**를 함께 준비한다. 결행에는 다른 노선, 놓쳤을 때는 같은 노선 다음 편.
- 버스를 놓치거나 열차가 결행되면 **지금 있는 곳에서 남은 일정을 다시 계획**한다.
- 막차가 끊기면 숙박하고 다음 날 이어 가도록 일정을 나눈다.
- 계획은 기기에 저장되고 플래너도 기기에서 돌아서, **오프라인에서도** 계획을 보고 다시 짤 수 있다.

## 사용법

1. 홈에서 테마(전국일주, 해안선 일주, 동해안 7번 국도, 제주 시내버스 일주, 일반열차 여행)를 고르거나 **직접 만들기**로 출발지·경유지를 정한다.
2. 탈 수 있는 이동수단, 한 번에 걸을 수 있는 거리, 하루 이동 시간대 같은 제약을 고르고 **계획 세우기**를 누른다. 경유지 방문 순서는 자동으로 정할 수 있다.
3. 여행 중에는 구간을 마칠 때마다 **도착**을 누르고, 일이 생기면 **문제 발생**에서 백업 경로로 바꾸거나 남은 일정을 다시 계획한다. 결행 노선 빼기, 경유지 건너뛰기, 제약 완화도 여기서 한다.

## 실제 시간표 쓰기 (API 키)

키 없이도 모든 기능이 동작한다. 경로는 실제 노선망과 실제 선로·도로를 따르지만, **열차·버스 시각과 요금, 도시 안 시내버스 노선은 모의 데이터**다. 화면에는 구간마다 시각 출처가 `시간표`(운영 시간표) · `추정` · `모의`로 표시된다.

앱의 **API 키**(홈 오른쪽 위)에서 직접 발급한 무료 키를 넣으면 그 부분이 실제 데이터로 바뀐다.

| 키 | 바뀌는 것 | 발급 |
|---|---|---|
| TAGO 서비스 키 | 열차·고속·시외버스 시각과 요금 | [공공데이터포털](https://www.data.go.kr/)에서 국토교통부 열차정보·고속버스정보·시외버스정보 활용신청 |
| ODsay LAB 키 | 도시 안 버스·지하철 경로 | [ODsay LAB](https://lab.odsay.com/), 플랫폼 Web. 무료 하루 약 30건 |
| TMAP appKey | 도시 안 경로 (ODsay 키가 없을 때) | [SK open API](https://openapi.sk.com/) 대중교통. 무료 하루 10건 |
| 카카오 JavaScript 키 | 장소 검색, (선택) 카카오 지도 | [카카오 개발자](https://developers.kakao.com/console/app) → 앱 키 |

- 카카오(플랫폼 → Web → 사이트 도메인)와 ODsay(URI)에는 사이트 주소 `https://azxcv24.github.io`를 등록해야 한다.
- 키마다 있는 **연결 확인**으로 키, 사이트 등록, 브라우저 접근이 되는지 바로 볼 수 있다.
- 공공데이터포털이 브라우저에서 바로 부르는 것을 막으면 [TAGO 중계](workers/tago-relay/README.md)를 Cloudflare Workers(무료)에 올리고 그 주소를 설정에 넣는다.
- 키는 **이 브라우저에만** 저장되고, 기기에서 각 서비스로 바로 간다. 이 사이트에는 서버가 없어 키를 받거나 보관하지 않는다. 다른 사람과 같이 쓰는 기기에서는 설정의 **모두 지우기**로 지운다.

무엇이 실제고 무엇이 모의인지는 [docs/status.md](docs/status.md)에 자세히 정리했다.

## 개발

필요: Node 24 + pnpm

```bash
cd apps/web
pnpm install
pnpm dev                 # http://localhost:3000
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # CI와 같은 검사
```

`pnpm test`(vitest)는 플래너·노선망·방문 순서 최적화·외부 API 어댑터를 검사한다. 플래너와 노선망은 이전 Python 구현과 결과가 같은지 기준 결과(`src/engine/__tests__/golden/`)로 비교한다.

휴대폰에서 "현재 위치"와 PWA 설치를 시험하려면 HTTPS가 필요하다. `pnpm dev --experimental-https`나 터널을 쓴다. 지도 스타일은 `apps/web/.env.local`의 `NEXT_PUBLIC_MAP_STYLE_URL`로 바꿀 수 있다(`.env.example` 참고).

### 구조

```
apps/web/              Next.js 16 · TypeScript · Tailwind v4, 정적 사이트로 내보내는 PWA
  src/engine/          플래너 · 제약 검증 · 노선망 · 외부 API 어댑터 (브라우저에서 실행)
  src/app/             화면 (홈, 새 여행, 여행, API 키 설정)
  public/network/      정류장 사이 실제 경로 (OpenStreetMap으로 미리 계산)
  public/map/          오프라인용 내장 한국 지도
  scripts/network/     위 경로 데이터를 다시 만드는 스크립트 (Python)
workers/tago-relay/    TAGO 시간표용 CORS 중계 (Cloudflare Worker, 선택)
docs/                  현황과 한계, 국내 API 조사
```

플래너는 제공자들에게서 후보 경로를 넉넉히 받은 뒤 제약을 한곳에서 검사하고, 점수가 가장 좋은 경로를 주 경로로, 주 경로와 같은 편을 타지 않는 경로를 백업으로 고른다. 국내 API 중 이동수단 제약을 요청 조건으로 받는 곳이 거의 없기 때문이다([docs/api-research.md](docs/api-research.md)).

| 제공자 | 하는 일 |
|---|---|
| network | 자체 노선망(철도·고속/시외버스·여객선·제주 버스)에서 환승 포함 경로를 찾고, TAGO 시간표나 합성 시간표에 맞춘다 |
| odsay / tmap | 도시 안 경로 (키가 있을 때) |
| mock | 도시 안 모의 교통 (도시 안 경로 키가 없을 때) |

TAGO 시간표와 경로선(OSRM)은 기기(IndexedDB)에 저장해 호출을 아끼고, 카카오·ODsay 결과는 약관에 따라 저장하지 않는다.

### 배포

`main`에 푸시하면 `.github/workflows/pages.yml`이 테스트와 빌드를 거쳐 GitHub Pages에 올린다. 포크해서 자기 계정에 올리려면 저장소 **Settings → Pages → Source**를 **GitHub Actions**로 바꾸면 된다. 주소의 하위 경로(`/<저장소>/`)는 워크플로가 알아서 맞춘다. 배포한 사이트에는 키가 들어가지 않는다.

Pages와 같은 모양으로 로컬에서 확인하려면:

```bash
cd apps/web
NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm build
NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm preview   # http://localhost:4173/korea-trip-quest/
```

노선망 경로 데이터를 다시 만드는 방법은 [docs/status.md](docs/status.md#실제-경로-openstreetmap)에 있다.

## 알아 둘 점

- **실제 키 검증 전**: 외부 API 어댑터는 공식 문서의 응답 형식으로 만들었고, 실제 키로 확인한 적은 아직 없다. 브라우저에서 바로 부를 수 있는지(CORS)도 확인이 필요하다.
- **시내버스**: "시내버스만 전국일주"에서 도시와 도시 사이 시내버스 환승은 아직 모의 데이터다.
- **공개 무료 서버**: 기본 지도(OpenFreeMap)와 도보·버스 경로선(FOSSGIS OSRM)은 공정 사용만 허용한다. 경로선은 설정에서 끌 수 있다.
- **같은 출처**: `azxcv24.github.io` 아래의 다른 페이지는 이 앱에 저장된 키를 읽을 수 있다. 키는 이 앱 전용 무료 키로 발급하는 것이 좋다.
- **보안 헤더**: GitHub Pages는 응답 헤더를 정할 수 없어 `X-Frame-Options` 같은 헤더가 없다. 필요하면 헤더를 설정할 수 있는 호스팅(Cloudflare Pages 등)에 `apps/web/out`을 올린다.

앞으로 할 일은 [docs/status.md](docs/status.md#다음-작업-후보)에 있다.

## 라이선스

코드는 [MIT](LICENSE). 앱에 들어 있는 지도·경로 데이터는 각자의 라이선스를 따른다. OpenStreetMap 기반 데이터(`korea.pmtiles`, `shapes.json.gz`)는 ODbL, Natural Earth는 퍼블릭 도메인, Noto Sans 글리프는 OFL이다. 자세한 내용은 [NOTICE.md](NOTICE.md).

## English

A planner for trips around South Korea under self-imposed transport rules ("city buses only",
"trains only"). It builds a multi-day plan with a primary and a backup route for every leg,
re-plans from where you are when a bus is missed or a train is cancelled, and works offline as a
PWA. Try it at <https://azxcv24.github.io/korea-trip-quest/>.

It is a static site with no server: planning runs in the browser, and live timetables use each
traveller's own free API keys (TAGO, ODsay, TMAP, Kakao), stored in their browser only. Without keys,
routes still follow real tracks and roads from OpenStreetMap, but departure times and fares are
simulated. See [docs/status.md](docs/status.md) for what is real and what is still simulated.
