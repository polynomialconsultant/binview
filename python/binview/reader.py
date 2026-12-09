"""
Standalone reader for LS-DYNA binout (LSDA) files.

Depends only on the Python standard library and numpy.

File layout (LSDA):
    header   : 8 bytes
               [0] header length, [1] length-field size, [2] offset-field size,
               [3] command-field size, [4] type-field size,
               [5] byte order (1 = little endian, 0 = big endian)
    records  : repeated until EOF
               [length (lengthsize bytes, includes itself)]
               [command (commandsize bytes)]
               [payload]

Commands handled:
    2  CD           payload = path (absolute "/a/b" or relative "../c")
    3  DATA         payload = [type id][name length (1 byte)][name][raw values]
    5  SYMBOLTABLE  skipped (index block; we build our own index by scanning)
    7  SYMTAB OFFS  skipped
Type ids: 1 int8 (text), 2 int16, 3 int32, 4 int64, 5 uint8, 6 uint16,
          7 uint32, 8 uint64, 9 float32, 10 float64, 11 link (ignored)

Result organisation inside a binout:
    /<database>[/<sub>...]/metadata/<var>     static data (ids, titles, ...)
    /<database>[/<sub>...]/d000001/<var>      state 1 data (time, values, ...)
    /<database>[/<sub>...]/d000002/<var>      state 2 ...
Split runs (binout, binout0001, ...) continue the state numbering, so the
index from all files is simply merged.
"""
from __future__ import annotations

import glob
import mmap
import os
import re
import struct
from dataclasses import dataclass, field

import numpy as np

CMD_CD = 2
CMD_DATA = 3

_TYPE_CHARS = {1: "i1", 2: "i2", 3: "i4", 4: "i8", 5: "u1", 6: "u2",
               7: "u4", 8: "u8", 9: "f4", 10: "f8"}
_TEXT_TYPE = 1
_STATE_RE = re.compile(r"^d(\d{6,})$")


class BinoutError(Exception):
    pass


@dataclass
class _Entry:
    file: int        # index into Binout.files
    offset: int      # byte offset of the raw values
    nbytes: int
    typeid: int


@dataclass
class Branch:
    """A result branch, e.g. 'nodout', 'elout/shell', 'ncforc/slave_1'."""
    path: str
    metadata: dict = field(default_factory=dict)          # name -> _Entry
    states: dict = field(default_factory=dict)            # state no -> {name: _Entry}

    @property
    def nstates(self) -> int:
        return len(self.states)


class Binout:
    """Read-only access to one LS-DYNA run's binout file(s).

    >>> b = Binout("run/binout")          # also picks up binout0001, ...
    >>> b.branches()                        # ['elout/shell', 'glstat', ...]
    >>> b.components("nodout")              # ['time', 'x_displacement', ...]
    >>> t, y = b.curve("nodout", "x_displacement", entity_id=1787)
    """

    def __init__(self, path: str):
        self.files = self._family(path)
        if not self.files:
            raise BinoutError(f"No binout file found at '{path}'")
        self._maps: list[mmap.mmap] = []
        self._fh = []
        self._endian = "<"
        self._branches: dict[str, Branch] = {}
        self._cache: dict = {}
        for i, f in enumerate(self.files):
            self._scan(i, f)

    # ------------------------------------------------------------------ files
    @staticmethod
    def _family(path: str) -> list[str]:
        if os.path.isdir(path):
            path = os.path.join(path, "binout")
        if any(ch in path for ch in "*?["):
            files = glob.glob(path)
        else:
            files = [p for p in glob.glob(glob.escape(path) + "*")
                     if re.fullmatch(re.escape(os.path.basename(path)) + r"\d*",
                                     os.path.basename(p))]
            if os.path.isfile(path) and path not in files:
                files.append(path)
        return sorted(f for f in files if os.path.isfile(f))

    def close(self):
        for m in self._maps:
            m.close()
        for fh in self._fh:
            fh.close()
        self._maps.clear()
        self._fh.clear()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    # ------------------------------------------------------------------- scan
    def _scan(self, fidx: int, fname: str):
        fh = open(fname, "rb")
        size = os.fstat(fh.fileno()).st_size
        if size < 8:
            fh.close()
            raise BinoutError(f"'{fname}' is too small to be a binout")
        m = mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ)
        self._fh.append(fh)
        self._maps.append(m)

        hlen, lsize, osize, csize, tsize, order = m[0], m[1], m[2], m[3], m[4], m[5]
        if lsize not in (4, 8) or csize not in (1, 2, 4) or tsize not in (1, 2, 4):
            raise BinoutError(f"'{fname}' does not look like an LSDA/binout file")
        end = "<" if order == 1 else ">"
        self._endian = end
        ints = {1: "B", 2: "H", 4: "I", 8: "Q"}
        lfmt, cfmt, tfmt = end + ints[lsize], end + ints[csize], end + ints[tsize]
        unpack = struct.unpack_from

        cwd = "/"
        pos = hlen
        hdr = lsize + csize
        branches = self._branches
        cur_branch = None
        cur_dict = None

        while pos + hdr <= size:
            rlen = unpack(lfmt, m, pos)[0]
            if rlen < hdr or pos + rlen > size:
                break  # truncated tail (e.g. run killed mid-write): keep what we have
            cmd = unpack(cfmt, m, pos + lsize)[0]
            p = pos + hdr
            if cmd == CMD_DATA:
                if cur_dict is not None:
                    tid = unpack(tfmt, m, p)[0]
                    nlen = m[p + tsize]
                    name = m[p + tsize + 1:p + tsize + 1 + nlen].decode("ascii", "replace")
                    vstart = p + tsize + 1 + nlen
                    cur_dict[name] = _Entry(fidx, vstart, pos + rlen - vstart, tid)
            elif cmd == CMD_CD:
                cwd = _resolve(cwd, m[p:pos + rlen].decode("ascii", "replace"))
                head, _, leaf = cwd.rpartition("/")
                bpath = head.strip("/")
                if leaf == "metadata":
                    cur_branch = branches.setdefault(bpath, Branch(bpath))
                    cur_dict = cur_branch.metadata
                else:
                    mt = _STATE_RE.match(leaf)
                    if mt:
                        cur_branch = branches.setdefault(bpath, Branch(bpath))
                        cur_dict = cur_branch.states.setdefault(int(mt.group(1)), {})
                    else:
                        cur_dict = None
            pos += rlen

    # ---------------------------------------------------------------- access
    def branches(self) -> list[str]:
        """All result branches, e.g. ['elout/shell', 'glstat', 'matsum', ...]."""
        return sorted(b for b, br in self._branches.items() if br.states or br.metadata)

    def databases(self) -> list[str]:
        return sorted({b.split("/")[0] for b in self.branches()})

    def branch(self, path: str) -> Branch:
        try:
            return self._branches[path.strip("/")]
        except KeyError:
            raise BinoutError(f"Branch '{path}' not in binout") from None

    def metadata_names(self, path: str) -> list[str]:
        return sorted(self.branch(path).metadata)

    def components(self, path: str) -> list[str]:
        """Time-dependent variable names in a branch (union over all states)."""
        br = self.branch(path)
        names: dict[str, None] = {}
        for s in sorted(br.states)[:3] + sorted(br.states)[-1:]:
            names.update(dict.fromkeys(br.states[s]))
        return sorted(names)

    def _read(self, e: _Entry):
        m = self._maps[e.file]
        raw = m[e.offset:e.offset + e.nbytes]
        if e.typeid == _TEXT_TYPE:
            return raw.decode("latin-1").rstrip("\x00 ")
        ch = _TYPE_CHARS.get(e.typeid)
        if ch is None:
            return None
        return np.frombuffer(raw, dtype=self._endian + ch)

    def metadata(self, path: str, name: str):
        """Static value from the branch metadata (array or string)."""
        br = self.branch(path)
        if name not in br.metadata:
            raise BinoutError(f"'{name}' not in {path}/metadata")
        return self._read(br.metadata[name])

    def read(self, path: str, name: str) -> np.ndarray:
        """Time history as a 2-D float array: rows = states, cols = entities.

        States where the variable is absent, or shorter than the widest state,
        are padded with NaN.
        """
        key = (path, name)
        if key in self._cache:
            return self._cache[key]
        br = self.branch(path)
        rows = []
        for s in sorted(br.states):
            e = br.states[s].get(name)
            rows.append(None if e is None else self._read(e))
        rows_ok = [r for r in rows if isinstance(r, np.ndarray)]
        if not rows_ok:
            raise BinoutError(f"'{name}' has no numeric data in {path}")
        width = max(r.size for r in rows_ok)
        out = np.full((len(rows), width), np.nan)
        for i, r in enumerate(rows):
            if isinstance(r, np.ndarray):
                out[i, :r.size] = r
        self._cache[key] = out
        return out

    def time(self, path: str) -> np.ndarray:
        return self.read(path, "time")[:, 0]

    def ids(self, path: str) -> np.ndarray | None:
        """Entity IDs that label the columns of read(path, ...).

        Looks in metadata first ('ids'), then in the first state's data
        (elout/ncforc store element ids per state).
        """
        br = self.branch(path)
        for nm in ("ids", "id"):
            if nm in br.metadata:
                v = self._read(br.metadata[nm])
                if isinstance(v, np.ndarray):
                    return v.astype(np.int64)
        if br.states:
            first = br.states[min(br.states)]
            for nm in ("ids", "id"):
                if nm in first:
                    return self._read(first[nm]).astype(np.int64)
        return None

    def entity_names(self, path: str) -> dict[int, str]:
        """Part/node titles from the metadata 'legend' (if LS-DYNA wrote one)."""
        br = self.branch(path)
        if "legend" not in br.metadata or "legend_ids" not in br.metadata:
            return {}
        lids = self._read(br.metadata["legend_ids"])
        e = br.metadata["legend"]
        raw = self._maps[e.file][e.offset:e.offset + e.nbytes].decode("latin-1")
        if not isinstance(lids, np.ndarray) or lids.size == 0:
            return {}
        w = len(raw) // lids.size
        return {int(i): raw[k * w:(k + 1) * w].strip() for k, i in enumerate(lids)}

    def column_labels(self, path: str, name: str) -> list[str]:
        """Human-readable label for each column of read(path, name)."""
        ncol = self.read(path, name).shape[1]
        ids = self.ids(path)
        br = self.branch(path)
        if ids is None or ids.size == 0:
            return [str(i + 1) for i in range(ncol)]
        if ncol == ids.size:
            return [str(i) for i in ids]
        # elements with several integration points: columns = ids x nip
        if ncol % ids.size == 0:
            nip = ncol // ids.size
            return [f"{i} ip{k + 1}" for i in ids for k in range(nip)]
        # parts / ids plus a trailing total column etc.
        lab = [str(i) for i in ids]
        return (lab + [f"col{k + 1}" for k in range(len(lab), ncol)])[:ncol]

    def curve(self, path: str, name: str, entity_id=None, column: int | None = None,
              x: str = "time"):
        """Return (x, y) for one entity of one component.

        entity_id : a user id (int) or a label from column_labels()
        column    : 0-based column index (alternative to entity_id)
        """
        y2 = self.read(path, name)
        if column is None:
            if entity_id is None:
                if y2.shape[1] != 1:
                    raise BinoutError(f"{path}/{name} has {y2.shape[1]} columns; give entity_id")
                column = 0
            else:
                labels = self.column_labels(path, name)
                key = str(entity_id)
                if key in labels:
                    column = labels.index(key)
                else:
                    hits = [i for i, l in enumerate(labels) if l.split()[0] == key]
                    if not hits:
                        raise BinoutError(f"id {entity_id} not found in {path}")
                    column = hits[0]
        xv = self.read(path, x)[:, 0] if x == "time" else self.read(path, x)[:, column]
        return xv, y2[:, column]

    def summary(self) -> str:
        lines = [f"Files: {', '.join(os.path.basename(f) for f in self.files)}"]
        for b in self.branches():
            br = self.branch(b)
            ids = self.ids(b)
            n = 0 if ids is None else ids.size
            lines.append(f"  {b:<28s} states={br.nstates:<6d} entities={n:<6d} "
                         f"vars={len(self.components(b)) if br.states else 0}")
        return "\n".join(lines)


def _resolve(cwd: str, path: str) -> str:
    if path.startswith("/"):
        parts = []
    else:
        parts = [p for p in cwd.split("/") if p]
    for p in path.split("/"):
        if p in ("", "."):
            continue
        if p == "..":
            if parts:
                parts.pop()
        else:
            parts.append(p)
    return "/" + "/".join(parts)
