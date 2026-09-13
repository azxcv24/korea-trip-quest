# Korea Trip Quest

"시내버스만으로 전국일주", "기차만으로 해안선 일주"처럼 **이동수단 제약을 걸고** 떠나는 국내 여행 플래너.
구간마다 주 경로와 백업 경로를 미리 준비하고, 이동 중 문제가 생기면 현재 위치에서 남은 일정을 다시 계획한다.
모바일·태블릿·PC 모두 지원하는 PWA이며, 저장한 계획과 백업 경로는 오프라인에서도 볼 수 있다.

## 기능

- **목표**: 테마(전국일주, 해안선 일주, 동해안 7번 국도, 제주 시내버스 일주, 일반열차 여행) 또는 직접 고른 경유지. 방문 순서 자동 최적화(OR-Tools)
- **제약**: 허용 이동수단, 한 번에 걷는 최대 거리, 하루 이동 가능 시간대, 환승 여유, 구간당 최대 환승
- **플랜**: 구간별 주 경로 + 백업 경로. 백업은 서로 다른 실패 상황에 대비해 고른다 (결행 → 다른 노선, 놓침 → 같은 노선 다음 편). 막차 이후에는 숙박 후 다음 날 출발로 자동 분할
- **재계획**: 놓침·결행·지연·경유지 불가 → 현재 위치·시각 기준으로 남은 일정 재탐색. 결행 노선 제외, 경유지 건너뛰기, 제약 완화 지원
- **오프라인**: 계획은 기기(IndexedDB)에 저장. 연결이 없어도 계획 열람과 백업 경로 전환 가능

## 구조

```
apps/
  api/   FastAPI (Python 3.12, uv) — 제약 검증 · 플래너 · 경로 제공자 어댑터
  web/   Next.js 16 (TypeScript, Tailwind v4) — 반응형 PWA
docs/
  api-research.md   국내 지도·대중교통 API 조사와 역할 분담
```

```
TripRequest ─▶ Planner ─┬─▶ RouteProvider[] (Mock / Kakao / TMAP / ODsay / TAGO 시간표 그래프)
                        │        │ 후보 경로
                        │        ▼
                        ├─ constraints.violations()  ← 제약은 API 파라미터가 아니라 여기서 강제
                        ├─ score() → 주 경로
                        └─ pick_backups() → 백업 경로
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

API 키가 없으면 **모의 교통망(Mock provider)**으로 동작한다. 모의 교통망의 시간표·요금은 모두 가짜 데이터다.

휴대폰에서 GPS("현재 위치")와 PWA 설치를 테스트하려면 HTTPS가 필요하다. `pnpm dev --experimental-https`를 쓰거나 터널을 이용한다.

## 테스트

```bash
cd apps/api && uv run pytest && uv run ruff check .
cd apps/web && pnpm lint && pnpm build
```

## 로드맵

1. 실제 제공자 연동: Kakao 로컬 검색·대중교통 경로(도시 내), TMAP 대중교통(도시 간 검증)
2. TAGO 열차·고속·시외버스 시간표를 캐시해 자체 시간표 그래프로 도시 간 경로 생성
3. 실시간 상태로 재계획 자동 제안: TAGO 버스·고속버스 도착 정보, 여객선 운항 상태
4. 시내버스 릴레이 탐색: 시 경계를 넘는 시내버스 환승 체인
5. 계정 동기화(여러 기기 간 계획 공유), 푸시 알림(막차·환승 임박)
