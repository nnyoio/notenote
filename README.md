# 스쿨패스

학교 공용 노트북 대여 웹앱입니다. 팀원이 올린 학생 화면과 관리자 화면, API가 `student_app`에서 함께 실행됩니다.

## 로컬 실행

Node.js 22.12 이상에서 실행합니다.

```sh
cd student_app
npm ci
npm run dev
```

학생 화면은 `http://localhost:5173`, 관리 화면은 `http://localhost:5173/admin`입니다. 시작 스크립트가 로컬 D1 데이터베이스에 스키마를 적용합니다.

## 학교 계정과 관리자 설정

`student_app/.dev.vars`를 만들고 다음 값을 실제 설정으로 채웁니다. `.dev.vars`는 Git에서 제외됩니다. 관리자 화면은 비밀번호로 로그인합니다. 서버에는 솔트가 들어간 검증 해시를 설정합니다.

```dotenv
APP_ORIGIN=http://localhost:5173
SCHOOL_DOMAIN=school.example
GOOGLE_CLIENT_ID=Google에서 발급한 웹 OAuth 클라이언트 ID
GOOGLE_CLIENT_SECRET=Google에서 발급한 클라이언트 보안 비밀
ADMIN_PASSWORD_HASH=관리자 비밀번호 검증 해시
```

관리자 비밀번호를 새로 설정할 때는 충분히 긴 무작위 비밀번호를 비밀번호 관리자에 저장하고, 표준 입력으로 `node scripts/hash-admin-password.mjs`에 전달해 해시를 만듭니다. 출력된 한 줄 전체를 `ADMIN_PASSWORD_HASH`에 넣고 서버를 재시작합니다. 기존 `ADMIN_TOKEN` 설정은 제거합니다.

이 Windows PC에서 생성한 로컬 관리자 비밀번호는 현재 Windows 계정으로 암호화되어 있습니다. `student_app`에서 `.\scripts\copy-local-admin-password.ps1`을 실행하면 직접 붙여넣을 수 있도록 클립보드에 복사됩니다.

Google Cloud의 웹 애플리케이션 OAuth 클라이언트에 `http://localhost:5173/api/auth/google/callback`을 승인된 리디렉션 URI로 등록합니다. 로그인 후 학교의 Google Workspace 도메인을 확인합니다. 실제 서비스에서는 HTTPS 주소를 `APP_ORIGIN`에 넣고 해당 콜백을 등록하며, 실제 D1 데이터베이스를 `DB`에 연결합니다.

관리자 화면에서 노트북을 먼저 등록합니다. 학생이 대여한 기기의 반납을 요청하면 관리자가 실물을 확인하고 **반납 완료**를 눌러 다시 대여 가능하게 합니다. 실제 Windows 잠금·해제는 학교가 관리하는 기기 설정이나 MDM 연동이 필요합니다.

## 학교 운영 시작

관리자 최초 설정은 학교 담당자가 맡습니다. `/admin`에서 아이디 `schoolpass-admin`과 초기 관리자 비밀번호로 로그인한 다음 **관리자 계정**에서 담당 선생님의 학교 Google 이메일을 등록합니다. 등록된 선생님이 관리자 Google 로그인에 처음 성공하면 초기 비밀번호와 기존 초기 세션이 비활성화됩니다. 이후에는 관리자 화면에서 다른 선생님을 등록하거나 권한을 회수할 수 있습니다. 학생 화면과 관리자 화면은 각각 로그인합니다.

학교 노트북마다 관리 화면의 **기기 관리**에서 실물 기기 번호를 등록하고, 학생 화면에서 대여와 반납을 확인합니다. 운영 설정에는 학교가 관리하는 HTTPS 주소, Google OAuth 콜백, Cloudflare D1과 운영 비밀이 필요합니다.

### Windows 로그인 시 스쿨패스 열기

학교 담당자가 지정한 사용자로 Windows에 로그인한 다음 `Win+R`에서 `shell:startup`을 실행합니다. 열린 폴더에 스쿨패스 **운영 HTTPS 주소**를 대상으로 하는 바로 가기를 추가하면 해당 Windows 사용자 로그인 후 기본 브라우저로 열립니다. 여러 학교 기기에 적용할 때는 학교 IT가 관리 정책으로 배포할 수 있습니다. Windows 로그인 전에 접근을 제한해야 하면 학교 IT가 Microsoft Edge 키오스크와 Assigned Access를 별도로 검토합니다.

## 검증

```sh
npm run build
npm run check
```
