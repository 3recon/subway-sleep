# 지하철 하차 알람 (앱인토스 미니앱)

타는 역과 내리는 역을 고르면 가장 빠른 길(또는 덜 갈아타는 길)을 찾고, 실시간 열차 정보로 내 열차를 자동으로 찾아 갈아탈 역과 내릴 역에서 깨워 줘요. 경유역으로 길을 직접 정할 수 있고, 자주 쓰는 길은 즐겨찾기에 넣어요. 화면을 꺼도 토스 푸시로 알려요.

## 실시간 데이터

모든 정보는 서울시 실시간 지하철 API(`SEOUL_API_KEY`) 한 가지에서 와요. 공식 시간표 파일은 쓰지 않아요.

- **노선도**: 하루 한 번 실시간 도착정보(`realtimeStationArrival/ALL`)를 받아 역, 방향별 이웃 역, 환승역을 모아 `data/network.json`에 저장해요. 운행 중인 열차가 있는 역만 들어오니 첫 실행은 열차 운행 시간에 하세요.
- **역간 시간**: 알람을 위해 조회한 열차 위치(`realtimePosition`)에서 같은 열차가 이웃 역에 닿기까지 걸린 시간을 재서, 구간마다 최근 값을 더 크게 반영해 계속 고쳐요. 지연이 생기면 길 찾기와 남은 시간에 바로 반영돼요. 아직 재지 않은 구간은 그 노선에서 잰 평균, 그것도 없으면 2분으로 계산해요.
- **내 열차 위치**: 타고 있는 노선만 약 20초마다 조회해요.

키가 없으면 2·3·4호선 일부로 만든 개발용 노선도와 모의 열차로 동작해요.

## 실행

    npm install
    npm run server   # 열차 추적·푸시 서버 (8787)
    npm run dev      # 화면 http://localhost:5173
    npm test

설정은 `.env`에 적어요(항목 설명은 `.env.example`). `SEOUL_API_KEY`를 비우면 역당 15초짜리 모의 데이터로, `PUSH_DRY_RUN=1`이면 푸시를 보내지 않고 서버 로그에만 남겨요.

## 구조

- `shared/network.ts` 실시간 도착정보로 노선도 만들기, 개발용 노선도
- `shared/route.ts` 최단 경로(빠른 길·덜 갈아타는 길·경유역)
- `shared/engine.ts` 열차 자동 매칭, 위치 보정, 환승, 알람 판단
- `server/trains.ts` 서울시 API 조회(노선별 약 20초 캐시, 하루 호출 한도), 역간 시간 학습
- `server/rides.ts` 앱이 꺼져 있어도 열차를 추적해 푸시 시점을 정함
- `server/toss.ts` 토스 푸시 API(mTLS)
- `src/` 화면 (React 18, shadcn/ui, Tailwind CSS 4)

## 토스 푸시 켜기

1. 앱인토스 콘솔에서 미니앱을 만들고 `apps-in-toss.config.ts`의 `appName`을 같은 이름으로 바꿔요.
2. 콘솔 > 개발 > mTLS 인증서에서 인증서를 받아 `certs/`에 넣고, `.env`의 `TOSS_CERT_PATH`, `TOSS_KEY_PATH`에 경로를 적어요. 개인 키는 공유하거나 커밋하지 마세요.
3. 콘솔 > 푸시알림에서 알림 동의문을 먼저 만들어요.
   - 이름: 하차 알림
   - 발송 시점(특정 조건 충족): 사용자가 설정한 내릴 역에 가까워졌을 때
4. 이어서 기능성 캠페인(직접 API로 발송)을 만들고 동의문을 연결해 검수를 요청해요.
   - 제목: `하차 알림`
   - 내용: `곧 {{station}}역이에요. 내릴 준비를 해 주세요.`
   - 변수 이름은 반드시 `station`
   - 발송 코드: `{appName}-arrive` → `.env`의 `TOSS_TEMPLATE_CODE`
5. `.env`의 `PUSH_DRY_RUN`을 비우고 서버를 다시 시작해요. 로그에 `푸시 on`이 보이면 돼요.
6. 출시 전 QR 테스트에서는 업로드한 번들의 deploymentId를 `TOSS_TEST_DEPLOYMENT_ID`에 넣고, 출시하면 비워요.

## 배포

1. 서버를 항상 켜져 있는 곳에 HTTPS로 올리고 `ALLOWED_ORIGINS`에 `https://<appName>.apps.tossmini.com,https://<appName>.private-apps.tossmini.com`을 넣어요. 진행 중인 알람은 `data/rides.json`에 저장되니 서버는 한 대만 띄워요.
2. `.env.production.local` 파일에 `VITE_API_BASE=https://서버주소`를 적고 `npm run build`로 만든 `.ait` 파일을 콘솔에 올려요.
