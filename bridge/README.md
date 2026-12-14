# 라즈베리파이 프린트 브릿지

아이패드에서 **Check in** 을 누르면, 아이패드가 이름표를 그리고 Brother 인쇄
명령까지 만들어 이 브릿지로 바로 보냅니다. 브릿지는 받은 바이트를 프린터의
9100 포트로 넘기고, 프린터 상태(용지 없음, 커버 열림 등)를 아이패드에 돌려줍니다.

```
아이패드 ──HTTPS (같은 와이파이)──▶ 라즈베리파이 ──TCP 9100──▶ QL-820NWBc
```

의존성 없는 Node 스크립트 하나(`bridge.mjs`)입니다. 브릿지는 **라즈베리파이에서**
돌아갑니다. Mac이나 Windows는 SD카드를 굽고 파이에 SSH로 접속하는 데만 씁니다.

## 이 문서를 읽는 법

- `<사용자>`, `<파이IP>` 처럼 꺾쇠로 감싼 부분은 **꺾쇠까지 지우고** 실제 값으로
  바꿉니다. `ssh <bethel-dev>@...` 처럼 꺾쇠를 그대로 치면 bash가 파일로 읽어서
  `No such file or directory` 가 납니다. 올바른 예: `ssh bethel-dev@starlight-pi.local`
- `192.168.1.60` 은 **예시 주소**입니다. 파이의 실제 IP는 파이에서 `hostname -I` 로
  확인합니다 (첫 번째 `192.168.x.x` 또는 `10.x.x.x`).
- 명령마다 **어디서 실행하는지** 적어 두었습니다. 프롬프트로 구분합니다.

  | 프롬프트 | 지금 있는 곳 |
  |---|---|
  | `bethel-dev@starlight-pi:~ $` | 라즈베리파이 (SSH 접속 중) |
  | `PS C:\Users\...>` | Windows PowerShell |
  | `이름@MacBook ~ %` | Mac 터미널 |

  파이에서 나와 내 컴퓨터로 돌아가려면 `exit`.

---

## 빠른 설치 (권장)

1. **SD카드에 OS 굽기** — Mac 또는 Windows에서
   [Raspberry Pi Imager](https://www.raspberrypi.com/software/)로
   **Raspberry Pi OS Lite (64-bit)** 를 굽습니다.
   - 저장소 선택: **Exclude system drives(시스템 드라이브 제외)는 켠 채로** 두고
     SD카드를 고릅니다. 끄면 컴퓨터 내장 디스크까지 목록에 나와 실수로 지울 수 있습니다.
   - 사용자 설정: 호스트 이름(예: `starlight-pi`), 사용자 이름/비밀번호를 정합니다.
   - Wi-Fi: **SSID는 와이파이 이름**입니다. 파이를 랜선으로 연결하면 건너뜁니다.
     와이파이를 쓴다면 **프린터와 같은 네트워크**(게스트 와이파이 말고)를 넣습니다.
   - **SSH 켜기 (비밀번호 인증)** — 꼭 켜세요. 그래야 모니터 없이 접속할 수 있습니다.
     잊었다면 아래 [SSH를 켜지 않고 구웠을 때](#ssh를-켜지-않고-구웠을-때)를 보세요.

   파이에 SD카드, 랜선(프린터와 같은 공유기), 전원을 꽂고 1~2분 기다립니다.
2. **접속** — 내 컴퓨터에서 (Mac은 **터미널**, Windows는 **PowerShell**):

   ```bash
   ssh bethel-dev@starlight-pi.local
   ```

   `bethel-dev`, `starlight-pi` 는 Imager에서 정한 값으로 바꿉니다. 안 되면 공유기의
   연결된 기기 목록에서 IP를 찾아 `ssh bethel-dev@192.168.x.x`.
3. **한 줄 설치** — 프롬프트가 `bethel-dev@starlight-pi:~ $` 로 바뀐 뒤, **파이에서**
   붙여 넣기:

   ```bash
   bash <(curl -fsSL https://raw.githubusercontent.com/Bethel-Church-of-Oregon/starlight_check_in/main/bridge/install.sh)
   ```

   GitHub에서 파일을 직접 받으므로 내 컴퓨터에서 복사할 것은 없습니다. 프린터 IP 등
   몇 가지를 묻고 (프린터가 여러 대면 `192.168.1.50,192.168.1.51` 처럼 쉼표로), Node 설치 → 브릿지 설치 → 인증서 발급 → 자동 실행 등록 →
   프린터 점검까지 끝냅니다. 마지막에 **브릿지 주소**와 **브릿지 키**가 나옵니다.
   파이 IP를 물으면 보여 주는 기본값을 그대로 쓰면 됩니다.
4. **앱에 입력** — 앱 세팅 → 프린터 탭에 그 두 값을 넣고 저장합니다.
   프린터가 여러 대면 **아이패드마다** 같은 탭의 **이 아이패드의 프린터**에서
   옆에 있는 프린터를 고릅니다 ([프린터 여러 대](#프린터-여러-대)).
5. **아이패드에 인증서 설치** — [7번](#7-아이패드에-인증서-설치)을 따라 합니다.
   설치 스크립트도 마지막에 같은 단계를 안내합니다. 아이패드마다 한 번만 하면 됩니다.
6. 파이 IP를 공유기에서 **고정(DHCP 예약)** 합니다. 바뀌면 인증서가 맞지 않아 인쇄가 멈춥니다.

**여기까지 했다면 아래 수동 설치는 하지 않아도 됩니다.**

같은 명령을 다시 실행하면 설정·키·인증서는 그대로 두고 브릿지만 최신으로
업데이트합니다. 프린터 IP가 바뀌었거나 프린터를 추가할 때도 다시 실행해서 IP 목록만
새로 입력하면 됩니다 (키는 바뀌지 않으므로 앱은 손댈 필요 없음). IP가 그대로인
프린터는 번호와 이름이 유지되므로 아이패드에서 다시 고를 필요가 없습니다.

교회 도메인으로 Let's Encrypt 인증서를 쓰려면(4-A) 스크립트에서 2번을 고른 뒤
4-A를 따라 하세요.

### SSH를 켜지 않고 구웠을 때

다시 구울 필요 없습니다. SD카드의 부트 파티션에 `ssh` 라는 빈 파일을 만들면
파이가 처음 켜질 때 SSH를 켭니다.

**Mac** — SD카드를 꽂은 채로 터미널에서 (다른 USB 저장장치는 빼 두세요):

```bash
part=$(diskutil list external | awk '/Windows_FAT_32/ {print $NF; exit}')
diskutil mount "$part"
vol=$(diskutil info "$part" | awk -F': ' '/Mount Point/ {print $2}')
touch "$vol/ssh" && ls -la "$vol/ssh"
diskutil eject "$(echo "$part" | sed 's/s[0-9]*$//')"
```

"읽을 수 없는 디스크" 경고가 뜨면 **무시**를 누르세요 (파이의 리눅스 파티션입니다).
Imager가 굽고 나서 카드를 꺼내 버리기 때문에 `/Volumes` 에 `bootfs` 가 안 보일 수
있는데, 위 명령이 직접 마운트합니다.

**Windows** — 탐색기에 `bootfs` 드라이브가 보이면 그 안에 확장자 없는 `ssh` 파일을
만듭니다. PowerShell에서 (드라이브 문자는 바꾸세요):

```powershell
New-Item E:\ssh -ItemType File
```

카드를 꺼내 파이에 꽂고 켠 뒤 2번(접속)부터 합니다.

---

# 수동 설치

빠른 설치 스크립트가 하는 일을 손으로 하는 방법입니다. 별도 표시가 없으면 모든
명령은 **파이에서** 실행합니다.

## 1. 준비물

- 라즈베리파이 3B+ 이상 (Zero 2 W도 충분)
- 운영체제: **Raspberry Pi OS Lite (64-bit)** 권장. 파이 공식 OS(데비안 기반)로
  가볍고 파이 하드웨어 지원이 가장 좋습니다. **Ubuntu Server (64-bit)** 도 그대로
  동작합니다 — 아래 명령(`apt`, `systemctl`, `certbot`)은 둘 다 같습니다. 어느 쪽이든
  **64-bit** 로 설치하세요. 최신 Node는 32-bit ARM을 지원하지 않습니다.
- 프린터와 **같은 네트워크**. 가능하면 유선 연결
- **고정 IP** — 공유기에서 파이의 DHCP 예약을 걸어 주세요. 아이패드가 이 주소로
  접속하고, 인증서에도 이 주소가 들어갑니다. 프린터도 마찬가지로 예약해 두세요.

OS 굽기와 SSH 접속은 빠른 설치 1~2번과 같습니다.

## 2. Node 설치

Node 24 LTS를 씁니다(Node 20은 2026년 3월에 지원 종료). 브릿지는 의존성이 없어서
Node 18 이상이면 돌지만, 오래 켜 둘 장비라 지원 기간이 긴 버전이 좋습니다.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node -v      # v24.x
```

## 3. 브릿지 파일 받기

**파이에서** GitHub로부터 직접 받습니다 (권장):

```bash
mkdir -p ~/starlight-bridge && cd ~/starlight-bridge
for f in bridge.mjs make-cert.sh config.example.json starlight-bridge.service; do
  curl -fsSLO https://raw.githubusercontent.com/Bethel-Church-of-Oregon/starlight_check_in/main/bridge/$f
done
ls
```

<details>
<summary>대신 내 컴퓨터의 저장소에서 복사하려면 (scp)</summary>

`scp` 는 **내 컴퓨터에서** 실행합니다. 파이에서 실행하면 파이에는 `bridge` 폴더가
없어서 `stat local "bridge": No such file or directory` 가 납니다. SSH 창에 있다면
`exit` 로 먼저 나오세요.

```powershell
cd C:\경로\starlight_check_in          # Mac: cd ~/경로/starlight_check_in
scp -r bridge <사용자>@<파이IP>:~/starlight-bridge
```

Windows에서 복사하면 줄바꿈이 Windows 형식(CRLF)으로 넘어가서 스크립트가
`: invalid option name: set: pipefail` 로 멈출 수 있습니다. 복사한 뒤 **파이에서**
한 번 정리하세요:

```bash
cd ~/starlight-bridge
sed -i 's/\r$//' *.sh *.mjs *.json *.service
```

</details>

## 4. HTTPS 인증서 — 둘 중 하나

아이패드는 앱을 HTTPS로 받아오고, Safari는 HTTPS 페이지가 평문 `http://`
LAN 주소를 호출하는 것을 막습니다. 그래서 브릿지는 **아이패드가 신뢰하는
인증서**가 꼭 있어야 합니다.

**대부분은 B(자체 인증서)를 쓰면 됩니다.** A는 교회가 직접 관리하는 도메인이 있고,
그 DNS 업체가 certbot을 지원할 때만 해당합니다.

### A. 교회 도메인이 있을 때 (아이패드에 아무것도 설치하지 않음)

예: `print.bethelchurch.org` 를 파이의 LAN IP로 향하게 하고 Let's Encrypt
인증서를 받습니다. DNS 방식으로 인증하므로 파이를 인터넷에 열 필요가 없습니다.

**교회가 소유한 도메인이어야 합니다.** `starlight-check-in.vercel.app` 같은
`*.vercel.app` 주소는 Vercel 소유라 DNS 레코드를 추가할 수 없으므로 쓸 수 없습니다.

먼저 DNS 업체를 확인합니다 (Windows PowerShell 또는 Mac 터미널):

```bash
nslookup -type=NS bethelchurch.org
```

| `nameserver =` 에 보이는 것 | 업체 | certbot 플러그인 |
|---|---|---|
| `cloudflare.com` | Cloudflare | `python3-certbot-dns-cloudflare` (아래 예시 그대로) |
| `awsdns` | AWS Route 53 | `python3-certbot-dns-route53` |
| `google` | Google Cloud DNS | `python3-certbot-dns-google` |
| `digitalocean.com` | DigitalOcean | `python3-certbot-dns-digitalocean` |
| `linode.com` | Linode | `python3-certbot-dns-linode` |
| `domaincontrol.com`, `registrar-servers.com`, `vercel-dns.com`, `squarespacedns.com` 등 | GoDaddy, Namecheap, Vercel, Squarespace 등 | 공식 플러그인 없음 → **B를 쓰세요** |

플러그인이 없는 업체는 90일마다 TXT 레코드를 손으로 넣어야 하고, 한 번 놓치면
인쇄가 멈춥니다.

Cloudflare 예시 (다른 업체는 패키지 이름과 `--dns-cloudflare*` 옵션만 해당
플러그인 것으로 바꿉니다):

1. DNS에 A 레코드 추가: `print` → `<파이IP>` (사설 IP여도 됩니다)
2. 파이에서:

```bash
sudo apt install -y certbot python3-certbot-dns-cloudflare
mkdir -p ~/starlight-bridge/certs

# Cloudflare 대시보드 → My Profile → API Tokens → "Edit zone DNS" 템플릿
echo "dns_cloudflare_api_token = <토큰>" | sudo tee /root/cloudflare.ini
sudo chmod 600 /root/cloudflare.ini

U=$USER; D=print.bethelchurch.org
sudo certbot certonly --dns-cloudflare \
  --dns-cloudflare-credentials /root/cloudflare.ini -d $D \
  --deploy-hook "install -o $U -g $U -m 600 /etc/letsencrypt/live/$D/fullchain.pem /home/$U/starlight-bridge/certs/bridge.crt && install -o $U -g $U -m 600 /etc/letsencrypt/live/$D/privkey.pem /home/$U/starlight-bridge/certs/bridge.key"
```

인증서는 certbot이 자동 갱신하고, deploy-hook이 브릿지 폴더로 복사하며, 브릿지는
한 시간마다 파일을 확인해 **재시작 없이** 새 인증서를 씁니다.

앱에 넣을 브릿지 주소: `https://print.bethelchurch.org:9443`. A를 썼다면 7번
(아이패드 인증서 설치)은 건너뜁니다.

> 이 이름이 교회 와이파이에서 열리지 않으면 공유기의 **DNS rebinding 보호**가
> 공개 도메인이 사설 IP를 가리키는 것을 막고 있는 경우입니다. 공유기 설정에서
> 해당 도메인을 예외로 추가하세요.

### B. 도메인이 없을 때 — 자체 인증서 + 아이패드에 한 번 설치

`192.168.0.131` 같은 공유기 안쪽 주소는 공인 인증서를 받을 수 없습니다. 그래서
교회 전용 **인증 기관(CA)** 을 하나 만들고, 그 CA가 브릿지 인증서를 보증하게 합니다.
아이패드가 이 CA를 한 번 신뢰하면 브릿지를 신뢰합니다.

먼저 파이의 IP를 확인합니다:

```bash
hostname -I
```

첫 번째 `192.168.x.x` 또는 `10.x.x.x` 를 씁니다 (콜론이 들어간 긴 값은 IPv6라 무시).
예를 들어 `192.168.0.131` 이라면:

```bash
cd ~/starlight-bridge
bash make-cert.sh 192.168.0.131 starlight-pi.local
ls certs
```

- `./` 없이 `make-cert.sh` 만 치면 `command not found` 가 납니다. `bash make-cert.sh`
  로 실행하면 실행 권한이 없어도 동작합니다.
- **`sudo` 를 붙이지 마세요.** root 소유 파일이 되어 브릿지가 자기 키를 읽지 못합니다.
- `starlight-pi.local` 은 Imager에서 정한 호스트 이름 + `.local` 입니다. 넣으면 이
  이름으로도 접속할 수 있습니다.

`✓ done` 과 만료일이 나오고, `certs/` 에 세 파일이 생깁니다:

| 파일 | 내용 |
|---|---|
| `ca.crt` | 교회 전용 인증 기관. **아이패드마다 한 번** 설치합니다 (7번) |
| `bridge.crt` | 브릿지 인증서. 위에서 넣은 IP와 이름에만 유효합니다 |
| `bridge.key` | 브릿지 개인키. 파이 밖으로 나가지 않습니다 |

앱에 넣을 브릿지 주소: `https://<파이IP>:9443` (예: `https://192.168.0.131:9443`)

- **파이 IP가 바뀌면** 인증서가 맞지 않아 인쇄가 실패합니다. 공유기에서 이 IP를
  파이에 예약해 두세요. 바뀌었다면 새 IP로 `make-cert.sh` 를 다시 실행합니다.
- 서버 인증서는 825일(약 2년 3개월) 동안 유효합니다(iOS가 허용하는 최대치). 만료
  전에 같은 명령을 다시 실행하면 됩니다. CA를 그대로 쓰므로 **아이패드에 다시
  설치할 필요가 없고**, 브릿지도 자동으로 새 인증서를 불러옵니다. 만료일은
  `openssl x509 -in certs/bridge.crt -noout -enddate`.

아이패드 설치는 브릿지가 실행 중이어야 하므로 5~6번을 마친 뒤 7번에서 합니다.

## 5. 설정

브릿지 키를 하나 만듭니다:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

출력을 복사해 두고:

```bash
cd ~/starlight-bridge
cp config.example.json config.json
nano config.json
```

| 항목 | 값 |
|---|---|
| `printers` | 프린터 목록. 한 대마다 `id`(번호), `name`(화면에 보일 이름), `host`(프린터 IP — 본체 **메뉴 → WLAN/유선 LAN → IP 주소**). 한 대면 하나만 남기고 지웁니다 |
| `key` | 방금 만든 값. 앱 세팅의 **브릿지 키** 에 똑같이 넣습니다 |
| `allowedOrigins` | 앱 주소: `["https://starlight-check-in.vercel.app"]`. 비워두면 모두 허용 |
| `certFile` / `keyFile` | 기본값(`certs/bridge.crt`, `certs/bridge.key`) 그대로 |

`allowedOrigins` 주의:

- 예시 파일의 `https://your-app.vercel.app` 을 그대로 두면 실제 앱의 요청을 거부해서
  인쇄가 실패합니다.
- `http://localhost:4900` 은 개발 컴퓨터용이라 교회 파이에서는 지웁니다.
- 끝에 `/` 를 붙이지 않습니다. 따옴표, 대괄호, 줄 끝 쉼표는 그대로 둡니다.

저장: **Ctrl+O** → **Enter**, 나가기: **Ctrl+X**.

`key` 는 앱을 여는 누구에게나 보이는 값이라 비밀번호가 아닙니다. 교회 와이파이의
다른 기기가 마음대로 인쇄하지 못하게 막는 정도의 역할입니다. 프린터 IP를 앱이
아니라 브릿지에 두는 이유도 같습니다 — 브라우저가 브릿지에게 엉뚱한 주소로
연결하라고 시킬 수 없어야 합니다.

## 6. 실행 확인

```bash
node bridge.mjs --status
# [1] 프린터 1 — 192.168.1.50:9100
#   용지: 62 mm continuous
#   상태: 정상
# [2] 프린터 2 — 192.168.1.51:9100
#   용지: 62 mm continuous
#   상태: 정상

node bridge.mjs          # 7번이 끝날 때까지 실행해 둡니다
```

실행하면 이렇게 나옵니다:

```
Bethel Starlight print bridge v2.1.0
  listen   https://0.0.0.0:9443
  printer  [1] 프린터 1 — 192.168.1.50:9100
  printer  [2] 프린터 2 — 192.168.1.51:9100
  key      설정됨
  origins  https://starlight-check-in.vercel.app
```

| 줄 | 뜻 |
|---|---|
| `https` | 인증서를 불러왔습니다. `http` 로 나오면 `certs/` 와 `certFile`/`keyFile` 을 확인 |
| `0.0.0.0` | 파이의 모든 네트워크에서 접속을 받는다는 뜻. 어디에 입력하는 주소가 **아닙니다**. 앱과 아이패드는 `https://<파이IP>:9443` 을 씁니다 |
| `printer` | `config.json` 의 프린터마다 한 줄: 번호, 이름, IP. 9100은 프린터의 인쇄 포트 |
| `key 설정됨` | 브릿지 키가 들어 있습니다 |
| `origins` | 앱 주소 하나만 보이면 정상 |

### 프린터 여러 대

파이 한 대(브릿지 하나)가 프린터 여러 대를 맡습니다. 프린터마다 대기열이 따로라서
동시에 인쇄됩니다.

1. 모든 프린터를 같은 네트워크(허브/공유기)에 연결하고 **IP를 고정**합니다.
2. `config.json` 의 `printers` 에 한 대씩 넣습니다 (또는 설치 스크립트를 다시 실행해
   IP를 쉼표로 입력). `name` 은 체크인 화면에 "입구에서 이름표 인쇄 완료"처럼 나오니
   자리 이름으로 바꿔 두면 좋습니다. 수정 후 `sudo systemctl restart starlight-bridge`.
3. **아이패드마다** 앱 세팅 → 프린터 → **이 아이패드의 프린터**에서 옆에 있는 프린터를
   고릅니다. 이 선택은 그 아이패드에만 저장되고 바로 적용됩니다.
   고르지 않은 아이패드는 목록의 첫 번째 프린터로 인쇄합니다.

`id` 는 아이패드가 기억하는 값이라 바꾸면 그 아이패드에서 다시 골라야 합니다.
`name` 과 `host` 는 언제 바꿔도 됩니다.

## 7. 아이패드에 인증서 설치

4-B(자체 인증서)를 쓸 때만 합니다. **각 아이패드에 한 번**. 브릿지가 `ca.crt` 를
직접 내려주므로 컴퓨터에서 파일을 옮길 필요가 없습니다.

준비: 브릿지가 실행 중이고(6번 또는 8번), 아이패드가 **파이와 같은 와이파이**에 있어야
합니다. 게스트 와이파이는 보통 파이에 닿지 않습니다. 브라우저는 **Safari**
(Chrome 안 됨).

1. Safari로 `https://<파이IP>:9443/ca.crt` 열기.
   "연결이 비공개로 설정되어 있지 않습니다" → **세부사항 보기** → **이 웹 사이트 방문**.
   아직 인증서를 신뢰하지 않아서 뜨는 경고라 이번만 정상입니다.
2. "구성 프로파일을 다운로드하려고 합니다" → **허용**
3. **설정 → 일반 → VPN 및 기기 관리** → 다운로드된 프로파일 → **설치** (아이패드 암호 입력)
4. **설정 → 일반 → 정보 → 인증서 신뢰 설정** → "Bethel Starlight Print Bridge CA" **켜기**

4번을 빠뜨리면 설치만 되고 신뢰는 안 된 상태라 인쇄가 실패합니다.

확인: Safari로 `https://<파이IP>:9443` 을 열어 경고 없이
`{"ok":true,"service":"starlight-print-bridge",...}` 가 보이면 그 아이패드는 끝입니다.
페이지가 아예 안 열리면 브릿지가 꺼져 있거나 다른 네트워크입니다.

브릿지가 내려주는 건 공개용 CA **인증서**뿐이고, 개인키(`ca.key`, `bridge.key`)는
절대 내보내지 않습니다.

## 8. 항상 실행되게

6번에서 띄운 브릿지는 **Ctrl+C** 로 끄고:

```bash
cd ~/starlight-bridge
sed -i "s/USERNAME/$USER/g" starlight-bridge.service
sudo cp starlight-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now starlight-bridge
journalctl -u starlight-bridge -f     # 로그 보기, 나가기는 Ctrl+C
```

이제 파이를 재부팅해도 브릿지가 자동으로 켜집니다.

## 9. 앱에 연결

앱 세팅 → **프린터** 탭에서 **브릿지 주소**(`https://<파이IP>:9443`)와
**브릿지 키**(`config.json` 의 `key`)를 넣고 저장한 뒤 **테스트 인쇄**. 화면 위쪽
상태 칸에 브릿지 연결, 프린터 상태, 들어 있는 용지 폭이 나옵니다.

---

## 자주 막히는 곳

| 증상 | 원인과 해결 |
|---|---|
| `-bash: bethel-dev: No such file or directory` | 꺾쇠(`<bethel-dev>`)를 그대로 쳤습니다. 꺾쇠를 지우세요 |
| `scp: stat local "bridge": No such file or directory` | 파이에서 `scp` 를 실행했습니다. 3번처럼 파이에서 `curl` 로 받거나, `exit` 후 내 컴퓨터에서 실행 |
| `: invalid option name: set: pipefail` | Windows 줄바꿈(CRLF). 파이에서 `sed -i 's/\r$//' *.sh *.mjs *.json *.service` |
| `make-cert.sh: command not found` | `bash make-cert.sh ...` 로 실행 (`sudo` 없이) |
| 아이패드 Safari에서 경고가 계속 뜸 | 7번의 4단계(인증서 신뢰 설정)를 확인. 또는 파이 IP가 바뀌어 인증서와 맞지 않음 → 4-B 다시 |
| 인쇄 시 `브릿지 키가 맞지 않습니다` | 앱의 브릿지 키와 `config.json` 의 `key` 가 다름 |
| 앱에서 브릿지 연결 실패, Safari로는 열림 | `config.json` 의 `allowedOrigins` 가 실제 앱 주소와 다름 (5번) |
| 서비스가 안 켜짐 | `journalctl -u starlight-bridge -n 30` |

---

## 브릿지 API

| 요청 | 설명 |
|---|---|
| `GET /` | 헬스 체크. 키 불필요 — Safari로 인증서 확인할 때 씀 |
| `GET /ca.crt` | 로컬 CA 인증서(공개용). 키 불필요 — 아이패드 설치용. Let's Encrypt면 404 |
| `GET /status` | 프린터 상태 (`X-Bridge-Key` 필요) |
| `POST /print` | 본문 = Brother 래스터 작업 바이트 (`X-Bridge-Key` 필요) |

`POST /print` 응답: `200` 인쇄됨 · `409` 사람이 손봐야 함(용지, 커버) ·
`502` 프린터에 연결 못 함 · `400` Brother 작업이 아님 · `401` 키 틀림.

프린터는 한 번에 한 연결만 받으므로, 아이패드 여러 대가 동시에 인쇄해도 브릿지가
한 장씩 차례로 보냅니다.
