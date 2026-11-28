# 🖍️ 떡잎마을 다몽이 비서실

짱구(크레용 신짱) 감성의 **1인 비서실 웹페이지**예요. 크림색 벽과 마루, 삐뚤빼뚤 크레파스 선, 콧노래 나는 초록색 `ㅍ` 캐릭터 **피클**이 방 안을 돌아다니며 오늘 할 일을 알려줘요.

- 📋 진행 중인 일 보드 — 피클이 챙기고 있는 일정과 작업 상태
- 🏠 비서실 풍경 — 책상 · 메모 보드 · 간식 코너 · 우체통 존을 누르면 피클이 이동하고 말풍선으로 말을 걸어요
- 💬 비서실 메모 & 채팅창 — 남긴 메모를 기기에 저장하고, Firebase를 연결하면 피클이 실시간으로 읽고 답장할 수 있어요

휴대폰(iPhone)과 데스크톱 모두에서 보기 좋도록 모바일 퍼스트로 만들었어요.

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 페이지 전체 (HTML + CSS + JS 한 파일, 외부 라이브러리 없음) |
| `config.json` | `{"firebaseUrl": ""}` — 실시간 DB 주소 설정 |
| `README.md` | 이 문서 |

## 실시간 메모 연결하기 (선택)

`config.json`의 `firebaseUrl`이 비어 있으면 메모는 **그 기기의 브라우저(localStorage)**에만 저장되고, 화면에 "임시 저장 모드"라고 표시돼요.

피클이 메모를 읽고 답장하게 하려면 Firebase Realtime Database를 붙이면 돼요.

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만들고 **Realtime Database**를 생성해요.
2. 데이터베이스 URL을 확인해요. 예: `https://my-office-default-rtdb.firebaseio.com`
3. `config.json`을 이렇게 고쳐요.

```json
{
  "firebaseUrl": "https://my-office-default-rtdb.firebaseio.com"
}
```

4. 페이지를 새로 고치면 상태 배지가 **실시간 DB 연결됨**으로 바뀌고, 메모가 `{firebaseUrl}/messages.json` 에 쌓여요.

### 메시지 형식

```json
{
  "text": "@피클 오늘 할 일 정리해줘",
  "ts": 1732752000000,
  "from": "user"
}
```

- `text` : 메모 내용
- `ts` : 밀리초 타임스탬프 (정렬에 사용)
- `from` : `"user"`(다몽이) 또는 `"pickle"`(피클) — `"pickle"`로 넣으면 초록 말풍선으로 보여요

페이지는 5초마다 `GET {firebaseUrl}/messages.json` 을 폴링해서 새 메모를 가져와요. 피클 쪽에서 같은 주소에 `POST` 하면 답장이 바로 화면에 나타나요.

```bash
curl -X POST "https://my-office-default-rtdb.firebaseio.com/messages.json" \
  -H "Content-Type: application/json" \
  -d '{"text":"초코비 사다 드릴게요! 🖍️","ts":1732752000000,"from":"pickle"}'
```

> ⚠️ 공개 저장소 + 공개 DB라면 URL을 아는 사람은 누구나 읽고 쓸 수 있어요. 비밀스러운 내용은 메모에 남기지 말고, 필요하면 Firebase 보안 규칙으로 접근을 제한해 주세요. (예: 읽기/쓰기 모두 막고 서버에서만 접근)

## 로컬에서 보기

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 열기
```

`file://` 로 열면 `config.json` 을 읽지 못해 항상 임시 저장 모드로 동작해요. 로컬 서버로 열어 주세요.

## 배포

GitHub Pages (branch `main`, `/ (root)`)에 그대로 올리면 끝이에요. 별도 빌드 과정이 없어요.

## 참고

- 개인정보(전화번호·생일·계정·주소 등)는 넣지 않았어요. 공개 저장소에 올라가는 페이지예요.
- 폰트는 Google Fonts의 [Jua](https://fonts.google.com/specimen/Jua), [Gaegu](https://fonts.google.com/specimen/Gaegu)를 불러와요. 인터넷이 없으면 시스템 폰트로 보여요.
