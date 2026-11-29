# Korea Trip Quest

[![CI](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml/badge.svg)](https://github.com/azxcv24/korea-trip-quest/actions/workflows/ci.yml)

> **English** — A planner for trips around South Korea under self-imposed transport rules
> ("city buses only", "trains only"). It builds a multi-day plan with a primary and backup route for
> every leg, re-plans from where you are when a bus is missed or a train is cancelled, and works
> offline as a PWA. Routes follow real tracks and roads from OpenStreetMap; live timetables need
> Korean public-data API keys (TAGO, ODsay, TMAP, Kakao). See [docs/status.md](docs/status.md) for
> what is real and what is still simulated.

"시내버스만으로 전국일주", "기차만으로 해안선 일주"처럼 **이동수단 제약을 걸고** 떠나는 국내 여행 플래너.
구간마다 주 경로와 백업 경로를 미리 준비하고, 이동 중 문제가 생기면 현재 위치에서 남은 일정을 다시 계획한다.
모바일·태블릿·PC 모두 지원하는 PWA이며, 저장한 계획과 백업 경로는 오프라인에서도 볼 수 있다.

> 무엇이 실제 데이터이고 무엇이 아직 모의인지는 [docs/status.md](docs/status.md)에 정리했다. 키가 없으면 열차·버스 출발 시각과 도시 안 시내버스 노선은 모의 데이터이고, 화면에 `모의`로 표시된다.

## 기능

- **경로 데이터**: 실제 철도 노선·정차역, 고속·시외버스터미널, 제주행 여객선, 제주 간선버스로 된 자체 노선망에서 환승 포함 경로를 찾는다. 열차는 실제 선로, 버스는 실제 도로, 환승 도보는 실제 보행로를 따라가며(OpenStreetMap으로 미리 계산) 거리·시간·요금도 그 길이로 계산한다. 시각은 TAGO 시간표(키가 있을 때) 또는 합성 시간표. 도시 내 경로는 ODsay·TMAP, 장소 검색은 카카오. 구간마다 시각 출처(`시간표`/`추정`/`모의`)를 표시한다
- **목표**: 테마(전국일주, 해안선 일주, 동해안 7번 국도, 제주 시내버스 일주, 일반열차 여행) 또는 직접 고른 경유지. 방문 순서 자동 최적화(OR-Tools)
- **제약**: 허용 이동수단, 한 번에 걷는 최대 거리, 하루 이동 가능 시간대, 환승 여유, 구간당 최대 환승
- **플랜**: 구간별 주 경로 + 백업 경로. 백업은 서로 다른 실패 상황에 대비해 고른다 (결행 → 다른 노선, 놓침 → 같은 노선 다음 편). 막차 이후에는 숙박 후 다음 날 출발로 자동 분할
- **재계획**: 놓침·결행·지연·경유지 불가 → 현재 위치·시각 기준으로 남은 일정 재탐색. 결행 노선 제외, 경유지 건너뛰기, 제약 완화 지원
- **지도**: OpenStreetMap 벡터 지도(MapLibre + OpenFreeMap, 키 없음), 한글 라벨. 도보·버스 경로선은 실제 도로 모양(OSRM). 지도 서버에 닿지 않으면 앱에 내장한 한국 지도(OpenStreetMap 기반, 주요 도로·철도·지명)로 바뀌어 오프라인에서도 지도가 보인다
- **오프라인**: 계획은 기기(IndexedDB)에 저장. 연결이 없어도 계획 열람과 백업 경로 전환 가능. 본 지역의 지도 타일도 기기에 저장된다

## 구조

```
apps/
  api/   FastAPI (Python 3.12, uv) — 제약 검증 · 플래너 · 경로 제공자 어댑터
  web/   Next.js 16 (TypeScript, Tailwind v4) — 반응형 PWA
docs/
  api-research.md   국내 지도·대중교통 API 조사와 역할 분담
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
                        └─ pick_backups() → 백업 경로 (주 경로와 같은 편을 공유하지 않는 것 우선)
```

국내 API 중 이동수단 제약을 요청 파라미터로 받는 곳은 거의 없다. 그래서 제공자는 후보 경로를 넉넉히 받아오고, 제약은 플래너가 한곳에서 검증한다. 자세한 조사 결과는 [docs/api-research.md](docs/api-research.md)에 있다.

API는 무상태다. 계획의 원본은 클라이언트가 가지고 있고, 재계획·백업 전환 요청 때 계획 전체를 함께 보낸다.

## 실행

필요: Python 3.12 + [uv](https://docs.astral.sh/uv/), Node 24 + pnpm

```bash
# API — http://localhost:8000/docs
cd apps/api
cp .env.example .env
uv sync
uv run uvicorn ktq.main:app --reload --port 8000
```

```bash
# Web — http://localhost:3000
cd apps/web
cp .env.example .env.local
pnpm install
pnpm dev
```

API 키가 없어도 동작한다. 노선은 실제 노선망 기준이지만 **시각과 요금은 합성(모의) 데이터**다. 키를 넣으면 해당 부분만 실제 데이터로 바뀐다.

| 키 (`apps/api/.env`) | 바뀌는 것 |
|---|---|
| `KTQ_TAGO_SERVICE_KEY` | 열차·고속·시외버스 시각과 요금 → 실제 시간표 (열차정보·고속버스정보·시외버스정보 활용 신청) |
| `KTQ_ODSAY_API_KEY` / `KTQ_TMAP_APP_KEY` | 도시 내 경로 → 실제 노선 (모의 교통은 자동으로 꺼짐) |
| `KTQ_KAKAO_REST_API_KEY` | 장소 검색 → 카카오 |

키를 넣은 뒤에는 실제 응답 형식이 어댑터와 맞는지 확인한다: `uv run python -m ktq.probe`

지도는 키 없이 OpenFreeMap 벡터 타일을 쓴다. 다른 지도 스타일은 `apps/web/.env.local`의 `NEXT_PUBLIC_MAP_STYLE_URL`, 경로선 서버는 `apps/api/.env`의 `KTQ_OSRM_CAR_URL`·`KTQ_OSRM_FOOT_URL`로 바꾼다(기본은 FOSSGIS 공개 OSRM, 공정 사용).

휴대폰에서 GPS("현재 위치")와 PWA 설치를 테스트하려면 HTTPS가 필요하다. `pnpm dev --experimental-https`를 쓰거나 터널을 이용한다.

## 테스트

```bash
cd apps/api && uv run pytest && uv run ruff check . && uv run ruff format --check .
cd apps/web && pnpm lint && pnpm typecheck && pnpm build
```

GitHub Actions(`.github/workflows/ci.yml`)가 push·PR마다 같은 검사를 돌린다.

## 공개 배포 시 주의

- **API 키는 서버(`apps/api/.env`)에만** 둔다. 브라우저로 나가는 키는 도메인을 제한하는 카카오 지도 JS 키(`NEXT_PUBLIC_KAKAO_MAP_KEY`)뿐이다.
- **공개 무료 서버**: 기본 지도(OpenFreeMap)와 경로선(FOSSGIS OSRM)은 공정 사용만 허용한다. 사용자가 많아지면 지도는 자체 호스팅 스타일로(`NEXT_PUBLIC_MAP_STYLE_URL`), 경로선은 자체 OSRM으로 바꾸거나 끈다(`KTQ_OSRM_CAR_URL=`·`KTQ_OSRM_FOOT_URL=`).
- **API 호출 한도**: 계획 하나가 TAGO·ODsay·TMAP을 여러 번 호출한다. TAGO 결과는 캐시하지만, 공개 서버라면 리버스 프록시에서 요청 빈도를 제한하는 것이 좋다.
- **약관**: 카카오·ODsay는 결과 저장을 금지하므로 앱은 이들의 결과를 캐시하지 않는다. 데이터 출처 표시(지도 하단)를 지우지 않는다.

## 라이선스

코드는 [MIT](LICENSE). 앱에 들어 있는 지도·경로 데이터는 각자의 라이선스를 따른다: OpenStreetMap 기반 데이터(`korea.pmtiles`, `shapes.json.gz`)는 ODbL, Natural Earth는 퍼블릭 도메인, Noto Sans 글리프는 OFL. 자세한 내용은 [NOTICE.md](NOTICE.md).

## 로드맵

자세한 내용은 [docs/status.md](docs/status.md).

1. 실제 키로 어댑터 검증 (`python -m ktq.probe`), TAGO 역·터미널 이름 보정
2. 시내버스 릴레이 실제 데이터: 시 경계를 넘는 시내버스 환승 체인
3. 고속·시외버스 노선을 TAGO 실제 노선 목록으로, 여객선 운항 스케줄 연동
4. 실시간 상태로 재계획 자동 제안: TAGO 버스·고속버스 도착 정보, 여객선 운항 상태
5. 계정 동기화(여러 기기 간 계획 공유), 푸시 알림(막차·환승 임박)
