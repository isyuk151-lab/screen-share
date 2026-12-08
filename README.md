# StreamCord

디스코드 화면공유 스타일의 서버리스 WebRTC 실시간 화면·창·시스템 오디오 공유 웹앱입니다.

## 주요 기능
- 방 코드 생성 및 초대 링크(`?room=코드`) 공유
- 창/화면/탭 선택 + 시스템/창 오디오 동시 송출
- 해상도(720p / 1080p / 1440p / 원본), FPS(15 / 30 / 60), 인코딩 코덱(H.264 / VP8 / VP9) 선택
- 저지연 수신 버퍼(`playoutDelayHint = 0`), 고비트레이트 우선 전송, 실시간 통계 오버레이
- 볼륨 조절, 음소거, Picture-in-Picture(PIP), 전체화면, 다중 방송자 전환, 실시간 채팅

## GitHub Pages 배포 방법
1. 이 저장소 파일 전체를 GitHub `main` 브랜치에 업로드합니다.
2. **Settings → Pages → Build and deployment**에서 아래 중 하나를 선택합니다:
   - **Deploy from a branch** → **`main` / `/docs`** 선택 후 Save
   - 또는 **GitHub Actions** 선택 (`.github/workflows/deploy-pages.yml` 자동 배포)
3. 생성된 `https://<아이디>.github.io/<저장소명>/` 주소로 접속해 사용합니다.
