#!/bin/sh
# Runs the test suites side by side: test/run.sh [suite…] (default: all).
# Each has its own server and files; all use the home and keychain under .e2e/, never the user's.
set -eu
cd "$(dirname "$0")/.."
. test/env.sh

suite() {
  name=$1
  files="$E2E/files/$name"
  mkdir -p "$files" "$E2E/shots"
  # The end-to-end flows drive the whole app. They cannot read the environment, so their ports are fixed.
  case $name in
    connection) port=47611 ;;
    browse) port=47612 ;;
    objects) port=47613 ;;
    transfers) port=47614 ;;
    dark) port=47615 ;;
    large) port=47616 ;;
    quit) port=47617 ;;
    inspect) port=47618 ;;
    names) port=47619 ;;
    locked) port=47620 ;;
    main | moves | network | huge) port=0 ;;
    *) echo "No suite is called $name."; exit 1 ;;
  esac
  log="$E2E/$name-server.log"
  : > "$log"
  node test/fake-s3.mjs $port > "$log" 2>&1 &
  server=$!
  trap 'kill $server 2>/dev/null; wait $server 2>/dev/null || true' EXIT
  tries=0
  until grep -q '^http' "$log"; do
    tries=$((tries + 1))
    [ $tries -lt 100 ] || { cat "$log"; exit 1; }
    sleep 0.1
  done

  if [ $port = 0 ]; then
    # A sparse file: 5 GiB and a bit to send, almost nothing on disk.
    [ "$name" != huge ] || mkfile -n 5368721465 "$E2E/files/huge.bin"
    if [ "$name" = main ]; then
      mkdir -p "$files/full"
      (cd "$files/full" && seq 1 10001 | xargs touch)
      head -c 105000000 /dev/urandom > "$files/large.bin"
      # The server names what it got in parts by the hash of each: here 64 MiB and the rest.
      first=$(head -c 67108864 "$files/large.bin" | shasum -a 256 | cut -d " " -f 1)
      rest=$(tail -c +67108865 "$files/large.bin" | shasum -a 256 | cut -d " " -f 1)
      echo "$first,$rest" > "$files/large.sha"
    fi
    PF_S3=$(head -1 "$log") PF_FILES="$files" PF_SUITE=$name \
      isolated "$NSH" test --target macos --headless test/integration
  else
    echo dropped > "$E2E/files/dropped.txt"
    echo retried > "$E2E/files/retried.txt"
    curl -fsS -o /dev/null --data-binary @test/seed.json "http://127.0.0.1:$port/_test/seed"
    # Slow and failing answers that the flows wait for.
    case $name in
      browse) faults='[{"method":"GET","key":"","delay":1500,"times":1}]' ;;
      names) faults='[{"method":"PUT","key":"untitled folder/","delay":2500,"times":2}]' ;;
      transfers) faults='[{"method":"PUT","key":"inbox/late/","delay":1500,"times":1},{"method":"PUT","key":"retried.txt","status":403,"code":"AccessDenied","times":1}]' ;;
      quit) faults='[{"method":"PUT","key":"dropped.txt","delay":4000,"times":1},{"method":"PUT","key":"retried.txt","delay":4000,"times":1}]' ;;
      *) faults='[]' ;;
    esac
    curl -fsS -o /dev/null -d "$faults" "http://127.0.0.1:$port/_test/faults"
    if [ "$name" = large ]; then
      node -e 'console.log(JSON.stringify([{ bucket: "beta", key: "big.log", text: "A line of a long log file.\n".repeat(155000), meta: { "content-type": "text/plain" } }]))' |
        curl -fsS -o /dev/null --data-binary @- "http://127.0.0.1:$port/_test/seed"
      curl -fsS -o /dev/null -d '{"bucket":"empty","prefix":"","count":10000}' "http://127.0.0.1:$port/_test/many"
    fi
    isolated "$NSH" test --target macos --headless e2e.test.tsx --filter "$name:"
  fi
}

pids=""
for name in ${*:-main moves network huge connection browse objects transfers dark large quit inspect names locked}; do
  (suite "$name") > "$E2E/$name.log" 2>&1 &
  pids="$pids $name:$!"
done
failed=0
for entry in $pids; do
  wait "${entry#*:}" || failed=1
  echo "== ${entry%%:*}"
  cat "$E2E/${entry%%:*}.log"
done
rm -f "$E2E/files/huge.bin"
exit $failed
