# Units, filters, math and crash metrics

## Units

LS-DYNA writes numbers without units, so BinView needs to know each model's **unit system**. Set it per run under
**Units**; the default for new runs is in **Tools → Settings**.

| System | Length | Time | Mass | Force | Stress | Energy |
|---|---|---|---|---|---|---|
| kg · mm · ms (default) | mm | ms | kg | kN | GPa | J |
| kg · m · s (SI) | m | s | kg | N | Pa | J |
| ton · mm · s | mm | s | t | N | MPa | mJ |
| g · mm · ms | mm | ms | g | N | MPa | mJ |
| kg · mm · s | mm | s | kg | mN | kPa | µJ |
| lbf · in · s | in | s | lbf·s²/in | lbf | psi | lbf·in |

Internally every curve is stored in SI with its dimension (mass, length and time exponents). That has three
consequences:
- **Display units are independent of the model.** Each axis can show J or kJ, N or kN, mm or m, ms or s, MPa or GPa and so on.
  The default preset is **kN · mm · ms · kg**.
- **Runs in different unit systems** can be plotted, compared and combined directly.
- **Units follow the math:** integrating force over displacement gives energy, and differentiating displacement gives velocity.

The quantity of each variable is recognised from its name (force, displacement, velocity, energy, stress …).
Dimensionless names such as `*_ratio` stay dimensionless.

## Filters

Filters are in their own **Filters** section, separate from Math. Their time units are read from the curve, so a
CFC 60 filter is correct whether the model ran in s or ms.

| Filter | Notes |
|---|---|
| CFC 60 / 180 / 600 / 1000 | SAE J211 channel frequency classes: a phaseless 2-pole Butterworth run forwards and backwards, with corner frequency 2.0775 × CFC |
| Custom CFC | any class |
| Butterworth low-pass | 2-pole run forwards and backwards (no phase shift), −3 dB at the given frequency |
| Moving average | window in points |
| Time range | keeps the part of the curve between two times (display units) |

*Hide originals* replaces the curves instead of adding filtered copies, and **Reset** undoes the last filter.
Filters only accept curves whose x axis is time.

## Math

Select curves in the Curves list (in click order, which matters for cross-plots and divisions), pick an operation and **Apply**.

- **One curve:** integrate, differentiate, scale, offset (in display units), zero at start, absolute value, negate, resample to a uniform step.
- **Several curves:** add, subtract, multiply, divide, resultant (√Σy²), average, upper and lower envelope.
- **Cross-plot:** the 1st selected curve becomes x and the 2nd becomes y, matched in time. The time of each point is
  kept, so cross-plots can be coloured by time.

## Force–displacement and energy

1. Plot the impactor displacement and the contact force. For example, integrate `matsum` rigid-body velocity to get
   displacement, and use `ncforc` or `rcforc` for force.
2. Select displacement first, then force, and choose **Cross-plot**. The result opens on its own page.
3. Select the cross-plot and **Integrate**. The result is recognised as energy and goes on the right axis, in kJ for example.

**Measure → Crush metrics** reports, for the loading phase (up to maximum displacement):
- absorbed energy;
- mean crush force (energy ÷ stroke);
- peak force;
- crush force efficiency (CFE = mean ÷ peak).

An optional stroke limit restricts the calculation.

## Insights

When a run opens, BinView checks it and shows compact cards, each marked **ok**, **warning** or **problem**.
Click a card to plot its evidence.

| Card | Warning / problem when |
|---|---|
| Energy balance | information: total energy |
| Energy ratio | total energy ratio outside 1 ± 5 % (problem beyond ± 10 %) |
| Hourglass energy | above 5 % of internal energy (problem above 10 %) |
| Sliding interface energy | negative sliding energy above 1 % of total (problem above 5 %) |
| Time step | time step dropped more than 30 % from the start (problem above 60 %) |
| Mass scaling | added mass above 1 % (problem above 5 %) |
| Element erosion | information: eroded energy |
| Energy absorbers | information: parts ranked by internal energy |
| Peak contact force | information: largest contact force and when it occurs |
