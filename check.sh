#!/bin/bash
# Every check, in order. Run after every change; nothing is ever sent.
#   1. unit tests   2. the extension against the test page (mock-wa.html)
#   3. the extension against real WhatsApp Web, Fill, don't send (needs: cd test && npm run login, once)
#   4. the same with "Skip owners I've been in touch with" on: the numbers in config.json "recent" (chats
#      with a message in the last 30 days) must be skipped after the chat is read, with nothing typed
#   5. the same with the WhatsApp tab in the background
set -uo pipefail
cd "$(dirname "$0")"
[ -d test/node_modules ] || (cd test && npm install --silent && npx playwright install chromium)
mkdir -p test/out
status=0
echo "== Unit tests"; node extension/phone.test.js && node extension/bulklib.test.js || status=1
echo "== Test page"
if node test/mock-wa.test.js > test/out/mock.txt 2>&1; then echo "  ✓ $(grep -c '✓' test/out/mock.txt) checks passed"
else status=1; grep -E "ASSERT|Error" test/out/mock.txt | head -5; echo "  ✗ failed, see test/out/mock.txt"; fi
echo "== Real WhatsApp (Fill, don't send)"
node test/real-wa.test.js; r=$?
[ $r -eq 2 ] && echo "  ✗ NOT RUN: the real-WhatsApp check isn't set up (see above)."
[ $r -ne 0 ] && status=1
if [ $r -ne 2 ]; then
  recent=$(node -e 'try{const c=require(require("os").homedir()+"/.wa-sender-multi-test/config.json");process.stdout.write((c.recent||[]).join(","))}catch(e){}')
  if [ -n "$recent" ]; then
    echo "== Real WhatsApp, skip owners in touch recently (Fill, don't send)"
    node test/real-wa.test.js --numbers="$recent" --skip-recent="$recent" || status=1
  else echo "  (no \"recent\" numbers in config.json: the skip-recent check on real chats wasn't run)"; fi
  echo "== Real WhatsApp, tab in the background (Fill, don't send)"
  node test/hidden-wa.test.js || status=1
fi
exit $status
