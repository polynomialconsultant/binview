#!/usr/bin/env bash
# Check BinView's Nastran readers (web/op2.js, web/bdf.js) against pyNastran on every test case.
# usage: tests/nastran/run_checks.sh [python with pyNastran]     (pyNastran needs numpy < 2)
set -u
PY=${1:-python3}
HERE=$(cd "$(dirname "$0")" && pwd); M=$HERE/pynastran_models; Y=$HERE/mystran
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
gunzip -c "$M/optistruct/hm14.op2.gz" > "$W/hm14.op2"
fail=0
# check <name> <ref args (op2 [deck])> -- <BinView args> [-- <alternative reference for displacements: op2 deck>]
check() {
  local name=$1; shift
  local ref=() our=() alt=()
  while [ $# -gt 0 ] && [ "$1" != "--" ]; do ref+=("$1"); shift; done; shift
  while [ $# -gt 0 ] && [ "$1" != "--" ]; do our+=("$1"); shift; done
  [ $# -gt 0 ] && { shift; alt=("$@"); }
  echo "== $name"
  "$PY" "$HERE/ref_pynastran.py" "${ref[0]}" "$W/r.json" "${ref[@]:1}" > /dev/null 2>&1 || { echo "  reference failed"; fail=1; return; }
  node "$HERE/dump_op2.js" "$W/o.json" "${our[@]}" || { echo "  BinView failed"; fail=1; return; }
  local extra=()
  if [ ${#alt[@]} -gt 0 ]; then "$PY" "$HERE/ref_pynastran.py" "${alt[0]}" "$W/a.json" "${alt[@]:1}" > /dev/null 2>&1; extra=("$W/a.json"); fi
  python3 "$HERE/compare_op2.py" "$W/r.json" "$W/o.json" "${extra[@]}" || fail=1
}
S=$M/sol_101_elements; E=$M/elements
check "NX: solids, shells, bars, rods (mesh from OP2)" "$S/static_solid_shell_bar.op2" -- "$S/static_solid_shell_bar.op2"
check "NX: same, mesh from the deck with INCLUDE" "$S/static_solid_shell_bar.op2" "$S/static_solid_shell_bar.bdf" -- --deck "$S/static_solid_shell_bar.op2" "$S/static_solid_shell_bar.bdf" "$S/geom.inc"
check "NX: displacements output in a radial system (reference: the run output in basic)" "$S/static_solid_shell_bar_global_radial_cd.op2" -- "$S/static_solid_shell_bar_global_radial_cd.op2" -- "$S/static_solid_shell_bar.op2"
check "NX: normal modes" "$S/mode_solid_shell_bar.op2" -- "$S/mode_solid_shell_bar.op2"
check "NX: element library incl. CQUAD8, CTRIA6, CQUADR, CTRIAR, CSHEAR, springs, dampers" "$E/static_elements.op2" -- "$E/static_elements.op2"
check "NX: element library, mesh from the deck (tabs, free field, SPOINTs)" "$E/static_elements.op2" "$E/static_elements.bdf" -- --deck "$E/static_elements.op2" "$E/static_elements.bdf" "$E/geom.inc"
check "MSC: plate" "$M/plate/plate.op2" -- "$M/plate/plate.op2"
check "MSC: solid bending (tetras)" "$M/solid_bending/solid_bending.op2" -- "$M/solid_bending/solid_bending.op2"
check "MSC: beam modes" "$M/beam_modes/beam_modes_m1.op2" -- "$M/beam_modes/beam_modes_m1.op2"
check "OptiStruct: tetra model" "$W/hm14.op2" -- "$W/hm14.op2"
check "MYSTRAN: statics, mesh from the deck, cylindrical input and output systems (reference: the run output in basic)" "$Y/binview_static.OP2" "$Y/binview_static.bdf" -- "$Y/binview_static.OP2" "$Y/binview_static.bdf" -- "$Y/binview_static_basic.OP2" "$Y/binview_static_basic.bdf"
check "MYSTRAN: normal modes (reference: the run output in basic)" "$Y/binview_modes.OP2" "$Y/binview_modes.bdf" -- "$Y/binview_modes.OP2" "$Y/binview_modes.bdf" -- "$Y/binview_modes_basic.OP2" "$Y/binview_modes_basic.bdf"
[ $fail = 0 ] && echo "all Nastran checks passed" || echo "Nastran checks FAILED"
exit $fail
