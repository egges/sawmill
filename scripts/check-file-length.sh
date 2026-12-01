#!/bin/sh
# Fails when a Rust or TypeScript file in the repository is longer than the
# limit (default 1,000 lines). CI runs it on every PR (size.yml).
#
#   scripts/check-file-length.sh [limit]
#
# A file over the limit has grown more than one job: split it by what its
# parts do (a module or folder per part), not by cutting it in two.
limit=${1:-1000}
status=0
git ls-files '*.rs' '*.ts' '*.tsx' | {
  while IFS= read -r file; do
    lines=$(wc -l < "$file" | tr -d ' ')
    if [ "$lines" -gt "$limit" ]; then
      echo "$file: $lines lines (the limit is $limit)"
      status=1
    fi
  done
  if [ "$status" -ne 0 ]; then
    echo "Split these files by what their parts do (see the housekeeping skill)."
  fi
  exit "$status"
}
