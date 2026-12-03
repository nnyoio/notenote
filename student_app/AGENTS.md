# 스쿨패스

학교 공용 노트북 대여 앱입니다. 학생 화면은 `src/pages/Home.tsx`와 `src/pages/StudentLoans.tsx`, 학교 관리자 화면은 `src/pages/Admin.tsx`에 있습니다. 개발 및 Google OAuth 설정은 상위 README를 참고합니다.

학생 계정 확인과 대여 권한은 Worker에서 확인합니다. 대여 가능 여부는 D1의 활성 대여 기록을 기준으로 하며 관리자가 기기 반납을 확인합니다. 앱은 Google 비밀번호를 입력받거나 저장하지 않습니다.
