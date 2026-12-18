# HORIZON

Real-time WebGL gravitational lensing and Schwarzschild geodesic raymarcher — zero dependencies, single static deployment.

## Live
[https://lyn1dev.github.io/horizon/](https://lyn1dev.github.io/horizon/)

## Features
- Exact Schwarzschild null geodesic ray integration ($\mathbf{a} = -\frac{3}{2} r_s |\mathbf{h}|^2 \mathbf{p}/r^5$) via energy-preserving RK4 stepping
- Exact equatorial plane crossing interpolation (zero stepping bands on the accretion disk)
- Seamless Keplerian-sheared spiral plasma filaments with fine concentric ringlets
- Relativistic Doppler beaming and gravitational redshift
- Multi-pass HDR bloom + horizontal anamorphic flare + ACES filmic tone mapping
- Four colorways: **HELIUM**, **SOLAR**, **CRIMSON**, **MONO**
- Procedural Web Audio cosmic drone reacting to horizon distance, mass, and spin
- Adaptive resolution governor for smooth framerates on desktop and mobile

## Controls
- **Drag / Pinch / Scroll** — Orbit and zoom
- **1–4** — Camera presets (`EQUATOR`, `GRAZE`, `POLAR`, `EINSTEIN`)
- **Space** — Pause / resume time
- **T** — Tuning panel
- **M** — Audio drone
- **P** — Save PNG frame
- **H** — Zen mode (hide HUD)
- **R** — Reset defaults
