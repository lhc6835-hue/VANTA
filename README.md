# VANTA — 빛을 먹는 것

끝없이 이어지는 좁은 복도에서, 수십 개의 긴 팔로 벽과 천장을 짚으며 기어 오는 **빛을 반사하지 않는 검은 괴물**을 피해
뒤쫓아오는 괴물을 피해 엘리베이터를 타고 한 층씩 더 깊이 내려가는 1인칭 공포 게임입니다. 브라우저에서 실행됩니다 (Three.js).

![미리보기](docs/preview/far.png)

**플레이:** https://vanta.celesta.workers.dev

## 실행

```bash
npm install
npm run dev      # 개발 서버
npm run build    # dist/ 에 정적 빌드
```

배포 (Cloudflare Workers): `CF_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... ./deploy/deploy.sh` — `dist/`를 Worker 스크립트 하나로 묶어 올립니다.

URL 옵션: `?seed=123` 고정 맵, `?q=low|medium|high` 그래픽 품질, `?debug` 디버그 훅(`window.__vanta`).

## 조작

모바일(터치)에서는 왼쪽 화면을 눌러 끌면 가상 조이스틱, 오른쪽 화면 드래그로 시점, 오른쪽 아래 버튼으로 달리기·웅크리기·손전등·사용, 오른쪽 위 버튼으로 일시정지합니다. 가로 화면 전용이며 기본 그래픽 품질은 '낮음'입니다.


| 키 | 동작 |
|---|---|
| WASD | 이동 |
| Shift | 달리기 (스태미나 소모) |
| C / Ctrl | 웅크리기 (조용히 이동) |
| F | 손전등 (배터리 소모, 괴물이 빛을 보고 다가옴) |
| E / 클릭 | 상호작용 (문) |
| Esc | 일시정지 |

## 게임 규칙

- 층마다 목표는 하나, 열려 있는 엘리베이터에 타는 것. 타면 다음 층(B2, B3…)으로 내려간다.
- 갈림길 바닥의 초록 화살표가 엘리베이터 쪽을 가리킨다. 엘리베이터 위에는 초록 비상구 표지가 있고, 기계음이 들린다.
- 층에 들어오고 몇 초 뒤 플레이어 뒤쪽에서 괴물이 깨어나 계속 쫓아온다. 걷는 것보다 빠르고, 전력 질주보다는 느리다.
- 괴물 머리가 지나간 형광등은 그 층에서 다시 켜지지 않는다.
- 층이 깊어질수록 미로가 커지고 괴물이 빨라진다. 괴물 몸에 닿으면 끝. 기록은 도달한 층.

## 구조

```
src/
  config.js            상수, 품질 프리셋
  main.js              부팅, 상태 머신, 게임 루프, HUD
  world/maze.js        미로 생성 (백트래커 + 방 + 기둥 홀 + 루프), BFS 경로, 시선 DDA
  world/textures.js    GPU 절차적 PBR 텍스처 (벽지, 카펫, 천장 타일, 도장, 금속, 확산판)
  world/materials.js   월드 공간 얼룩, 그리드 기반 AO, 젖음 맵 셰이더 주입
  world/level.js       청크 단위 메시 생성 (벽, 바닥, 천장, 걸레받이, 등기구)
  world/lights.js      형광등 상태(깜빡임/고장/괴물 소등) + 그림자 포인트 라이트 풀
  player/player.js     이동, 충돌, 보행 주기 헤드밥, 관성, 호흡, 기울기
  monster/arms.js      양옆의 팔: 바닥·벽·천장을 짚는 IK, 비정상적으로 긴 손가락
  monster/mouth.js     머리 곡면에 감싼 비뚤어진 흑백 입
  monster/monster.js   마디진 등뼈 몸체(트레일 기반), 머리, 비대칭 눈, AI
  monster/shaders.js   반타블랙(무조명) 셰이더, 눈 셰이더
  game/objects.js      문, 엘리베이터, 비상구 표지, 바닥 화살표
  audio/audio.js       Web Audio 실시간 합성 사운드 (외부 에셋 없음)
  fx/post.js           블룸, 색수차, 비네트, 그레인, 사망 연출
```

외부 이미지·사운드 에셋 없이 모든 텍스처와 소리를 코드로 생성합니다.

## 사운드 크레딧

모든 음원은 CC0(퍼블릭 도메인)이며 자세한 목록은 `public/sfx/CREDITS.txt`에 있습니다.

- **Kenney** (kenney.nl): Impact Sounds, RPG Audio, Sci-fi Sounds. 발소리, 문, 삐걱임, 걸쇠, 스위치, 쿵 소리, 벨, 점액음, 폭발음, 모터, 전원음, 스파크
- **OpenGameArt.org**
  - "Narrow Corridors" (tinyworlds): 인게임 배경음
  - "Lost in a bad place" (congusbongus): 공포도에 따라 커지는 긴장 레이어
  - "Deep Humidity" (tinyworlds): 타이틀 배경음

음원 로드에 실패하면 기존 Web Audio 합성음으로 자동 대체됩니다.
