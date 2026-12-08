# VANTA — 빛을 먹는 것

끝없이 이어지는 좁은 복도에서, 통로를 꽉 채운 채 흘러오는 **빛을 반사하지 않는 검은 액체 괴물**을 피해
퓨즈 세 개를 찾아 엘리베이터로 탈출하는 1인칭 공포 게임입니다. 브라우저에서 실행됩니다 (Three.js).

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
| E / 클릭 | 상호작용 (퓨즈, 문) |
| Esc | 일시정지 |

## 게임 규칙

- 막다른 길 끝 퓨즈함에서 퓨즈 3개를 빼서, 엘리베이터 옆 전원 패널에 끼운다.
- 전원이 들어오면 엘리베이터가 올라오는 13초 동안 큰 소음이 괴물을 부른다. 버티고 타면 탈출.
- 괴물 몸에 닿으면 끝. 복도를 꽉 채우므로 옆으로 피할 수 없다. 돌아가는 길을 찾아야 한다.
- 괴물은 소리(달리기 발소리, 문 소리)를 듣고, 밝은 곳에 있거나 손전등을 켜면 더 멀리서 알아챈다.
- 벽장 문을 닫으면 시선을 끊을 수 있다. 다만 괴물은 액체라 문을 그대로 스며 통과한다.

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
  monster/monster.js   액체 몸체(트레일 기반 튜브), 머리, 비대칭 눈, AI
  monster/shaders.js   반타블랙(무조명) 셰이더, 눈 셰이더
  game/objects.js      문, 퓨즈함, 전원 패널, 엘리베이터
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
