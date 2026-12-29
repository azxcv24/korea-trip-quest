# 국내 지도·길찾기·대중교통 API 조사 (2026-09 기준)

표기: **[V]** 공식 페이지에서 확인 / **[?]** 미확인·커뮤니티 근거. 가격·쿼터는 바뀌므로 연동 전에 다시 확인할 것.

## 결론 먼저

- **이동수단 제약을 요청 파라미터로 받는 API는 사실상 없다.** ODsay의 도시 내 `SearchPathType`(지하철/버스)이 유일하다. "기차만", "시내버스만" 같은 제약은 **받은 경로를 우리가 걸러내는 방식**으로 처리한다 → `apps/web/src/engine/constraints.ts`의 `violations()`.
- **여러 날에 걸친 일정·숙박 분할은 어떤 API도 제공하지 않는다** → 자체 플래너(`apps/web/src/engine/planner.ts`).
- **열차 지연·운휴 실시간 API가 없다.** 열차 재계획은 사용자 보고("놓침/결행")로 시작한다.
- **Kakao·ODsay는 결과 저장을 금지한다.** 계획 보관·오프라인 백업에는 저장이 허용되는 공공데이터(TAGO 등)로 다시 구성한 데이터를 쓴다.

## 비교표

| API | 쓰임새 | 모드 필터 | 범위 | 실시간 | 무료량/가격 | 약관 핵심 |
|---|---|---|---|---|---|---|
| **ODsay LAB** | 대중교통 경로, 열차·고속·시외 시간표 | `SearchPathType` 0/1/2, `SearchType` 도시내/도시간 [V] | 도시내 + 열차·고속·시외 [V] | 없음 (ID 연동 가이드만) [V] | Basic 30건/일 [V] | 비상업, 결과 저장 금지, 출처 표기 [V] |
| **TMAP 대중교통** | 경로 최대 10개, 요금 | 없음. 응답 mode(BUS/SUBWAY/EXPRESSBUS/TRAIN/AIRPLANE/FERRY)로 필터 [V] | 기차·고속/시외·항공·해운 [V] | 없음. `searchDttm` 미래 시각 검색 [V] | 10건/일 무료, 초과 0.88원/건 [V] | [?] |
| **Kakao Maps** | JS 지도 SDK, 로컬 검색, 대중교통 경로(2026-07 출시) [V] | 없음. 응답 type·차량유형으로 필터 [V] | 도시 내만 [V] | 없음 | 지도 30만/일, 로컬 10만/일, 경로 1,000/일 [V] | 로컬 결과 저장 금지 [V] |
| **Kakao Mobility** | 자동차 경로 | 자동차 전용 [V] | – | – | 1만/일, 초과 8원/건 [V] | 권한 신청 필요로 보임 [?] |
| **Naver Cloud Maps** | 지도, 지오코딩, Directions | 자동차 전용 [V] | – | – | 신규 무료량 [?] | [?] |
| **TAGO (data.go.kr)** | 버스 도착·위치·노선, 열차 시간표, 고속·시외버스 | 서비스별 분리 | 열차·고속·시외 [V], 시외는 **당일 배차만** [V] | 버스 도착, 고속버스 도착 [V] | 개발 10,000/일 [V] | 이용 제한 없음 → 저장 가능 [V] |
| **코레일 열차운행정보** | 운행계획(1개월), 운행실적 | – | 여객열차 | 실시간 아님 [V] | 10,000/일 [V] | 제한 없음 [V] |
| **서울·경기 버스/지하철** | 실시간 도착·위치 | – | 수도권 | 실시간 [V] | 개발 1,000/일 [V] | – |
| **여객선 (해양교통안전공단)** | 운항 스케줄·운항상태 | – | 연안여객선 | 운항상태 [V] | 개발 100/일 [V] | 제한 없음 [V] |
| **KTDB GTFS** | 전국 GTFS | OTP/R5에서 자유 | 모든 수단 [V] | 없음 | 신청제 [?] | 기준일 하루 스냅샷, 비표준 ID [V] |

SRT 시간표·좌석 API는 공공데이터포털에서 찾지 못했다 [V: 목록 기준].

## 역할 분담 (구현 로드맵)

| 역할 | 1차 선택 | 보조 |
|---|---|---|
| 지도 표시 | Kakao Maps JS SDK | 키 없을 때 OSM(Leaflet) |
| 장소 검색 | Kakao 로컬 (저장 금지 → 선택 시 공공데이터 좌표로 매핑) | 내장 지명 사전 |
| 도시 내 경로 | Kakao 대중교통 경로 → 응답 필터 | ODsay(`SearchPathType`), TMAP |
| 도시 간 경로 | **자체 시간표 그래프** (TAGO 열차·고속·시외 + 여객선 스케줄 캐시) | TMAP 대중교통(`searchDttm`)으로 검증 |
| 실시간 상태 | TAGO 버스·고속버스 도착, 여객선 운항상태 | 열차는 사용자 보고 |

## 출처

- ODsay: https://lab.odsay.com/doc/totalPolicy · https://lab.odsay.com/guide/releaseReference
- TMAP: https://transit.tmapmobility.com/docs/routes
- Kakao: https://developers.kakao.com/docs/ko/getting-started/quota · https://developers.kakao.com/docs/ko/kakaomap/rest-api
- Kakao Mobility: https://developers.kakaomobility.com/price/
- Naver Cloud: https://guide.ncloud-docs.com/docs/ko/maps-overview
- TAGO: https://www.data.go.kr/data/15098552/openapi.do · https://www.data.go.kr/data/15098530/openapi.do · https://www.data.go.kr/data/15098541/openapi.do · https://www.data.go.kr/data/15098516/openapi.do
- 코레일: https://www.data.go.kr/data/15125762/openapi.do
- 서울·경기: https://data.seoul.go.kr/dataList/OA-12764/F/1/datasetView.do · https://www.data.go.kr/data/15080346/openapi.do
- 여객선: https://www.data.go.kr/data/15142302/openapi.do · https://www.data.go.kr/data/15142304/openapi.do
- KTDB GTFS: https://www.ktdb.go.kr/www/selectBbsNttView.do?key=45&bbsNo=2&nttNo=3764
