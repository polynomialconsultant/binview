/* BinView units: model unit systems, physical dimensions, display units.
 * All curves are stored in SI internally; a dimension is [mass, length, time] exponents.
 */
const BVUnits = (() => {
  "use strict";
  // SI value of one model unit of mass, length, time
  const SYSTEMS = [
    { key: "kg-m-s", label: "kg · m · s  (N, Pa, J)", M: 1, L: 1, T: 1 },
    { key: "ton-mm-s", label: "ton · mm · s  (N, MPa, mJ)", M: 1000, L: 1e-3, T: 1 },
    { key: "kg-mm-ms", label: "kg · mm · ms  (kN, GPa, J)", M: 1, L: 1e-3, T: 1e-3 },
    { key: "g-mm-ms", label: "g · mm · ms  (N, MPa, mJ)", M: 1e-3, L: 1e-3, T: 1e-3 },
    { key: "kg-mm-s", label: "kg · mm · s  (mN, kPa, µJ)", M: 1, L: 1e-3, T: 1 },
    { key: "lbf-in-s", label: "lbf·s²/in · in · s  (lbf, psi)", M: 175.126835, L: 0.0254, T: 1 },
  ];
  const D = {
    time: [0, 0, 1], length: [0, 1, 0], velocity: [0, 1, -1], accel: [0, 1, -2], force: [1, 1, -2],
    energy: [1, 2, -2], stress: [1, -1, -2], mass: [1, 0, 0], momentum: [1, 1, -1], none: [0, 0, 0],
    rate: [0, 0, -1], angacc: [0, 0, -2], power: [1, 2, -3], stiffness: [1, 0, -2],
  };
  // first entry = default display unit (crash-engineering defaults)
  const CATALOG = {
    time: [["ms", 1e-3], ["s", 1], ["µs", 1e-6]],
    length: [["mm", 1e-3], ["m", 1], ["cm", 1e-2], ["in", 0.0254]],
    velocity: [["m/s", 1], ["mm/ms", 1], ["mm/s", 1e-3], ["km/h", 1 / 3.6], ["mph", 0.44704]],
    accel: [["g", 9.80665], ["m/s²", 1], ["mm/ms²", 1e3], ["mm/s²", 1e-3]],
    force: [["kN", 1e3], ["N", 1], ["MN", 1e6], ["lbf", 4.4482216]],
    energy: [["kJ", 1e3], ["J", 1], ["mJ", 1e-3], ["N·mm", 1e-3], ["kN·mm", 1], ["kN·m", 1e3], ["lbf·in", 0.112984829]],
    stress: [["MPa", 1e6], ["GPa", 1e9], ["kPa", 1e3], ["Pa", 1], ["psi", 6894.757]],
    mass: [["kg", 1], ["t", 1e3], ["g", 1e-3], ["lb", 0.45359237]],
    momentum: [["N·s", 1], ["kN·s", 1e3], ["kN·ms", 1]],
    none: [["–", 1], ["%", 0.01]],
    rate: [["rad/s", 1], ["rad/ms", 1e3]],
    angacc: [["rad/s²", 1], ["rad/ms²", 1e6]],
    power: [["kW", 1e3], ["W", 1], ["MW", 1e6]],
    stiffness: [["kN/mm", 1e6], ["N/mm", 1e3], ["N/m", 1]],
  };
  const QNAME = { time: "Time", length: "Displacement", velocity: "Velocity", accel: "Acceleration", force: "Force",
    energy: "Energy", stress: "Stress", mass: "Mass", momentum: "Momentum", none: "", rate: "Angular velocity",
    angacc: "Angular acceleration", power: "Power", stiffness: "Stiffness" };

  const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  function kindOf(dim) {
    if (!dim) return null;
    for (const k in D) if (same(D[k], dim)) return k;
    return null;
  }
  function siString(dim) {
    const parts = [["kg", dim[0]], ["m", dim[1]], ["s", dim[2]]];
    const num = parts.filter(([, e]) => e > 0).map(([u, e]) => u + (e > 1 ? sup(e) : "")).join("·") || "1";
    const den = parts.filter(([, e]) => e < 0).map(([u, e]) => u + (e < -1 ? sup(-e) : "")).join("·");
    return den ? `${num}/${den}` : num;
  }
  const SUP = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "-": "⁻" };
  const sup = (n) => String(n).split("").map((c) => SUP[c] ?? c).join("");

  /** Display units for a dimension: [[name, SI per unit], ...]. */
  function unitsFor(dim) {
    if (!dim) return [["model units", 1]];
    const k = kindOf(dim);
    return k ? CATALOG[k] : [[siString(dim), 1]];
  }
  function quantity(dim, hint) {
    if (hint) return hint;
    const k = kindOf(dim);
    return k ? QNAME[k] : "";
  }
  /** SI value of one model unit of this dimension. */
  function toSI(system, dim) {
    if (!dim) return 1;
    const s = typeof system === "string" ? SYSTEMS.find((q) => q.key === system) : system;
    return Math.pow(s.M, dim[0]) * Math.pow(s.L, dim[1]) * Math.pow(s.T, dim[2]);
  }
  const add = (a, b) => (a && b ? [a[0] + b[0], a[1] + b[1], a[2] + b[2]] : null);
  const sub = (a, b) => (a && b ? [a[0] - b[0], a[1] - b[1], a[2] - b[2]] : null);

  /** Guess dimension + quantity label from an LS-DYNA binout variable name. */
  function guess(name) {
    const n = name.toLowerCase();
    const r = (k, q) => ({ dim: D[k], q: q ?? QNAME[k] });
    if (n === "time" || n === "time_step" || n.endsWith("_time")) return r("time", n === "time_step" ? "Time step" : "Time");
    if (/percent/.test(n)) return r("none", "Percentage");
    if (/(^|_)ratio($|_)|^nzc$|cycle|^ids?$|^nip$|^iop$|^mat$|^state$|^ts_/.test(n)) return r("none", "");
    if (/^r[xyz]_displacement$|rotation/.test(n)) return r("none", "Rotation");
    if (/^r[xyz]_velocity$/.test(n)) return r("rate");
    if (/^r[xyz]_acceleration$/.test(n)) return r("angacc");
    if (/acceleration/.test(n)) return r("accel");
    if (/velocity/.test(n)) return r("velocity");
    if (/momentum/.test(n)) return r("momentum");
    if (/moment/.test(n)) return r("energy", "Moment");
    if (/energy|work/.test(n)) return r("energy");
    if (/force|^f[xyz]$|^resultant$/.test(n)) return r("force");
    if (/^sig_|stress|pressure|^p$/.test(n)) return r("stress", /pressure|^p$/.test(n) ? "Pressure" : "Stress");
    if (/^eps_|strain/.test(n)) return r("none", "Strain");
    if (/mass/.test(n)) return r("mass");
    if (/displacement|coordinate|^[xyz]$|deflection|elongation|length|gap|thickness/.test(n)) return r("length", /coordinate|^[xyz]$/.test(n) ? "Coordinate" : "Displacement");
    if (/volume/.test(n)) return { dim: [0, 3, 0], q: "Volume" };
    if (/temperature/.test(n)) return { dim: null, q: "Temperature" };
    return { dim: null, q: "" };
  }

  return { SYSTEMS, D, unitsFor, quantity, toSI, add, sub, same, kindOf, siString, guess };
})();
if (typeof module !== "undefined") module.exports = BVUnits;
