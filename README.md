# Aibo · 아이보

개인 인스턴스 아마데우스와 프로젝트별 보드, 업무, 음성을 연결하는 작업실입니다. 제품 기준은 [핸드오버 명세](docs/AIBO-HANDOVER-SPEC.md)입니다. [패키지 연결 규약](docs/interfaces.md)과 [고정된 계약](docs/contracts.lock.json)을 함께 확인하세요.

## 실행

```sh
docker compose up -d --build --wait
curl -f http://127.0.0.1:4310/health
docker compose ps
```

기본 구성은 Core와 PostgreSQL, 음성 워커입니다. DB 비밀번호는 최초 시작 시 전용 볼륨에 생성됩니다. DB와 워커는 호스트에 공개되지 않습니다. 외부 기기는 Tailscale Serve로 루프백 Core에 연결합니다. 공인 포트는 열지 마세요. `deploy/.env.example`을 복사할 때 실제 비밀값은 Git에서 제외된 `.env`에만 넣으세요. 종료 시 `docker compose down`으로 데이터를 유지하세요.

## 개발과 검사

Node 22.17 이상에서 `npm ci`, `npm run verify`를 실행합니다. `npm run dev`는 DATABASE_URL이 없으면 개인 SQLite 모드를 사용합니다. PostgreSQL 통합 검사는 테스트 전용 DB에 TEST_DATABASE_URL을 지정해 실행하세요. 계정, 파일, DB 볼륨을 다른 개발 스택과 공유하지 마세요.

## 재사용 경계

자체 구현의 사용 조건은 [MIT](LICENSE)입니다. Orca 원본은 stablyai/orca v1.4.304, 4bc25c26e6925c18d440acee96522eb1917e4468입니다. BlockSuite 엔진은 MIT 표시 패키지로 한정합니다. Plane, Buzz, AFFiNE 애플리케이션 소스를 가져오지 않습니다. Live2D Cubism SDK, 모델과 음성 가중치는 별도 권한으로 준비한 런타임 파일이며 소스와 배포본에서 제외합니다. 지식 데이터는 외부 wiki에 자동으로 게시되지 않습니다.
