# TAGO 중계 (Cloudflare Worker)

공공데이터포털(data.go.kr)의 TAGO 시간표 API를 브라우저가 바로 부르지 못할 때(설정 화면의 연결 확인에서
`연결 실패: 네트워크 오류 또는 브라우저 접근 차단(CORS)`) 쓰는 작은 중계다. 앱이 쓰는 세 서비스
(`TrainInfoService`·`ExpBusInfoService`·`SuburbsBusInfoService`)의 GET 요청만 그대로 넘기고 응답에
CORS 헤더를 붙인다. 키는 저장하지 않는다 — 각자 앱에 넣은 서비스 키가 data.go.kr로 갈 때와 똑같이
요청 주소에 실려 지나간다.

## 배포 (무료 플랜으로 충분)

```sh
cd workers/tago-relay
npx wrangler login
npx wrangler deploy
```

배포가 끝나면 나오는 `https://tago-relay.<계정>.workers.dev` 주소를 앱의 **API 키 설정 → TAGO 중계 주소**에
넣는다.

남이 내 중계를 쓰지 못하게 하려면 `wrangler.toml`의 `ALLOWED_ORIGINS`에 앱 주소(예:
`https://<user>.github.io`)를 넣고 다시 배포한다. 브라우저 밖에서 오는 요청은 Origin을 속일 수 있으니
완전한 차단은 아니지만, 중계는 각 요청에 실린 키만 쓰므로 내 키가 새지는 않는다.
