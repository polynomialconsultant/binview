/* BinView reader for OpenRadioss / OpenCourant time-history files (jobT01, jobT02 …), no dependencies.
 *
 * T01 is a Fortran sequential file (each record framed by 4-byte lengths, big-endian here, either order accepted):
 * a header that describes the saved variables, then one block of records per output time. The reader exposes
 * the same interface as BV.Binout, so the explorer, entity browser, units, filters, math, crash metrics,
 * insights and reports work unchanged:
 *   glstat     global variables (internal, kinetic, rotational energy, external work, contact, hourglass …),
 *              plus total_energy = IE + KE + rotational KE and energy_ratio = total / (E0 + external work),
 *              which is 1 + the energy error the solver prints in its listing
 *   matsum     part variables (/TH/PART), one column per part, with part titles
 *   subset     subset variables (/TH/SUBS)
 *   node, accel, interface, rwall, section, rbody, spring, beam, shell, brick …   one branch per TH group type
 *
 * Force-like variables of contacts, rigid walls, sections, rigid bodies, joints and nodal reactions are stored as
 * impulses (time integrals); they are differentiated (central differences) to give forces, the same rule as
 * OpenCourant's th_to_csv. Interfaces, rigid walls and sections also get x/y/z_force = normal + tangential and
 * resultant_force. Values are in the model's units.
 *
 * Without /TH/TITLE the file stores variable positions only; the names come from the tables below, taken from
 * the OpenRadioss starter (web/tools/extract_th_names.py). Positions not in the tables read as "var_<n>".
 */
const BVRadTH = (() => {
  "use strict";

  /** Variable names per TH type: [first 1-based position, space-separated names] */
  const TABLES = {
    NODE: [[1, "DX DY DZ VX VY VZ AX AY AZ VRX VRY VRZ ARX ARY ARZ X Y Z TEMP"], [620, "REACX REACY REACZ REACXX REACYY REACZZ DRX DRY DRZ PEXT"], [630, "APINCHX APINCHY APINCHZ VPINCHX VPINCHY VPINCHZ DPINCHX DPINCHY DPINCHZ"]],
    BRICK: [[1, "OFF SX SY SZ SXY SYZ SXZ IE DENS BULK VOL PLAS TEMP PLSR DAM1 DAM2 DAM3 DAM4 DAMA SA1 SA2 SA3 CR CAP K0 RK TD EFIB ISTA VPLA BFRAC WPLA SFIB DAM5 LSX LSY LSZ LSXY LSYZ LSXZ SX1 SX2 SX3 SX4 SX5 SX6 SX7 SX8 SY1 SY2 SY3 SY4 SY5 SY6 SY7 SY8 SZ1 SZ2 SZ3 SZ4 SZ5 SZ6 SZ7 SZ8 SXY1 SXY2 SXY3 SXY4 SXY5 SXY6 SXY7 SXY8 SYZ1 SYZ2 SYZ3 SYZ4 SYZ5 SYZ6 SYZ7 SYZ8 SXZ1 SXZ2 SXZ3 SXZ4 SXZ5 SXZ6 SXZ7 SXZ8 LSX1 LSX2 LSX3 LSX4 LSX5 LSX6 LSX7 LSX8 LSY1 LSY2 LSY3 LSY4 LSY5 LSY6 LSY7 LSY8 LSZ1 LSZ2 LSZ3 LSZ4 LSZ5 LSZ6 LSZ7 LSZ8 LSXY1 LSXY2 LSXY3 LSXY4 LSXY5 LSXY6 LSXY7 LSXY8 LSYZ1 LSYZ2 LSYZ3 LSYZ4 LSYZ5 LSYZ6 LSYZ7 LSYZ8 LSXZ1 LSXZ2 LSXZ3 LSXZ4 LSXZ5 LSXZ6 LSXZ7 LSXZ8 USR1 USR2 USR3 USR4 USR5 USR6 USR7 USR8 USR9 USR10 USR11 USR12 USR13 USR14 USR15 USR16 USR17 USR18 USR19 USR20 USR21 USR22 USR23 USR24 USR25 USR26 USR27 USR28 USR29 USR30 USR31 USR32 USR33 USR34 USR35 USR36 USR37 USR38 USR39 USR40 USR41 USR42 USR43 USR44 USR45 USR46 USR47 USR48 USR49 USR50 USR51 USR52 USR53 USR54 USR55 USR56 USR57 USR58 USR59 USR60"], [239547, "VX VY VZ SSP MACH VK"], [239553, "NL_PLAS NL_PLSR"], [239555, "VSTRAIN"]],
    SHELL: [[1, "F1 F2 F12 Q1 Q2 M1 M2 M12 IEM IEB OFF THIC EMIN EMAX E1 E2 E12 SH1 SH2 K1 K2 K12 EPSD USR1 USR2 USR3 USR4 USR5 USR6 USR7 USR8 USR9 USR10 USR11 USR12 USR13 USR14 USR15 USR16 USR17 USR18 USR19 USR20 USR21 USR22 USR23 USR24 USR25 USR26 USR27 USR28 USR29 USR30 USR31 USR32 USR33 USR34 USR35 USR36 USR37 USR38 USR39 USR40 USR41 USR42 USR43 USR44 USR45 USR46 USR47 USR48 USR49 USR50 USR51 USR52 USR53 USR54 USR55 USR56 USR57 USR58 USR59 USR60 USR1_1 USR1_2 USR1_3 USR1_4 USR1_5 USR2_1 USR2_2 USR2_3 USR2_4 USR2_5 USR3_1 USR3_2 USR3_3 USR3_4 USR3_5 USR4_1 USR4_2 USR4_3 USR4_4 USR4_5 USR5_1 USR5_2 USR5_3 USR5_4 USR5_5 USR6_1 USR6_2 USR6_3 USR6_4 USR6_5 USR7_1 USR7_2 USR7_3 USR7_4 USR7_5 USR8_1 USR8_2 USR8_3 USR8_4 USR8_5 USR9_1 USR9_2 USR9_3 USR9_4 USR9_5 USR10_1 USR10_2 USR10_3 USR10_4 USR10_5 USR11_1 USR11_2 USR11_3 USR11_4 USR11_5 USR12_1 USR12_2 USR12_3 USR12_4 USR12_5 USR13_1 USR13_2 USR13_3 USR13_4 USR13_5 USR14_1 USR14_2 USR14_3 USR14_4 USR14_5 USR15_1 USR15_2 USR15_3 USR15_4 USR15_5 USR16_1 USR16_2 USR16_3 USR16_4 USR16_5 USR17_1 USR17_2 USR17_3 USR17_4 USR17_5 USR18_1 USR18_2 USR18_3 USR18_4 USR18_5 USR19_1 USR19_2 USR19_3 USR19_4 USR19_5 USR20_1 USR20_2 USR20_3 USR20_4 USR20_5 SX_1 SY_1 SXY_1 SYZ_1 SZX_1 SX_2 SY_2 SXY_2 SYZ_2 SZX_2 SX_3 SY_3 SXY_3 SYZ_3 SZX_3 SX_4 SY_4 SXY_4 SYZ_4 SZX_4 SX_5 SY_5 SXY_5 SYZ_5 SZX_5"], [30279, "NFAIL PFAIL FAIL_D1 FAIL_D2 FAIL_EN WPLAY01 WPLAY02 WPLAY03 WPLAY04 WPLAY05 WPLAY06 WPLAY07 WPLAY08 WPLAY09 WPLAY10 WPLAY11 WPLAY12 WPLAY13 WPLAY14 WPLAY15 WPLAY16 WPLAY17 WPLAY18 WPLAY19 WPLAY20 WPLAY21 WPLAY22 WPLAY23 WPLAY24 WPLAY25 WPLAY26 WPLAY27 WPLAY28 WPLAY29 WPLAY30 WPLAY31 WPLAY32 WPLAY33 WPLAY34 WPLAY35 WPLAY36 WPLAY37 WPLAY38 WPLAY39 WPLAY40 WPLAY41 WPLAY42 WPLAY43 WPLAY44 WPLAY45 WPLAY46 WPLAY47 WPLAY48 WPLAY49 WPLAY50 WPLAY51 WPLAY52 WPLAY53 WPLAY54 WPLAY55 WPLAY56 WPLAY57 WPLAY58 WPLAY59 WPLAY60 WPLAY61 WPLAY62 WPLAY63 WPLAY64 WPLAY65 WPLAY66 WPLAY67 WPLAY68 WPLAY69 WPLAY70 WPLAY71 WPLAY72 WPLAY73 WPLAY74 WPLAY75 WPLAY76 WPLAY77 WPLAY78 WPLAY79 WPLAY80 WPLAY81 WPLAY82 WPLAY83 WPLAY84 WPLAY85 WPLAY86 WPLAY87 WPLAY88 WPLAY89 WPLAY90 WPLAY91 WPLAY92 WPLAY93 WPLAY94 WPLAY95 WPLAY96 WPLAY97 WPLAY98 WPLAY99"]],
    SPRING: [[1, "OFF FX FY FZ MX MY MZ LX LY LZ RX RY RZ IE F1 F2 F1G_X F1G_Y F1G_Z F2G_X F2G_Y F2G_Z F1L_X F1L_Y F1L_Z F2L_X F2L_Y F2L_Z M1G_X M1G_Y M1G_Z M2G_X M2G_Y M2G_Z M1L_X M1L_Y M1L_Z M2L_X M2L_Y M2L_Z D1G_X D1G_Y D1G_Z D2G_X D2G_Y D2G_Z D1L_X D1L_Y D1L_Z D2L_X D2L_Y D2L_Z R1G_X R1G_Y R1G_Z R2G_X R2G_Y R2G_Z R1L_X R1L_Y R1L_Z R2L_X R2L_Y R2L_Z LENGTH FAIL"]],
    BEAM: [[1, "OFF F1 F2 F3 M1 M2 M3 IE SX SXY SZX SX_1 SXY_1 SZX_1 SX_2 SXY_2 SZX_2 SX_3 SXY_3 SZX_3 SX_4 SXY_4 SZX_4 SX_5 SXY_5 SZX_5 SX_6 SXY_6 SZX_6 SX_7 SXY_7 SZX_7 SX_8 SXY_8 SZX_8 SX_9 SXY_9 SZX_9 SX_10 SXY_10 SZX_10 SX_11 SXY_11 SZX_11 SX_12 SXY_12 SZX_12 SX_13 SXY_13 SZX_13 SX_14 SXY_14 SZX_14 SX_15 SXY_15 SZX_15 SX_16 SXY_16 SZX_16 SX_17 SXY_17 SZX_17 SX_18 SXY_18 SZX_18 SX_19 SXY_19 SZX_19 SX_20 SXY_20 SZX_20 SX_21 SXY_21 SZX_21 SX_22 SXY_22 SZX_22 SX_23 SXY_23 SZX_23 SX_24 SXY_24 SZX_24 SX_25 SXY_25 SZX_25 SX_26 SXY_26 SZX_26 SX_27 SXY_27 SZX_27 SX_28 SXY_28 SZX_28 SX_29 SXY_29 SZX_29 SX_30 SXY_30 SZX_30 SX_31 SXY_31 SZX_31 SX_32 SXY_32 SZX_32 SX_33 SXY_33 SZX_33 SX_34 SXY_34 SZX_34 SX_35 SXY_35 SZX_35 SX_36 SXY_36 SZX_36 SX_37 SXY_37 SZX_37 SX_38 SXY_38 SZX_38 SX_39 SXY_39 SZX_39 SX_40 SXY_40 SZX_40 SX_41 SXY_41 SZX_41 SX_42 SXY_42 SZX_42 SX_43 SXY_43 SZX_43 SX_44 SXY_44 SZX_44 SX_45 SXY_45 SZX_45 SX_46 SXY_46 SZX_46 SX_47 SXY_47 SZX_47 SX_48 SXY_48 SZX_48 SX_49 SXY_49 SZX_49 SX_50 SXY_50 SZX_50 SX_51 SXY_51 SZX_51 SX_52 SXY_52 SZX_52 SX_53 SXY_53 SZX_53 SX_54 SXY_54 SZX_54 SX_55 SXY_55 SZX_55 SX_56 SXY_56 SZX_56 SX_57 SXY_57 SZX_57 SX_58 SXY_58 SZX_58 SX_59 SXY_59 SZX_59 SX_60 SXY_60 SZX_60 SX_61 SXY_61 SZX_61 SX_62 SXY_62 SZX_62 SX_63 SXY_63 SZX_63 SX_64 SXY_64 SZX_64 SX_65 SXY_65 SZX_65 SX_66 SXY_66 SZX_66 SX_67 SXY_67 SZX_67 SX_68 SXY_68 SZX_68 SX_69 SXY_69 SZX_69 SX_70 SXY_70 SZX_70 SX_71 SXY_71 SZX_71 SX_72 SXY_72 SZX_72 SX_73 SXY_73 SZX_73 SX_74 SXY_74 SZX_74 SX_75 SXY_75 SZX_75 SX_76 SXY_76 SZX_76 SX_77 SXY_77 SZX_77 SX_78 SXY_78 SZX_78 SX_79 SXY_79 SZX_79 SX_80 SXY_80 SZX_80 SX_81 SXY_81 SZX_81 EPSP EPSP_1 EPSP_2 EPSP_3 EPSP_4 EPSP_5 EPSP_6 EPSP_7 EPSP_8 EPSP_9 EPSP_10 EPSP_11 EPSP_12 EPSP_13 EPSP_14 EPSP_15 EPSP_16 EPSP_17 EPSP_18 EPSP_19 EPSP_20 EPSP_21 EPSP_22 EPSP_23 EPSP_24 EPSP_25 EPSP_26 EPSP_27 EPSP_28 EPSP_29 EPSP_30 EPSP_31 EPSP_32 EPSP_33 EPSP_34 EPSP_35 EPSP_36 EPSP_37 EPSP_38 EPSP_39 EPSP_40 EPSP_41 EPSP_42 EPSP_43 EPSP_44 EPSP_45 EPSP_46 EPSP_47 EPSP_48 EPSP_49 EPSP_50 EPSP_51 EPSP_52 EPSP_53 EPSP_54 EPSP_55 EPSP_56 EPSP_57 EPSP_58 EPSP_59 EPSP_60 EPSP_61 EPSP_62 EPSP_63 EPSP_64 EPSP_65 EPSP_66 EPSP_67 EPSP_68 EPSP_69 EPSP_70 EPSP_71 EPSP_72 EPSP_73 EPSP_74 EPSP_75 EPSP_76 EPSP_77 EPSP_78 EPSP_79 EPSP_80 EPSP_81 EPSD"]],
    TRUSS: [[1, "OFF F IE A L PLAS"]],
    INTER: [[1, "FNX FNY FNZ FTX FTY FTZ SFW |FNX| |FNY| |FNZ| ||FN|| |FX| |FY| |FZ| ||F|| PVOL PSURF PMED DELTAP VOL SURF MX MY MZ QFRIC CE_ELAST CE_FRIC CE_DAMP CAREA"]],
    RWALL: [[1, "FNX FNY FNZ FTX FTY FTZ"]],
    SECTIO: [[1, "FNX FNY FNZ FTX FTY FTZ M1 M2 M3 WORK DFX DFY DFZ DF2 WORKR DMX DMY DMZ DM2 KIN KINR DMVX DMVY DMVZ DKIN DMVRX DMVRY DMVRZ DKINR TFEXT MX MY MZ F1 F2 F3 CX CY CZ"]],
    ACCEL: [[1, "AX AY AZ WX WY WZ"]],
    RBODY: [[1, "FX FY FZ MX MY MZ RX RY RZ FXI FYI FZI MXI MYI MZI X Y Z DX DY DZ VX VY VZ AX AY AZ VRX VRY VRZ ARX ARY ARZ MASS IXX IYY IZZ IXY IYZ IZX STATUS"]],
    CYL_JO: [[1, "FX FY FZ MX MY MZ"]],
    PART: [[1, "IE KE XMOM YMOM ZMOM MASS HE TURBKE XCG YCG ZCG XXMOM YYMOM ZZMOM IXX IYY IZZ IXY IYZ IZX RIE KERB RKERB RKE ERODED UNUSED UNUSED HEAT VX VY VZ PW"]],
    GAUGE: [[1, "P IE DENS T PA PAX PAY PAZ"]],
    MONVOL: [[1, "MASS VOL P A T AO UO AC UC CP CV GAMA DTBAG NFV MASS-IN ENTHA-IN ENER-INT WORK UPCRIT"]],
    FRAME: [[1, "OX OY OZ R11 R12 R13 R21 R22 R23 R31 R32 R33 VX VY VZ VRX VRY VRZ AX AY AZ ARX ARY ARZ"]],
    SENSOR: [[1, "STATUS"]],
    RETRACTOR: [[1, "SLIP FN LOCK"]],
    NSTRAND: [[1, "OFF FX LX IE"]],
    FXBODY: [[1, "IE KE EFW DE"]],
    CLUSTER: [[1, "FX FY FZ MX MY MZ FS FN MS MN FAIL"]],
    SPH_FLOW: [[1, "FLOW"]],
    SPHCEL: [[1, "OFF SX SY SZ SXY SYZ SXZ IE DENS WFVIS VOL PLAS TEMP PLSR DAM1 DAM2 DAM3 DAM4 DAMA SA1 SA2 SA3 CR CAP K0 RK TD EFIB ISTA VPLA BFRAC WPLA SFIB DAM5 LSX LSY LSZ LSXY LSYZ LSXZ DIAMETER"]],
  };
  const GLOBAL = ["internal_energy", "kinetic_energy", "x_momentum", "y_momentum", "z_momentum", "mass", "time_step",
    "rotational_kinetic_energy", "external_work", "spring_energy", "contact_energy", "hourglass_energy",
    "elastic_contact_energy", "frictional_contact_energy", "damping_contact_energy", "plastic_work", "added_mass",
    "added_mass_percentage", "inlet_mass", "outlet_mass", "inlet_energy", "outlet_energy"];
  const TYPES = { 0: ["node", "NODE"], 1: ["brick", "BRICK"], 2: ["quad", "BRICK"], 3: ["shell", "SHELL"], 4: ["truss", "TRUSS"],
    5: ["beam", "BEAM"], 6: ["spring", "SPRING"], 7: ["sh3n", "SHELL"], 51: ["sphcel", "SPHCEL"], 100: ["nstrand", "NSTRAND"],
    101: ["interface", "INTER"], 102: ["rwall", "RWALL"], 103: ["rbody", "RBODY"], 104: ["section", "SECTIO"],
    105: ["cyl_joint", "CYL_JO"], 107: ["monvol", "MONVOL"], 108: ["accel", "ACCEL"], 110: ["frame", "FRAME"],
    111: ["fxbody", "FXBODY"], 113: ["gauge", "GAUGE"], 114: ["cluster", "CLUSTER"], 115: ["sph_flow", "SPH_FLOW"],
    116: ["surf", null], 117: ["tria", "BRICK"], 118: ["slipring", null], 119: ["retractor", "RETRACTOR"], 120: ["sensor", "SENSOR"] };
  const LISTS = {};
  for (const [k, segs] of Object.entries(TABLES)) { const m = new Map(); for (const [a, s] of segs) s.split(" ").forEach((n, i) => m.set(a + i, n)); LISTS[k] = m; }
  for (let j = 1; j <= 200; j++) for (const [i, c] of ["X", "Y", "Z"].entries()) LISTS.NODE.set(20 + 3 * (j - 1) + i, `D${c}_${String(j).padStart(3, "0")}`);
  const radName = (table, code) => (table && LISTS[table] && LISTS[table].get(code)) || `VAR_${code}`;

  /** stored as an impulse? (the rule of th_to_csv) */
  const IMPULSE = new Set(["FNX", "FNY", "FNZ", "FTX", "FTY", "FTZ", "MX", "MY", "MZ", "REACX", "REACY", "REACZ", "REACXX", "REACYY", "REACZZ",
    "|FNX|", "|FNY|", "|FNZ|", "|FX|", "|FY|", "|FZ|", "||FN||", "||F||", "FXI", "FYI", "FZI", "MXI", "MYI", "MZI"]);
  const isImpulse = (ityp, n) => IMPULSE.has(n) || (["FX", "FY", "FZ"].includes(n) && ityp !== 6) || (/^[FM][123]$/.test(n) && ityp === 104);

  /** readable component names (snake_case, so units are recognised); others keep the Radioss name in lower case */
  function compName(ityp, n) {
    const ax = (s) => ({ X: "x", Y: "y", Z: "z" })[s];
    let m;
    if ((m = /^FN([XYZ])$/.exec(n))) return `${ax(m[1])}_normal_force`;
    if ((m = /^FT([XYZ])$/.exec(n))) return `${ax(m[1])}_tangential_force`;
    if ((m = /^\|FN([XYZ])\|$/.exec(n))) return `${ax(m[1])}_abs_normal_force`;
    if ((m = /^\|F([XYZ])\|$/.exec(n))) return `${ax(m[1])}_abs_force`;
    if (n === "||FN||") return "normal_force_magnitude";
    if (n === "||F||") return "force_magnitude";
    if ((m = /^REAC([XYZ])$/.exec(n))) return `${ax(m[1])}_reaction_force`;
    if ((m = /^REAC([XYZ])\1$/.exec(n))) return `${ax(m[1])}_reaction_moment`;
    if ((m = /^F([XYZ])$/.exec(n)) && ![1, 2, 3, 7, 117].includes(ityp)) return `${ax(m[1])}_force`;
    if ((m = /^M([XYZ])$/.exec(n)) && ![1, 2, 3, 7, 117].includes(ityp)) return `${ax(m[1])}_moment`;
    if ((m = /^D([XYZ])$/.exec(n))) return `${ax(m[1])}_displacement`;
    if ((m = /^V([XYZ])$/.exec(n))) return `${ax(m[1])}_velocity`;
    if ((m = /^A([XYZ])$/.exec(n))) return `${ax(m[1])}_acceleration`;
    if ((m = /^DR([XYZ])$/.exec(n))) return `r${ax(m[1])}_displacement`;
    if ((m = /^VR([XYZ])$/.exec(n))) return `r${ax(m[1])}_velocity`;
    if ((m = /^AR([XYZ])$/.exec(n))) return `r${ax(m[1])}_acceleration`;
    if ((m = /^([XYZ])$/.exec(n)) && [0, 103].includes(ityp)) return `${ax(m[1])}_coordinate`;
    if ((m = /^C([XYZ])$/.exec(n)) && ityp === 104) return `${ax(m[1])}_centre_coordinate`;
    if ((m = /^L([XYZ])$/.exec(n)) && ityp === 6) return `${ax(m[1])}_elongation`;
    if ((m = /^([XYZ])MOM$/.exec(n))) return `${ax(m[1])}_momentum`;
    if ((m = /^([XYZ])CG$/.exec(n))) return `${ax(m[1])}_cg_coordinate`;
    if ((m = /^[FM]([123])$/.exec(n)) && [5, 104].includes(ityp)) return `${n[0] === "F" ? "f" : "m"}${m[1]}_${n[0] === "F" ? "force" : "moment"}`;
    if ((m = /^S(X|Y|Z|XY|YZ|XZ)$/.exec(n)) && [1, 2, 117].includes(ityp)) return `sig_${{ X: "xx", Y: "yy", Z: "zz", XY: "xy", YZ: "yz", XZ: "zx" }[m[1]]}`;
    const fixed = { IE: "internal_energy", KE: "kinetic_energy", HE: "hourglass_energy", RKE: "rotational_kinetic_energy", MASS: "mass",
      PLAS: "eps_plastic", THIC: "thickness", TEMP: "temperature", WORK: "work", PW: "plastic_work", CE_ELAST: "elastic_contact_energy",
      CE_FRIC: "frictional_contact_energy", CE_DAMP: "damping_contact_energy", VOL: "volume" };
    if (ityp === 4 && n === "F") return "axial_force";
    if (ityp === 4 && n === "L") return "length";
    if (fixed[n] && !(n === "IE" && [1, 2, 3, 7, 117].includes(ityp))) return fixed[n];
    return n.toLowerCase().replace(/[|]/g, "abs").replace(/[^a-z0-9_+-]/g, "_");
  }

  /** Fortran sequential records → list of DataView (byte order detected from the first record) */
  function records(buf) {
    const dv = new DataView(buf), out = [];
    const first = dv.byteLength >= 4 ? dv.getInt32(0, false) : 0;
    const le = !(first > 0 && first < 4096);
    let p = 0;
    while (p + 4 <= dv.byteLength) {
      const n = dv.getInt32(p, le);
      if (n < 0 || p + 8 + n > dv.byteLength || dv.getInt32(p + 4 + n, le) !== n) break;
      out.push(new DataView(buf, p + 4, n)); p += 8 + n;
    }
    return { recs: out, le, complete: p === dv.byteLength };
  }

  class RadTH {
    static isName(n) { return /T\d{2}$/.test(n); }
    static prefix(n) { return n.replace(/T\d{2}$/, ""); }

    /** files: one run's T01 (and restart continuations T02, T03 …) */
    static async open(fileList, onProgress = () => {}) {
      const files = [...fileList].filter((f) => RadTH.isName(f.name)).sort((a, b) => a.name.localeCompare(b.name));
      if (!files.length) throw new Error("no Radioss time-history file (jobT01)");
      const th = new RadTH(); th.files = files; th.truncated = []; th.cache = new Map(); th.kind = "radioss";
      for (let k = 0; k < files.length; k++) { await th._parse(files[k], k === 0); onProgress((k + 1) / files.length); }
      if (!th.times.length) throw new Error(`${files[0].name}: no output times`);
      th._index();
      return th;
    }

    async _parse(file, first) {
      const { recs, le, complete } = records(await file.arrayBuffer());
      if (recs.length < 4) throw new Error(`${file.name} is not a Radioss time-history file`);
      if (!complete) this.truncated.push(file.name);
      let r = 0;
      const ints = (v) => { const a = new Int32Array(v.byteLength >> 2); for (let i = 0; i < a.length; i++) a[i] = v.getInt32(4 * i, le); return a; };
      const text = (v, off, n) => { let s = ""; for (let i = 0; i < n && off + i < v.byteLength; i++) { const c = v.getUint8(off + i); s += c >= 32 && c < 127 ? String.fromCharCode(c) : " "; } return s.trim(); };
      const head = recs[r++], code = head.getInt32(0, le);
      if (code < 1000 || code > 100000) throw new Error(`${file.name}: unknown time-history format ${code}`);
      const tl = code >= 4021 ? 100 : code >= 3041 ? 80 : 40;
      const H = { code, tl, title: text(head, 4, 80) };
      r++;                                                   // version and date
      if (code > 3050) {
        r += 2; const fac = recs[r++];                       // flag, title length, unit factors (mass, length, time)
        if (fac.byteLength >= 12) H.fac = [0, 4, 8].map((o) => fac.getFloat32(o, le));
      }
      const [nPart, nMat, nGeo, nSubs, nGrp, nGlob] = ints(recs[r++]);
      H.glob = nGlob > 0 ? Array.from(ints(recs[r++])) : [];
      H.parts = [];
      for (let i = 0; i < nPart; i++) {
        const v = recs[r++], id = v.getInt32(0, le), nv = v.getInt32(v.byteLength - 4, le);
        H.parts.push({ id, title: text(v, 4, tl), codes: nv > 0 ? Array.from(ints(recs[r++])) : [] });
      }
      r += nMat + nGeo;
      H.subs = [];
      for (let i = 0; i < nSubs; i++) {
        const v = recs[r++], a = ints(v), [id, , nSub, nP, nv] = a;
        if (nSub > 0) r++; if (nP > 0) r++;
        H.subs.push({ id, title: text(v, 20, tl), codes: nv > 0 ? Array.from(ints(recs[r++])) : [] });
      }
      H.groups = [];
      for (let i = 0; i < nGrp; i++) {
        const v = recs[r++], [gid, ityp, , nEl, nv] = ints(v);
        const els = [];
        for (let j = 0; j < nEl; j++) { const e = recs[r++]; els.push({ id: e.getInt32(0, le), title: text(e, 4, tl) }); }
        H.groups.push({ id: gid, ityp, title: text(v, 20, tl), els, codes: nv > 0 ? Array.from(ints(recs[r++])) : [] });
      }
      // value count per output time, in file order
      const nPartV = H.parts.reduce((s, p) => s + p.codes.length, 0), nSubV = H.subs.reduce((s, p) => s + p.codes.length, 0);
      const blocks = [1, nGlob > 0 ? nGlob : -1, nPart > 0 && nPartV > 0 ? nPartV : -1, nSubV > 0 ? nSubV : -1,
        ...H.groups.map((g) => g.els.length * g.codes.length)].filter((n) => n >= 0);
      const width = blocks.reduce((s, n) => s + n, 0) - 1;     // values after the time
      if (first) { this.H = H; this.width = width; this.times = []; this.rows = []; }
      else if (width !== this.width || JSON.stringify(H.groups.map((g) => [g.ityp, g.codes, g.els.length])) !== JSON.stringify(this.H.groups.map((g) => [g.ityp, g.codes, g.els.length]))) {
        console.warn(`${file.name}: different time-history layout, not appended`); return;
      }
      const tLast = this.times.length ? this.times[this.times.length - 1] : -Infinity;
      for (;;) {
        if (r + blocks.length > recs.length) break;
        const row = new Float32Array(width); let k = 0, ok = true, t = 0;
        for (let b = 0; b < blocks.length; b++) {
          const v = recs[r + b], n = blocks[b];
          if (v.byteLength !== 4 * n) { ok = false; break; }
          if (b === 0) t = v.getFloat32(0, le);
          else for (let i = 0; i < n; i++) row[k++] = v.getFloat32(4 * i, le);
        }
        if (!ok) { if (!this.truncated.includes(file.name)) this.truncated.push(file.name); break; }
        r += blocks.length;
        if (t > tLast) { this.times.push(t); this.rows.push(row); }
      }
    }

    /** column map: branch → {ids, names, comps: Map(comp → {cols: Map(entityIndex → flat offset), impulse, rad})} */
    _index() {
      const H = this.H, B = new Map();
      const branch = (name) => { if (!B.has(name)) B.set(name, { ids: [], names: [], idx: new Map(), comps: new Map(), derived: new Map() }); return B.get(name); };
      const ent = (br, id, title) => { const key = String(id); if (!br.idx.has(key)) { br.idx.set(key, br.ids.length); br.ids.push(id); br.names.push(title || ""); } return br.idx.get(key); };
      const put = (br, comp, e, off, imp, rad) => {
        if (!br.comps.has(comp)) br.comps.set(comp, { cols: new Map(), impulse: imp, rad });
        const c = br.comps.get(comp); if (!c.cols.has(e)) c.cols.set(e, off);
      };
      let off = 0;
      if (H.glob.length) {
        const g = branch("glstat"); ent(g, 0, "global");
        H.glob.forEach((code) => put(g, GLOBAL[code - 1] || `global_${code}`, 0, off++, false, GLOBAL[code - 1] ? null : `global ${code}`));
      }
      for (const p of H.parts) { const br = branch("matsum"), e = ent(br, p.id, p.title); for (const c of p.codes) { const n = radName("PART", c); put(br, compName(-1, n), e, off++, false, n); } }
      for (const p of H.subs) { const br = branch("subset"), e = ent(br, p.id, p.title); for (const c of p.codes) { const n = radName("PART", c); put(br, compName(-1, n), e, off++, false, n); } }
      for (const g of H.groups) {
        const [bn, table] = TYPES[g.ityp] || [`th_type_${g.ityp}`, null], br = branch(bn);
        const names = g.codes.map((c) => radName(table, c));
        for (const el of g.els) {
          const e = ent(br, el.id, el.title || (g.ityp >= 100 ? g.title : ""));
          for (const n of names) put(br, compName(g.ityp, n), e, off++, isImpulse(g.ityp, n), n);
        }
      }
      // derived: total force from normal + tangential parts; global total energy and energy ratio
      for (const bn of ["interface", "rwall", "section"]) {
        const br = B.get(bn); if (!br) continue;
        const ok = ["x", "y", "z"].every((a) => br.comps.has(`${a}_normal_force`) && br.comps.has(`${a}_tangential_force`));
        if (ok) { for (const a of ["x", "y", "z"]) br.derived.set(`${a}_force`, { sum: [`${a}_normal_force`, `${a}_tangential_force`] }); br.derived.set("resultant_force", { norm: ["x_force", "y_force", "z_force"] }); }
      }
      const g = B.get("glstat");
      if (g && g.comps.has("internal_energy") && g.comps.has("kinetic_energy")) {
        g.derived.set("total_energy", { sum: ["internal_energy", "kinetic_energy", "rotational_kinetic_energy"].filter((c) => g.comps.has(c)) });
        g.derived.set("energy_ratio", { ratio: true });
      }
      this.B = B;
    }

    // ---------------------------------------------------------------- Binout-compatible queries
    branches() { return [...this.B.keys()].filter((k) => { const b = this.B.get(k); return b.comps.size || b.derived.size; }).sort(); }
    branch(path) { const b = this.B.get(path); if (!b) throw new Error(`branch '${path}' not in time history`); return b; }
    components(path) { const b = this.branch(path); return ["time", ...b.comps.keys(), ...b.derived.keys()].sort(); }
    metadataNames() { return []; }
    async ids(path) { return Float64Array.from(this.branch(path).ids); }
    async entityNames(path) { const b = this.branch(path), m = new Map(); b.ids.forEach((id, k) => { if (b.names[k]) m.set(id, b.names[k]); }); return m; }
    async columnLabels(path, name) { const { ncol } = await this.read(path, name); const ids = this.branch(path).ids; return name === "time" ? ["time"] : ids.slice(0, ncol).map(String); }
    async time() { return Float64Array.from(this.times); }
    async column(path, name, col) { const a = await this.read(path, name), y = new Float64Array(a.nrow); for (let i = 0; i < a.nrow; i++) y[i] = a.data[i * a.ncol + col]; return y; }
    /** Radioss variable name behind a component (for labels), or null */
    radiossName(path, name) { const c = this.branch(path).comps.get(name); return c ? c.rad : null; }

    async read(path, name) {
      const key = path + "\u0000" + name;
      if (this.cache.has(key)) return this.cache.get(key);
      const b = this.branch(path), nrow = this.times.length;
      let out;
      if (name === "time") out = { nrow, ncol: 1, data: Float64Array.from(this.times) };
      else if (b.comps.has(name)) {
        const c = b.comps.get(name), ncol = b.ids.length, data = new Float64Array(nrow * ncol).fill(NaN);
        for (const [e, off] of c.cols) {
          const y = this._col(off, c.impulse);
          for (let i = 0; i < nrow; i++) data[i * ncol + e] = y[i];
        }
        out = { nrow, ncol, data };
      } else if (b.derived.has(name)) {
        const d = b.derived.get(name), ncol = b.ids.length, data = new Float64Array(nrow * ncol);
        if (d.ratio) {
          const te = await this.read(path, "total_energy"), ext = b.comps.has("external_work") ? await this.read(path, "external_work") : null;
          for (let i = 0; i < nrow; i++) { const e0 = te.data[0] + (ext ? ext.data[i] : 0); data[i] = e0 ? te.data[i] / e0 : NaN; }
        } else if (d.sum) {
          for (const c of d.sum) { const a = await this.read(path, c); for (let i = 0; i < data.length; i++) data[i] += a.data[i]; }
        } else if (d.norm) {
          const a = await Promise.all(d.norm.map((c) => this.read(path, c)));
          for (let i = 0; i < data.length; i++) data[i] = Math.hypot(a[0].data[i], a[1].data[i], a[2].data[i]);
        }
        out = { nrow, ncol, data };
      } else throw new Error(`'${name}' not in ${path}`);
      this.cache.set(key, out);
      return out;
    }
    /** one stored value series; impulses → forces by central differences (one-sided at the ends), as th_to_csv */
    _col(off, impulse) {
      const n = this.times.length, t = this.times, y = new Float64Array(n);
      for (let i = 0; i < n; i++) y[i] = this.rows[i][off];
      if (!impulse || n < 2) return y;
      const f = new Float64Array(n);
      f[0] = (y[1] - y[0]) / (t[1] - t[0]);
      for (let i = 1; i < n - 1; i++) f[i] = (y[i + 1] - y[i - 1]) / (t[i + 1] - t[i - 1]);
      f[n - 1] = (y[n - 1] - y[n - 2]) / (t[n - 1] - t[n - 2]);
      return f;
    }
    /** every stored column in file order with its Radioss name and value series (forces already converted) */
    flatColumns() {
      const out = [], H = this.H; let off = 0;
      H.glob.forEach((c) => out.push({ group: "global", entity: "", name: GLOBAL[c - 1] || `global ${c}`, y: this._col(off++, false) }));
      for (const [list, lab] of [[H.parts, "part"], [H.subs, "subset"]]) for (const p of list) for (const c of p.codes) out.push({ group: lab, entity: p.title, name: radName("PART", c), y: this._col(off++, false) });
      for (const g of H.groups) {
        const tb = (TYPES[g.ityp] || [])[1], names = g.codes.map((c) => radName(tb, c));
        for (const el of g.els) for (const n of names) out.push({ group: g.title, entity: el.id, name: n, y: this._col(off++, isImpulse(g.ityp, n)) });
      }
      return out;
    }
    summary() {
      const g = this.H.groups.map((x) => (TYPES[x.ityp] || [`type ${x.ityp}`])[0]);
      return `${this.times.length} outputs to t = ${this.times[this.times.length - 1].toPrecision(4)} · ${this.H.glob.length} global, ${this.H.parts.length} parts, ${this.H.groups.length} TH groups (${[...new Set(g)].join(", ")})`;
    }
  }

  return { RadTH, isName: RadTH.isName, prefix: RadTH.prefix, compName, TABLES };
})();
if (typeof module !== "undefined") module.exports = BVRadTH;
