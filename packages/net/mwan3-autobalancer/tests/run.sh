#!/bin/sh
# Run the pure-logic tests on a host ucode:
#   UCODE=/path/to/ucode ./tests/run.sh
set -e

UCODE=${UCODE:-ucode}
DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
LIB="$DIR/root/usr/share/ucode"

for t in test_model.uc test_chain.uc test_plan.uc; do
	echo "=== $t ==="
	"$UCODE" -L "$LIB" "$DIR/tests/$t"
done
