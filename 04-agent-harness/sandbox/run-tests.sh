# Prints only the JSON report on stdout, so that output from the code under test
# cannot get mixed into it. If there is no report, prints the log instead.
cd /runner
timeout -s KILL "${TEST_TIMEOUT_SECONDS:-30}" node_modules/.bin/vitest run \
  --config /runner/vitest.config.mjs \
  --reporter=json --outputFile=/tmp/report.json >/tmp/log 2>&1
code=$?
if [ -f /tmp/report.json ]; then cat /tmp/report.json; else tail -c 4000 /tmp/log; fi
exit $code
