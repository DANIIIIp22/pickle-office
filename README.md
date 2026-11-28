# 🖍️ 떡잎마을 다몽이 비서실

짱구(크레용 신짱) 감성의 **1인 비서실 웹페이지**예요. 크림색 벽과 마루, 삐뚤빼뚤 크레파스 선, 콩콩 뛰는 초록색 `ㅍ` 캐릭터 **피클**이 방 안을 돌아다니며 오늘 할 일을 알려줘요.

- 📋 진행 중인 일 보드 — 피클이 챙기고 있는 일정과 작업 상태
- 🔒 잠금 화면 — 이메일·비밀번호로만 들어올 수 있어요 (로그인 전에는 방·할 일·메모가 모두 숨겨져요)
- 🏠 비서실 풍경 — 책상 · 메모 보드 · 간식 코너 · 우체통 존을 누르면 피클이 이동하고 말풍선으로 말을 걸어요
- 💬 비서실 메모 & 채팅창 — 남긴 메모를 기기에 저장하고, Supabase를 연결하면 피클이 실시간으로 읽고 답장해요

휴대폰(iPhone)과 데스크톱 모두에서 보기 좋도록 모바일 퍼스트로 만들었어요.

## 파일 구성

| 파일 | 설명 |
| --- | --- |
| `index.html` | 페이지 마크업 |
| `style.css` | 크레파스풍 스타일 |
| `app.js` | 방 캐릭터 인터랙션 + 로그인(잠금 화면) + 메모/실시간 DB 로직 |
| `config.json` | `supabaseUrl` / `supabaseKey` 설정 |
| `README.md` | 이 문서 |

## 🔒 잠금 화면 (로그인해야 들어와요)

페이지를 열면 **짱구풍 잠금 카드**만 보여요. 방·할 일 보드·메모는 로그인하기 전까지 숨겨져 있어요.

- **로그인** (기본 탭): 이메일 + 비밀번호 → `POST {supabaseUrl}/auth/v1/token?grant_type=password`
- **처음 비밀번호 설정**: 이메일 + 비밀번호 → `POST {supabaseUrl}/auth/v1/signup`
- 로그인하면 `access_token` / `refresh_token` / `expires_at`이 `localStorage`의 `pickle_office_auth`에 저장돼요(이 기기에만).
- 토큰이 만료되면 `POST {supabaseUrl}/auth/v1/token?grant_type=refresh_token`으로 자동 갱신하고, 그래도 401/403이면 잠금 화면으로 돌아와요.
- 오른쪽 위 **🔒 잠금** 버튼을 누르면 저장된 로그인을 지우고 잠금 화면으로 돌아가요.

> 이메일 주소는 코드에 넣지 않았어요. 입력창은 비어 있고 `이메일 입력` 안내만 보여요.

## 실시간 메모 연결 (Supabase)

`config.json`에 Supabase 주소와 publishable key가 들어 있어요.

```json
{
  "supabaseUrl": "https://<project-ref>.supabase.co",
  "supabaseKey": "sb_publishable_..."
}
```

`supabaseUrl`/`supabaseKey`가 비어 있으면 메모는 **그 기기의 브라우저(localStorage)**에만 저장되고 화면에 "임시 저장 모드"라고 표시돼요. 값이 있으면 상태 배지가 **🟢 실시간 DB 연결됨**으로 바뀌고, 4초마다 새 메모를 확인해요.

- 읽기: `GET {supabaseUrl}/rest/v1/office_messages?select=id,created_at,sender,body&order=id.asc`
  헤더 `apikey: <key>`, `Authorization: Bearer <access_token>`
- 쓰기(다몽이): `POST {supabaseUrl}/rest/v1/office_messages`
  헤더 `apikey`, `Authorization: Bearer <access_token>`, `Content-Type: application/json`, `Prefer: return=representation`
  본문 `{"sender":"damongi","body":"메모 내용"}`

### 테이블

`public.office_messages`

| 열 | 형식 | 설명 |
| --- | --- | --- |
| `id` | bigint (identity) | 정렬 기준 |
| `created_at` | timestamptz | 기본값 `now()` |
| `sender` | text | `damongi`(다몽이) 또는 `pickle`(피클) |
| `body` | text | 메모 내용 |

`sender`가 `pickle`인 메시지는 왼쪽 초록 말풍선으로, `damongi`는 오른쪽 노란 말풍선으로 보여요.

### 피클이 답장하는 방법

같은 테이블에 `sender`를 `pickle`로 넣으면 4초 안에 화면에 나타나요.

```bash
curl -X POST "https://<project-ref>.supabase.co/rest/v1/office_messages" \
  -H "apikey: <publishable-key>" \
  -H "Authorization: Bearer <publishable-key>" \
  -H "Content-Type: application/json" \
  -H "Prefer: return=representation" \
  -d '{"sender":"pickle","body":"확인했어요! 오늘도 화이팅 🖍️"}'
```

> 🔒 `office_messages` 테이블은 RLS가 켜져 있고 `anon` 권한이 회수돼 있어요. 로그인한 사용자 토큰이 없으면 읽기도 쓰기도 401로 막혀요. 피클이 답장을 넣을 때도 로그인 토큰(또는 service_role 키)을 사용해요.

## 로컬에서 보기

```bash
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 열기
```

`file://`로 열면 `config.json`을 읽지 못해 항상 임시 저장 모드로 동작해요. 로컬 서버로 열어 주세요.

## 배포

GitHub Pages (branch `main`, `/ (root)`)에 그대로 올리면 끝이에요. 빌드 과정이 없어요.

## 참고

- 개인정보(전화번호·생일·계정·주소 등)는 넣지 않았어요. 공개 저장소에 올라가는 페이지예요.
- 폰트는 Google Fonts의 [Jua](https://fonts.google.com/specimen/Jua), [Gaegu](https://fonts.google.com/specimen/Gaegu)를 불러와요. 인터넷이 없으면 시스템 폰트로 보여요.
