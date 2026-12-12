# 아이보의 ACP 통신 계층

[Orca v1.4.304](https://github.com/stablyai/orca/tree/v1.4.304)의 다음 TypeScript 모듈을 원래 경로에서 가져왔다. 원저작권은 Copyright (c) 2026 Lovecast Inc.이며 [MIT 사용 조건](../../../LICENSE)을 따른다.

- `src/main/acp/transport/`의 `acp-json-rpc-peer.ts`, `acp-incoming-requests.ts`, `acp-oversized-lines.ts`, `acp-peer-limits.ts`, `acp-peer-reply.ts`, `acp-pending-calls.ts`, `acp-response-settlement.ts`, `acp-rpc-envelope.ts`, `acp-write-queue.ts`는 그대로 사용한다.
- 같은 폴더의 `acp-errors.ts`에서는 전송에 필요한 오류와 제한 시간 처리만 남겼다. Orca 전용 진단·인증 의존성을 제거하고 시간 한도를 오류 속성에 저장한다.
- `src/main/provider-process/`의 `provider-exit-output-drain.ts`, `provider-output-end.ts`, `provider-stdio-error-boundary.ts`, `provider-stdio-write-queue.ts`와 `src/main/provider-relay/relayed-provider-consumption.ts`를 사용한다.
- `src/shared/concurrency/timer-delay.ts`, `src/shared/json-stream/json-rpc-record-prefix.ts`, `src/shared/json-stream/main-process-ndjson-framer.ts`, `src/shared/schema/lazy-zod-schema.ts`, `src/shared/text/own-retained-string.ts`, `src/shared/text/owned-utf16-suffix.ts`, `src/shared/text/utf8-byte-limits.ts`를 사용한다.

통신에는 `AcpJsonRpcPeer`를 사용한다. 아이보에서 필요한 요청과 응답은 자체 검증한다. Orca의 생성된 프로토콜 스키마, 계정 설정, 인증 토큰, 사용자 세션은 포함하지 않는다. `agy acp`와 Gemini CLI의 실행 옵션은 각각 Orca의 `src/shared/agent-launch/catalog/acp-chat-command-display.ts`, `src/main/gemini/gemini-acp-launch-spec.ts`를 참고했다.
