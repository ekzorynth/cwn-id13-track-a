#!/usr/bin/env bash
# RoadCount · เปิด ปิด และสลับระบบ Serving บนเครื่องที่เช่า (1 โหนด 2 GPU หลัง NGINX :8080)
#
#   cluster.sh start <c1|c2|c3> <baseline|trained>   เปิดหรือสลับแบบ · คืนเมื่อทุก process และ NGINX พร้อม
#   cluster.sh stop-gpu1     SIGKILL ทุก process ของ GPU 1 พร้อมกันโดยไม่บอก NGINX (ทดสอบ Failover)
#                            stdout = {"stop_utc":"...","stopped_upstreams":[...]}
#   cluster.sh start-gpu1    เปิดกลุ่ม GPU 1 กลับโดยไม่แตะ GPU 0 และ NGINX · stdout = {"restart_utc":"..."}
#   cluster.sh status        exit 0 = ครบ · 1 = มีตัวที่ไม่ตอบ · 3 = ไม่ได้เปิด
#   cluster.sh stop          ปิดทั้งหมด (ล็อกคงอยู่ เปิดใหม่แล้วเขียนต่อ)
#
#   c1  GPU 0: 8101 · MAX_BATCH=1        c2  GPU 0: 8101 · MAX_BATCH=32
#   c3  GPU 0: 8101-8104 · GPU 1: 8201-8204 · MAX_BATCH=32
#
# เตรียมเครื่อง: apt-get install -y nginx && pip install -r ai/train/requirements.txt -r ai/serve/requirements.txt
# API key: สร้างครั้งแรกที่ ~/hw/secret/api_key.env (AI_API_KEY=...) หรือใช้ค่าใน env AI_API_KEY ถ้าตั้งไว้ตอนนั้น
#          ผู้เรียกอ่านด้วย  set -a; . ~/hw/secret/api_key.env; set +a
# env: HW_RESULTS HW_DATA HW_WORK (ตาม ai/common/hw.py) · HW_SECRET · WAIT_MS=5 · READY_TIMEOUT=300 · PYTHON · NGINX_BIN
# ซ้อมโดยไม่มี GPU: ใส่ FAKE=1 หน้าทุกคำสั่ง · ไฟล์อยู่ใน /tmp/roadcount-fake (HW_FAKE_ROOT) ไม่ปนกับผลจริง
#          ถ้าเครื่องไม่มี nginx หรือ fastapi จะดาวน์โหลดไว้ในโฟลเดอร์ซ้อม ไม่ติดตั้งลงระบบ
set -uo pipefail

CODE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
FAKE=${FAKE:-0}
ROOT=$HOME/hw
[ "$FAKE" = 1 ] && ROOT=${HW_FAKE_ROOT:-/tmp/roadcount-fake}
export HW_RESULTS=${HW_RESULTS:-$ROOT/results} HW_DATA=${HW_DATA:-$ROOT/data} HW_WORK=${HW_WORK:-$ROOT/work}
SECRET=${HW_SECRET:-$ROOT/secret}
RUN=$HW_WORK/serve                 # pid · ล็อกของ process · state · config ที่ใช้อยู่
STATE=$RUN/state
ACTIVE=$RUN/nginx-active.conf
NGINX_PID=$HW_WORK/nginx.pid
PYTHON=${PYTHON:-python3}
NGINX_BIN=${NGINX_BIN:-}
unset NGINX                        # nginx ใช้ชื่อนี้ส่ง socket ระหว่าง process ถ้าตั้งไว้จะไม่เป็น daemon
PROCS=4                            # process ต่อ GPU ของ c3 ต้องตรงกับ nginx.conf

say() { echo "[cluster] $*" >&2; }
die() { echo "[cluster] ERROR: $*" >&2; exit 1; }
utc_ms() { date -u +%FT%T.%3NZ; }
gpu_of() { echo $(( $1 / 100 - 81 )); }     # 8101 -> 0 · 8203 -> 1
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
health() { curl -s -m 3 "http://127.0.0.1:$1/health" 2>/dev/null; }

# ใช้ cmdline ไม่ใช้ kill -0 เพราะ zombie ใน container ยังตอบ kill -0
server_pid() {
  local pid; pid=$(cat "$RUN/server_$1.pid" 2>/dev/null) || return 1
  tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -q "server\.py $1 " && echo "$pid"
}
nginx_pid() {
  local pid; pid=$(cat "$NGINX_PID" 2>/dev/null) && [ -n "$pid" ] || return 1
  tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -q "$ACTIVE" && echo "$pid"
}

# ---------------------------------------------------------------- เตรียม
find_tools() {
  if [ "$FAKE" = 1 ] && ! "$PYTHON" -c 'import fastapi, uvicorn, cv2' 2>/dev/null; then
    PYTHON=$HW_WORK/venv/bin/python
    if ! "$PYTHON" -c 'import fastapi, uvicorn, cv2' 2>/dev/null; then
      say "โหมดซ้อม: สร้าง venv ที่ $HW_WORK/venv (ครั้งแรกครั้งเดียว)"
      python3 -m venv "$HW_WORK/venv" && "$PYTHON" -m pip install -q -r "$CODE/requirements.txt" opencv-python-headless >&2 \
        || die "สร้าง venv ไม่สำเร็จ"
    fi
  fi
  "$PYTHON" -c 'import fastapi, uvicorn, cv2' || die "ขาดไลบรารี: pip install -r $CODE/requirements.txt"

  local private=$HW_WORK/nginx-deb
  [ -n "$NGINX_BIN" ] || NGINX_BIN=$(PATH=$PATH:/usr/sbin command -v nginx)
  if [ -z "$NGINX_BIN" ] && [ "$FAKE" = 1 ]; then
    NGINX_BIN=$private/root/usr/sbin/nginx
    if [ ! -x "$NGINX_BIN" ]; then
      say "โหมดซ้อม: ดาวน์โหลด nginx ไว้ที่ $private (ครั้งแรกครั้งเดียว)"
      mkdir -p "$private/root"
      ( cd "$private" && { apt-get download nginx; apt-get download nginx-core; } >/dev/null 2>&1
        for d in ./*.deb; do dpkg -x "$d" root; done )
      [ -x "$NGINX_BIN" ] || die "ดาวน์โหลด nginx ไม่สำเร็จ · ติดตั้งเองแล้วระบุ NGINX_BIN=<path>"
    fi
  fi
  [ -n "$NGINX_BIN" ] || die "ไม่พบ nginx: apt-get install -y nginx"
}

ensure_key() {      # ไม่พิมพ์ค่า key ออกจอหรือล็อก
  local key
  if [ ! -s "$SECRET/api_key.env" ]; then
    key=${AI_API_KEY:-$("$PYTHON" -c 'import secrets; print(secrets.token_urlsafe(32))')}
    ( umask 077; mkdir -p "$SECRET"; echo "AI_API_KEY=$key" > "$SECRET/api_key.env" )
    say "สร้าง API key ที่ $SECRET/api_key.env"
  fi
  key=$(sed -n 's/^AI_API_KEY=//p' "$SECRET/api_key.env")
  [[ $key =~ ^[A-Za-z0-9_-]{16,128}$ ]] || die "key ใน $SECRET/api_key.env ต้องเป็น A-Z a-z 0-9 _ - ยาว 16-128 ตัว"
  ( umask 077; echo "set \$hw_api_key \"$key\";" > "$SECRET/api_key.conf" )
  chmod 600 "$SECRET/api_key.env" "$SECRET/api_key.conf"
}

render_conf() {     # พาธเริ่มต้นใน repository คือ /root/hw · บนเครื่องที่เช่าจึงได้ไฟล์เหมือนต้นฉบับทุกไบต์
  local extra=() t
  if [[ $NGINX_BIN == "$HW_WORK"/* ]]; then    # nginx ที่ไม่ได้ติดตั้งลงระบบไม่มี /var/lib/nginx
    mkdir -p "$RUN/tmp"
    extra=(-e "s#^user .*#user $(id -un);#")
    for t in client_body proxy fastcgi uwsgi scgi; do extra+=(-e "/^http {/a\\    ${t}_temp_path $RUN/tmp/$t;"); done
  fi
  sed -e "s#/root/hw/results/#$HW_RESULTS/#g" -e "s#/root/hw/work/#$HW_WORK/#g" -e "s#/root/hw/secret/#$SECRET/#g" \
      ${extra[@]+"${extra[@]}"} "$1"
}

# ---------------------------------------------------------------- process ของโมเดล
start_servers() {   # start_servers <baseline|trained> <max_batch> <process ต่อ GPU> <port...>
  local model=$1 batch=$2 per=$3 port frac=0; shift 3
  [ "$per" -gt 1 ] && frac=$("$PYTHON" -c "print(round(0.85 / $per, 3))")
  for port in "$@"; do port_busy "$port" && die "พอร์ต $port ถูกใช้โดย process อื่น"; done
  for port in "$@"; do
    env -u AI_API_KEY CUDA_VISIBLE_DEVICES="$(gpu_of "$port")" MODEL="$model" MAX_BATCH="$batch" WAIT_MS="${WAIT_MS:-5}" \
        PORT="$port" FAKE="$FAKE" GPU_MEM_FRACTION="$frac" OMP_NUM_THREADS="${OMP_NUM_THREADS:-2}" \
        nohup setsid "$PYTHON" "$CODE/server.py" "$port" > "$RUN/server_$port.log" 2>&1 < /dev/null 9>&- &
    echo $! > "$RUN/server_$port.pid"
  done
}

wait_servers() {    # wait_servers <baseline|trained> <max_batch> <port...> · ตรวจด้วยว่าเป็น process ที่เพิ่งสั่งเปิด
  local model=$1 batch=$2 t0=$SECONDS port h left; shift 2
  left=("$@")
  while [ ${#left[@]} -gt 0 ]; do
    local still=()
    for port in "${left[@]}"; do
      h=$(health "$port")
      if [[ $h == *'"status":"ok"'* ]]; then
        [[ $h == *"\"model\":\"$model\",\"max_batch\":$batch,"* && $h == *"\"gpu\":\"$(gpu_of "$port")\""* ]] \
          || { say "พอร์ต $port ตอบไม่ตรงแบบที่สั่ง: $h"; return 1; }
      elif [ $((SECONDS - t0)) -gt 3 ] && ! server_pid "$port" >/dev/null; then
        say "process พอร์ต $port ล้มตอนเปิด:"; tail -15 "$RUN/server_$port.log" >&2; return 1
      else still+=("$port"); fi
    done
    left=(${still[@]+"${still[@]}"})
    [ ${#left[@]} -eq 0 ] && break
    [ $((SECONDS - t0)) -gt "${READY_TIMEOUT:-300}" ] && { say "หมดเวลา ยังไม่พร้อม: ${left[*]}"; return 1; }
    sleep 0.5
  done
  say "พร้อม $# process ใน $((SECONDS - t0)) วินาที"
}

stop_servers() {
  local f port pid pids=()
  for f in "$RUN"/server_*.pid; do
    [ -e "$f" ] || continue
    port=${f##*server_}; port=${port%.pid}
    pid=$(server_pid "$port") && pids+=("$pid:$port")
  done
  local p alive i
  for p in ${pids[@]+"${pids[@]}"}; do kill "${p%:*}" 2>/dev/null; done
  for i in $(seq 1 60); do
    alive=0
    for p in ${pids[@]+"${pids[@]}"}; do server_pid "${p#*:}" >/dev/null && alive=1; done
    [ $alive = 0 ] && break
    [ "$i" = 50 ] && for p in "${pids[@]}"; do server_pid "${p#*:}" >/dev/null && kill -9 "${p%:*}"; done
    sleep 0.2
  done
  [ "$alive" = 0 ] || die "ปิด process ไม่สำเร็จ"
  rm -f "$RUN"/server_*.pid "$STATE"
}

# ---------------------------------------------------------------- NGINX
activate_nginx() {  # activate_nginx <c1|c2|c3> · reload เปิดไฟล์ล็อกเดิมแบบต่อท้าย จึงไม่ตัดล็อก
  local config=$1 pid i ok=0
  mv "$ACTIVE.new" "$ACTIVE"
  if pid=$(nginx_pid); then
    kill -HUP "$pid"
  else
    port_busy 8080 && { say "พอร์ต 8080 ถูกใช้โดย process อื่น"; return 1; }
    "$NGINX_BIN" -c "$ACTIVE" 9>&- >&2 || return 1
  fi
  for i in $(seq 1 100); do        # worker เก่าอาจยังรับคำขอชั่วครู่หลัง HUP จึงรอให้ตอบแบบใหม่ติดกัน 10 ครั้ง
    if [[ $(health 8080) == *"\"config\":\"$config\""* ]]; then ok=$((ok + 1)); else ok=0; sleep 0.1; fi
    [ $ok = 10 ] && return 0
  done
  say "NGINX ไม่เปลี่ยนเป็นแบบ $config"; tail -5 "$HW_RESULTS/serving/nginx_error.log" >&2
  return 1
}

# ---------------------------------------------------------------- คำสั่ง
cmd_start() {
  local config=${1:-} model=${2:-} conf gpus=1 per=1 batch=32 ports=(8101) weights have g k
  case "$config" in
    c1) conf=nginx_c1.conf batch=1;;
    c2) conf=nginx_c2.conf;;
    c3) conf=nginx.conf gpus=2 per=$PROCS ports=()
        for g in 81 82; do for k in $(seq 1 $PROCS); do ports+=("${g}0$k"); done; done;;
    *) die "ต้องระบุ c1 c2 หรือ c3";;
  esac
  case "$model" in
    baseline) weights=$HW_DATA/yolo11s.pt;;
    trained)  weights=$HW_RESULTS/train/weights/best.pt;;
    *) die "ต้องระบุ baseline หรือ trained";;
  esac
  # ตรวจทุกอย่างให้ผ่านก่อนปิดระบบเดิม
  if [ "$FAKE" = 1 ]; then
    [ "$HW_RESULTS" != "$HOME/hw/results" ] || die "FAKE=1 ห้ามเขียนลง $HOME/hw/results ซึ่งเป็นผลจริง"
  else
    [ -f "${MODEL_PATH:-$weights}" ] || die "ไม่พบ weights ${MODEL_PATH:-$weights}"
    have=$(nvidia-smi -L 2>/dev/null | grep -c '^GPU ')
    [ "$have" -ge "$gpus" ] || die "ต้องใช้ $gpus GPU แต่เครื่องมี $have (ซ้อมโดยไม่มี GPU ใช้ FAKE=1)"
  fi
  mkdir -p "$HW_RESULTS/serving"
  find_tools
  ensure_key
  render_conf "$CODE/$conf" > "$ACTIVE.new"
  "$NGINX_BIN" -t -q -c "$ACTIVE.new" >&2 || die "$conf ไม่ผ่าน nginx -t"

  say "start $config $model · ${#ports[@]} process · MAX_BATCH=$batch"
  trap 'stop_servers; exit 130' INT TERM
  stop_servers
  start_servers "$model" "$batch" "$per" "${ports[@]}"
  wait_servers "$model" "$batch" "${ports[@]}" || { stop_servers; die "เปิด process ไม่ครบ"; }
  activate_nginx "$config" || { stop_servers; die "เปิด NGINX ไม่สำเร็จ"; }
  trap - INT TERM
  # config ที่ใช้จริงเป็นไฟล์ผล ต้องอยู่ใน results/ ขณะรันเพื่อให้ heartbeat บันทึก sha256
  cmp -s "$ACTIVE" "$HW_RESULTS/serving/$conf" || cp "$ACTIVE" "$HW_RESULTS/serving/$conf"
  printf 'CONFIG=%s\nMODEL=%s\nBATCH=%s\nPORTS="%s"\nSTARTED_UTC=%s\n' \
    "$config" "$model" "$batch" "${ports[*]}" "$(utc_ms)" > "$STATE"
  say "READY http://127.0.0.1:8080 -> ${ports[*]}"
}

gpu1_ports() {
  [ -f "$STATE" ] || die "ระบบยังไม่ได้เปิด"
  . "$STATE"
  [ "$CONFIG" = c3 ] || die "แบบ $CONFIG ไม่ใช้ GPU 1"
  GPU1=(); local p
  for p in $PORTS; do [ "$(gpu_of "$p")" = 1 ] && GPU1+=("$p"); done
}

cmd_stop_gpu1() {
  local port pid pids=() t list="" i alive
  gpu1_ports
  for port in "${GPU1[@]}"; do
    pid=$(server_pid "$port") && pids+=("$pid")
    list+="${list:+,}\"127.0.0.1:$port\""
  done
  [ ${#pids[@]} -gt 0 ] || die "กลุ่ม GPU 1 หยุดอยู่แล้ว"
  t=$(utc_ms)
  kill -9 "${pids[@]}"
  for i in $(seq 1 100); do
    alive=0; for port in "${GPU1[@]}"; do server_pid "$port" >/dev/null && alive=1; done
    [ $alive = 0 ] && break; sleep 0.05
  done
  [ $alive = 0 ] || die "process ของ GPU 1 ยังไม่ตาย"
  echo "{\"stop_utc\":\"$t\",\"stopped_upstreams\":[$list]}"
}

cmd_start_gpu1() {
  local port t
  gpu1_ports; find_tools
  for port in "${GPU1[@]}"; do server_pid "$port" >/dev/null && die "พอร์ต $port ยังทำงานอยู่"; done
  t=$(utc_ms)
  start_servers "$MODEL" "$BATCH" "$PROCS" "${GPU1[@]}"
  wait_servers "$MODEL" "$BATCH" "${GPU1[@]}" || die "เปิดกลุ่ม GPU 1 กลับไม่สำเร็จ"
  echo "{\"restart_utc\":\"$t\"}"
}

cmd_status() {
  [ -f "$STATE" ] || { echo "DOWN"; return 3; }
  local port h bad=0
  . "$STATE"
  echo "config=$CONFIG model=$MODEL max_batch=$BATCH started=$STARTED_UTC fake=$FAKE"
  for port in $PORTS; do
    h=$(health "$port"); [[ $h == *'"status":"ok"'* ]] || bad=$((bad + 1))
    echo "  127.0.0.1:$port gpu$(gpu_of "$port") pid=$(server_pid "$port" || echo -) ${h:-ไม่ตอบ}"
  done
  h=$(health 8080); [[ $h == *"\"config\":\"$CONFIG\""* ]] || bad=$((bad + 1))
  echo "  nginx :8080 pid=$(nginx_pid || echo -) ${h:-ไม่ตอบ}"
  [ "$FAKE" = 1 ] || nvidia-smi --query-gpu=index,memory.used,utilization.gpu --format=csv,noheader | sed 's/^/  gpu /'
  [ $bad = 0 ] && echo "OK" || { echo "PROBLEM: $bad ตัวไม่ตอบ"; return 1; }
}

cmd_stop() {
  local pid i
  if pid=$(nginx_pid); then        # ปิดประตูก่อน โดยให้คำขอที่ค้างจบ
    kill -QUIT "$pid"
    for i in $(seq 1 50); do nginx_pid >/dev/null || break; sleep 0.2; done
    nginx_pid >/dev/null && kill -TERM "$pid"
  fi
  stop_servers
  say "ปิดแล้ว"
}

cmd=${1:-}; [ $# -gt 0 ] && shift
case "$cmd" in
  start|stop|stop-gpu1|start-gpu1)
    mkdir -p "$RUN" || exit 1
    exec 9> "$RUN/lock"; flock -n 9 || die "มี cluster.sh อีกคำสั่งกำลังทำงาน"
    "cmd_${cmd//-/_}" "$@";;
  status) cmd_status;;
  *) sed -n '2,23p' "$0" >&2; exit 2;;
esac
