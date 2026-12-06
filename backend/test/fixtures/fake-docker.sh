#!/usr/bin/env bash
dir="$STUB_DIR"
n=$$ # pipeline stages start together: a counter would race, the pid is unique
# one write per call, so the two stages of a pipeline never interleave their lines
printf '%s \n' "$*" >> "$dir/calls.log"
[[ "$1" == pull ]] && exit 0
cat > "$dir/stdin.$n" 2>/dev/null || true
printf 'DRILL_URI=%s\nRCLONE_KEY=%s\n' "${DRILL_URI-}" "${RCLONE_CONFIG_R2_ACCESS_KEY_ID-}" > "$dir/env.$n"
args=("$@"); img=-1; entry=""
for i in "${!args[@]}"; do
  case "${args[$i]}" in
    rclone/rclone*) img=$i ;;
    --entrypoint) entry="${args[$((i+1))]}" ;;
  esac
done
if [[ $img -ge 0 ]]; then
  verb="${args[$((img+5))]}"
  echo "rclone:$verb" >> "$dir/verbs.log"
  case "$verb" in
    rcat) [[ "${STUB_FAIL:-}" == rcat ]] && { echo "upload failed for key $RCLONE_CONFIG_R2_SECRET_ACCESS_KEY" >&2; exit 1; }; exit 0 ;;
    size) printf '{"count":1,"bytes":%s,"sizeless":0}\n' "${STUB_BYTES:-4096}"; exit 0 ;;
    moveto) [[ "${STUB_FAIL:-}" == moveto ]] && { echo "copy ok, delete failed" >&2; exit 1; }; exit 0 ;;
    deletefile) exit 0 ;;
    lsf)
      last="${args[$((${#args[@]}-1))]}"
      case "$last" in
        */) printf '%s' "${STUB_LISTING:-}" ;;
        *.archive) [[ "${STUB_ABSENT:-}" == final ]] && exit 3; basename "$last" ;;
        *) [[ "${STUB_ABSENT:-}" == partial ]] && exit 3; basename "$last" ;;
      esac
      exit 0 ;;
    cat)
      case "${args[$((img+6))]}" in
        *.counts) printf '%s' "${STUB_COUNTS-farol.users	3
farol.jobexecutions	2
}" ;;
        *) head -c 2048 /dev/zero ;;
      esac
      exit 0 ;;
  esac
  exit 0
fi
case "$entry" in
  mongodump)
    if [[ "${STUB_FAIL:-}" == hang ]]; then
      : > "$dir/hanging"
      sleep 30
      exit 1
    fi
    if [[ "${STUB_FAIL:-}" == mongodump ]]; then
      echo "Failed: can't create session: failed to connect to $(cat "$dir/stdin.$n" | sed 's/^uri: "//; s/"$//')" >&2
      exit 1
    fi
    if [[ "${STUB_FAIL:-}" != nocollections ]]; then
      echo '2026-12-06T10:00:00.000+0000	done dumping `farol.users` (3 documents)' >&2
      echo '2026-12-06T10:00:00.000+0000	done dumping `farol.jobexecutions` (2 documents)' >&2
    fi
    head -c 2048 /dev/zero
    exit 0 ;;
  sh)
    if [[ "${STUB_FAIL:-}" == mongorestore ]]; then
      echo "restore failed at $DRILL_URI" >&2
      echo 'Failed: farol.users: E11000 duplicate key error collection: farol.users index: email_1 dup key: { email: "person@example.invalid" }' >&2
      echo 'error: (DocumentValidationFailure) Document failed validation errInfo: { details: { phone: "+5511999990000" } }' >&2
      exit 1
    fi
    exit 0 ;;
  mongosh)
    echo x >> "$dir/mongosh.count"
    calls=$(wc -l < "$dir/mongosh.count")
    if [[ $calls -eq 1 ]]; then
      [[ "${STUB_NOT_EMPTY:-}" == 1 ]] && echo NOT_EMPTY || echo EMPTY
      exit 0
    fi
    if [[ "${STUB_CHECK_FAIL:-}" == 1 ]]; then echo "RESULT: FAIL (1 problem(s))"; exit 1; fi
    printf 'farol.users\t3 | 3\tOK\nRESULT: PASS\n'
    exit 0 ;;
esac
exit 0
