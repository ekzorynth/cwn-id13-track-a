#!/usr/bin/env bash
# วัดผลทั้งหมดตามลำดับของโจทย์ · รันบนเครื่องที่เช่าหลังเทรนเสร็จ
#
#   run.sh eval       c3 baseline แล้ว c3 trained: validation + ชุดวัดผลลับ -> ตั้ง PHASE เป็น serve เมื่อจบ (ทำขั้น C1 ต่อ)
#   run.sh load       c1 -> c2 -> c3 ด้วยโมเดลที่เทรน (ราว 35 นาที)
#   run.sh failover   ต่อจาก load โดย c3 ยังเปิดอยู่ แล้วเขียน summary.json และตรวจไฟล์ผล
#   run.sh all --rehearsal     ซ้อมทุกขั้นโดยไม่มี GPU ใน /tmp/roadcount-fake (HW_FAKE_ROOT) · REHEARSAL_SCALE=1 = เวลาเต็ม
set -euo pipefail
AI=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PY=${PYTHON:-python3}
stage=${1:-}; mode=${2:-}
case "$stage:$mode" in
  eval:|load:|failover:|eval:--rehearsal|load:--rehearsal|failover:--rehearsal|all:--rehearsal) ;;
  *) sed -n '2,8p' "$0" >&2; exit 2;;
esac
if [ -n "$mode" ]; then
  export FAKE=1 HW_FAKE_ROOT=${HW_FAKE_ROOT:-/tmp/roadcount-fake}
fi
cluster() { bash "$AI/serve/cluster.sh" "$@"; }
py() { "$PY" "$AI/$@" $mode; }

do_eval() {
  py loadgen/protocol.py phase eval
  for model in baseline trained; do
    cluster start c3 $model
    py eval/run_eval.py --set val --model $model
    py eval/run_eval.py --set hidden --model $model
  done
  py eval/compare.py
  touch "${HW_WORK:-$([ -n "$mode" ] && echo "$HW_FAKE_ROOT/work" || echo "$HOME/hw/work")}/hold"; sleep 8    # หยุดจับภาพ แล้วรอ heartbeat บันทึกภาพสุดท้ายในช่วง eval
  py loadgen/protocol.py phase serve
}
do_load() {
  py loadgen/protocol.py phase load
  for config in c1 c2 c3; do
    cluster start $config trained
    py loadgen/loadgen.py --config $config
  done
}
do_failover() {
  py loadgen/failover.py
  py loadgen/summarize.py
  py eval/check.py
}

if [ "$stage" = all ]; then
  cluster stop
  results=${HW_RESULTS:-$HW_FAKE_ROOT/results}
  [ ! -e "$results" ] || mv "$results" "$results.$(date -u +%Y%m%dT%H%M%S)"    # เก็บผลซ้อมรอบก่อน ไม่ลบ
  trap 'cluster stop' EXIT
  do_eval; do_load; do_failover
else
  "do_$stage"
fi
