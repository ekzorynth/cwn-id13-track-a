#!/bin/bash
# สำรวจตาม CHARTERS.md ด้วย playwright-cli · ใช้: bash run.sh <ไฟล์ OK ไม่มีนามสกุล> <ไฟล์ WARN> · ต้องเปิดเว็บโหมดจำลองไว้ก่อน
cd "$(dirname "$0")"; mkdir -p files .run
ffmpeg -loglevel error -y -f lavfi -i color=c=gray:s=640x640 -frames:v 1 files/base.jpg
for n in "$1" "$2" 'ใบ ทดสอบ 1' 'a&lt;b&gt;' 1 2 3 $(seq 10 29); do cp files/base.jpg "files/$n.jpg"; done
echo hello > files/bad.jpg; : > files/empty.jpg
APP="docker compose --project-directory ../../app"
playwright-cli -s=ex open >/dev/null 2>&1
go(){ { echo "async page => {"; cat helpers.txt "$1.txt"; echo "return o }"; } | sed "s/__OK__/$2/g;s/__WN__/$3/g" > .run/$1.js
  echo "== $1"; playwright-cli -s=ex run-code --filename=.run/$1.js 2>&1 | sed -n '/### Result/,/### Ran/p;/### Error/,/### /p' | grep -v '^###'; playwright-cli -s=ex screenshot --filename=$1.png >/dev/null 2>&1; }
for c in ${ONLY:-ch01 ch02 ch03 ch04}; do go $c "$1" "$2"; done
curl -s -X POST -H 'X-Test-Key: hw-test-key' http://127.0.0.1:3430/api/test/reset >/dev/null
$APP stop -t 1 mock-ai-0 mock-ai-1 2>/dev/null; go ch05a "$1" "$2"; $APP start mock-ai-0 mock-ai-1 2>/dev/null; sleep 11
go ch05b "$1" "$2"; $APP restart -t 1 web 2>/dev/null; until curl -sf http://127.0.0.1:3430/api/health >/dev/null; do sleep 1; done; go ch05c "$1" "$2"
playwright-cli -s=ex close >/dev/null 2>&1; rm -rf files .run .playwright-cli
