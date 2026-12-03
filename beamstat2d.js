/* beamstat2d.js --------------------------------------------------------------
   Static load effects of road vehicles on a 2D beam, by influence lines: a port of
   BeamStat2D.m in BeamStat_road (2026-11-07); see its header for the method and the models.

   BS.influenceLines(inp)         inp: L [m], EI (one or per span), dL, bc [[x, dir, K]], xp,
                                  onProgress (optional, fraction done)
   BS.loadEffect(IL, type, opt)   type: a to o, LM1, LM2; opt: dyn, v, BK, dx, w, freq, gapL, both
   BS.vehicleModel(type, BK, gapL, w, freq)   load model definition
   BS.lanes(w)                    [n1, wl, wr], notional lanes of LM1, EN 1991-2:2024 Table 6.1

   Influence lines: arrays of columns, IL.M[section][load position], Float64Array.
   Envelopes: LE.M = [lo, hi], per section.

   Andreas Andersson, 2026-11-05 (assisted by Claude)
---------------------------------------------------------------------------*/
(function (root) {
'use strict';

const BS = {};
const rnd = x => (x < 0 ? -Math.round(-x) : Math.round(x));      // as MATLAB round
const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const clip = (v, a, b) => Math.min(Math.max(v, a), b);

// number of elements: a short bridge gets at least 100
BS.nElements = (Ltot, dL) => { const n = rnd(Ltot / dL); return Ltot < 10 ? Math.max(n, 100) : n; };

// ================================================== influence lines
BS.influenceLines = function (inp) {
    const tol = inp.tol === undefined ? 1e-9 : inp.tol;
    const L = inp.L, Ltot = sum(L);
    const nEL = BS.nElements(Ltot, inp.dL), dL = Ltot / nEL, n = nEL + 1, nDof = 2 * nEL + 2;
    const xn = new Float64Array(n); for (let i = 0; i < n; i++) xn[i] = i * dL;
    let bc = inp.bc && inp.bc.length ? inp.bc.map(b => [b[0], b[1] === undefined ? 1 : b[1], b[2] || 0]) : null;
    if (!bc) { bc = [[0, 1, 0]]; let s = 0; for (const l of L) { s += l; bc.push([s, 1, 0]); } }
    const xp = inp.xp ? Array.from(inp.xp) : Array.from(xn);

    // flexural rigidity per element
    const EI = Array.isArray(inp.EI) ? inp.EI : [inp.EI];
    const EIe = new Float64Array(nEL).fill(EI[0]);
    if (EI.length > 1) {
        let a = 0;
        L.forEach((l, i) => {
            const b = a + l;
            for (let e = 0; e < nEL; e++) { const xm = (xn[e] + xn[e + 1]) / 2; if (xm > a && xm <= b) EIe[e] = EI[i]; }
            a = b;
        });
    }

    // K as band rows, half bandwidth 3
    const hb = 3, K = new Float64Array(nDof * (2 * hb + 1));
    const ke = [12, 6 * dL, -12, 6 * dL, 6 * dL, 4 * dL * dL, -6 * dL, 2 * dL * dL,
                -12, -6 * dL, 12, -6 * dL, 6 * dL, 2 * dL * dL, -6 * dL, 4 * dL * dL];
    for (let e = 0; e < nEL; e++) {
        const f = EIe[e] / (dL * dL * dL), d0 = 2 * e;
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++)
            K[(d0 + a) * (2 * hb + 1) + (b - a) + hb] += f * ke[4 * a + b];
    }
    // boundary conditions
    for (const b of bc) if (b[0] < -1e-9 || b[0] > Ltot + 1e-9) throw new Error(`support positions must lie on the beam, 0 to ${Ltot} m`);
    const sn = bc.map(b => rnd(b[0] / dL));                      // support nodes
    const bdof = bc.map((b, i) => 2 * sn[i] + b[1] - 1);         // support dofs
    const rig = bc.map(b => !isFinite(b[2]) || b[2] <= 0);
    bc.forEach((b, i) => { if (!rig[i]) K[bdof[i] * (2 * hb + 1) + hb] += b[2]; });
    const fix = new Uint8Array(nDof);
    bc.forEach((b, i) => { if (rig[i]) fix[bdof[i]] = 1; });

    // band Cholesky of the free dofs, one factorisation for all the loads
    const fd = []; const map = new Int32Array(nDof).fill(-1);
    for (let i = 0; i < nDof; i++) if (!fix[i]) { map[i] = fd.length; fd.push(i); }
    const nf = fd.length, Lc = new Float64Array(nf * (hb + 1));   // Lc[i*(hb+1)+k]: L(i, i-k)
    for (let i = 0; i < nf; i++) {
        for (let k = hb; k >= 0; k--) {
            const j = i - k; if (j < 0) continue;
            const dd = fd[i] - fd[j];
            let v = dd <= hb ? K[fd[i] * (2 * hb + 1) - dd + hb] : 0;
            for (let m = 1; m <= hb - k; m++) {
                if (j - m < 0) break;
                v -= Lc[i * (hb + 1) + k + m] * Lc[j * (hb + 1) + m];
            }
            if (k === 0) {
                if (!(v > 1e-12 * K[fd[i] * (2 * hb + 1) + hb])) throw new Error('the beam is a mechanism: check the supports');
                Lc[i * (hb + 1)] = Math.sqrt(v);
            } else Lc[i * (hb + 1) + k] = v / Lc[j * (hb + 1)];
        }
    }

    // sections
    const ns = xp.length;
    const ie = new Int32Array(ns), ss = new Float64Array(ns);
    xp.forEach((xv, j) => {
        const t = xv / dL;
        ie[j] = Math.min(Math.max(Math.floor(t + 1e-9), 0), nEL - 1);
        ss[j] = clip(t - ie[j], 0, 1);
    });
    const col = () => Array.from({ length: ns }, () => new Float64Array(n));
    const M = col(), V = col(), d = col(), r = col();
    const RF = bc.map(() => new Float64Array(n));

    // unit downward load at every node.  Two steps of iterative refinement: the round-off of
    // the band Cholesky grows fast with the number of elements (midspan moment 3e-5 at 1300
    // elements, 6e-3 at 5000), after refinement below 1e-6 (as BeamStat_rail, 2026-11-05)
    const D = new Float64Array(nDof), y = new Float64Array(nf), res = new Float64Array(nf);
    const solve = (z, i0) => {
        for (let i = i0; i < nf; i++) {
            let v = z[i];
            for (let k = 1; k <= hb && i - k >= 0; k++) v -= Lc[i * (hb + 1) + k] * z[i - k];
            z[i] = v / Lc[i * (hb + 1)];
        }
        for (let i = nf - 1; i >= 0; i--) {
            let v = z[i];
            for (let k = 1; k <= hb && i + k < nf; k++) v -= Lc[(i + k) * (hb + 1) + k] * z[i + k];
            z[i] = v / Lc[i * (hb + 1)];
        }
    };
    const prog = inp.onProgress, pStep = Math.max(1, Math.ceil(n / 100));   // optional callback, fraction done
    for (let c = 0; c < n; c++) {
        if (prog && c % pStep === 0) prog(c / n);
        y.fill(0);
        const k0 = map[2 * c];
        if (k0 >= 0) {
            y[k0] = -1;
            solve(y, k0);
            for (let it = 0; it < 2; it++) {
                for (let i = 0; i < nf; i++) {                   // residual F - K y of the free dofs
                    const g = fd[i];
                    let s = 0;
                    for (let k = -hb; k <= hb; k++) { const q = g + k; if (q >= 0 && q < nDof && map[q] >= 0) s += K[g * (2 * hb + 1) + k + hb] * y[map[q]]; }
                    res[i] = (i === k0 ? -1 : 0) - s;
                }
                solve(res, 0);
                for (let i = 0; i < nf; i++) y[i] += res[i];
            }
        }
        D.fill(0);
        for (let i = 0; i < nf; i++) D[fd[i]] = y[i];
        for (let j = 0; j < ns; j++) {
            const e = ie[j], s = ss[j], v1 = D[2 * e], f1 = D[2 * e + 1], v2 = D[2 * e + 2], f2 = D[2 * e + 3], EIs = EIe[e];
            M[j][c] = EIs / (dL * dL) * ((-6 + 12 * s) * v1 + dL * (-4 + 6 * s) * f1 + (6 - 12 * s) * v2 + dL * (-2 + 6 * s) * f2);
            V[j][c] = EIs / (dL * dL * dL) * (12 * (v1 - v2) + 6 * dL * (f1 + f2));
            d[j][c] = (1 - 3 * s * s + 2 * s * s * s) * v1 + dL * (s - 2 * s * s + s * s * s) * f1
                    + (3 * s * s - 2 * s * s * s) * v2 + dL * (-s * s + s * s * s) * f2;
            r[j][c] = (-6 * s + 6 * s * s) / dL * v1 + (1 - 4 * s + 3 * s * s) * f1
                    + (6 * s - 6 * s * s) / dL * v2 + (-2 * s + 3 * s * s) * f2;
        }
        bc.forEach((b, i) => {
            const g = bdof[i];
            if (rig[i]) {
                let v = 0;
                for (let k = -hb; k <= hb; k++) if (g + k >= 0 && g + k < nDof) v += K[g * (2 * hb + 1) + k + hb] * D[g + k];
                if (b[1] === 1 && sn[i] === c) v += 1;           // - F at the support dof
                RF[i][c] = v;
            } else RF[i][c] = -b[2] * D[g];
        });
    }

    // round off small values; not d and r, whose ordinates are of order 1e-9
    const out = { xp, dL, Ltot, bc, supX: sn.map(s => s * dL), supDir: bc.map(b => b[1]), sn, rig };
    const round0 = A => A.forEach(c => { for (let i = 0; i < c.length; i++) if (Math.abs(c[i]) < tol) c[i] = 0; });
    out.M = M; out.V = V; out.d = d; out.r = r; out.RF = RF; out.x = xn;
    round0(out.M); round0(out.V); round0(out.RF);
    let chk = 0;
    for (let i = 0; i < n; i++) {
        let s = 0; bc.forEach((b, q) => { if (b[1] === 1) s += out.RF[q][i]; });
        chk = Math.max(chk, Math.abs(s - 1));
    }
    out.chk = chk;
    return out;
};

// ================================================== load effect
// determining length L for the dynamic allowance, TRVINFRA-00331 Bilaga 2, 1a, 1b
BS.determiningLength = function (Ls) {
    const n = Ls.length;
    if (n === 1) return Ls[0];
    if (n <= 5) return Math.max((1 + 0.1 * n) * sum(Ls) / n, Math.max(...Ls));
    let best = Infinity;                                         // lowest mean of five adjacent spans
    for (let i = 0; i + 5 <= n; i++) best = Math.min(best, sum(Ls.slice(i, i + 5)) / 5);
    return 1.5 * best;
};
// dynamic allowance (%), TRVINFRA-00331 (8-1), at most 35 %
BS.dynAllowance = (L, v) => Math.min((180 + 8 * (v - 10)) / (20 + L), 35);
// dynamic allowance (%) of a heavy transport, TRVINFRA-00331 (17-1); 0 for v <= 10 km/h.
// v3.0 prints 80(v - 10), a misprint (2026-12-03): TDOK 2013:0267 v1-v7 and TRVINFRA-00331
// v1.0, v2.0 have 8(v - 10), as (8-1), and (17-2) = 740/(20 + L) is (8-1) at 80 km/h; so 8
// here.  No upper limit in the longitudinal direction (35 % only transversely, K224275).
BS.dynTransport = (L, v) => (v <= 10 ? 0 : (180 + 8 * (v - 10)) / (20 + L));

const optDefaults = o => Object.assign({ v: 80, dyn: true, both: true, Lphi: null, BK: 'BK1', gapL: 45, dx: 0.2, w: 3, freq: false, uv: null }, o || {});
// spans and determining length of the dynamic allowance
function phiLength(IL, opt) {
    const x = IL.x, n = x.length;
    const sup = [...new Set(IL.supX.filter((_, i) => IL.supDir[i] === 1))].sort((a, b) => a - b);
    const Ls = []; for (let i = 1; i < sup.length; i++) Ls.push(sup[i] - sup[i - 1]);
    if (!Ls.length) Ls.push(x[n - 1] - x[0]);
    return [opt.Lphi === null || opt.Lphi === undefined ? BS.determiningLength(Ls) : opt.Lphi, Ls];
}
// the arrangements to sweep: the vehicle in one or both running directions, and for q on
// one side only (G.qs = 3, the special vehicle, K224267) q before or after it
function runWays(G, both) {
    let Gd = [G]; if (both) Gd.push(mirror(G));
    if (G.qs === 3) Gd = Gd.flatMap(g => [Object.assign({}, g, { qs: 1 }), Object.assign({}, g, { qs: 2 })]);
    return Gd;
}

BS.loadEffect = function (IL, type, opt0) {
    const opt = optDefaults(opt0);
    if (opt0 && opt0.w == null && opt0.lanes != null) opt.w = 3 * opt0.lanes;   // the earlier input: lanes of LM1
    const T = BS.vehicleModel(type, opt.BK, opt.gapL, opt.w, opt.freq, opt.uv);
    const x = IL.x, dL = IL.dL, n = x.length, Gr = toGrid(T, dL, opt.dx), G0 = Gr.G;

    // determining length and dynamic allowance, one value for the bridge; the special
    // vehicle by (17-1) at its own speed
    const [Lphi, Ls] = phiLength(IL, opt);
    let Dp = T.name === 'U' ? BS.dynTransport(Lphi, T.v) : BS.dynAllowance(Lphi, opt.v), phi = 1;
    if (opt.dyn && !T.name.startsWith('LM')) phi = 1 + Dp / 100; else Dp = 0;   // LM1, LM2: included in the loads

    // every quantity, in one or both directions (and q on either side of U); D also on d and r (B:c)
    const Gd = runWays(G0, opt.both);
    const Q = ['M', 'V', 'd', 'r', 'RF'], out = {}, dr = {};
    for (const q of Q) {
        const f = phi, cols = IL[q], m = cols.length;
        const lo = new Float64Array(m), hi = new Float64Array(m), dlo = new Uint8Array(m).fill(1), dhi = new Uint8Array(m).fill(1);
        for (let j = 0; j < m; j++) {
            lo[j] = sweep(cols[j], dL, n, Gd[0], f, -1);
            hi[j] = sweep(cols[j], dL, n, Gd[0], f, +1);
            for (let k = 1; k < Gd.length; k++) {
                const a = sweep(cols[j], dL, n, Gd[k], f, -1), b = sweep(cols[j], dL, n, Gd[k], f, +1);
                if (a < lo[j]) { lo[j] = a; dlo[j] = k + 1; }
                if (b > hi[j]) { hi[j] = b; dhi[j] = k + 1; }
            }
        }
        out[q] = [lo, hi]; dr[q] = [dlo, dhi];
    }
    out.xp = IL.xp; out.x = x; out.supX = IL.supX; out.supDir = IL.supDir;
    out.phi = phi; out.D = Dp; out.Lphi = Lphi; out.Lspan = Ls; out.v = opt.v;
    out.type = T.name; out.T = T; out.snap = Gr.snap;

    // peak values, and the arrangement behind each
    out.xpeak = {}; out.pos = {}; out.chk = 0;
    const pk = [['Mmax', 'M', 1], ['Mmin', 'M', -1], ['Vmax', 'V', 0], ['dmax', 'd', 0], ['rmax', 'r', 0], ['RFmax', 'RF', 1], ['RFmin', 'RF', -1]];
    for (const [nm, qn, c] of pk) {
        const E = out[qn];
        let xq, iv;
        if (qn === 'RF') {
            xq = IL.supX;
            iv = IL.supDir.map((d, i) => (d === 1 ? i : -1)).filter(i => i >= 0);
            if (!iv.length) iv = xq.map((_, i) => i);
        } else { xq = IL.xp; iv = xq.map((_, i) => i); }
        let k = iv[0], sd = c >= 0 ? 1 : 0, v;
        if (c > 0) { v = -Infinity; for (const i of iv) if (E[1][i] > v) { v = E[1][i]; k = i; } }
        else if (c < 0) { v = Infinity; for (const i of iv) if (E[0][i] < v) { v = E[0][i]; k = i; } }
        else {
            let best = -1;
            for (const s of [0, 1]) for (const i of iv) if (Math.abs(E[s][i]) > best) { best = Math.abs(E[s][i]); k = i; sd = s; }
            v = E[sd][k];
        }
        out[nm] = v; out.xpeak[nm] = xq[k];
        const f = phi, dk = dr[qn][sd][k];
        const C = config(IL[qn][k], x, dL, n, Gd[dk - 1], f, 2 * sd - 1);
        C.name = nm; C.quant = qn; C.x = xq[k]; C.dir = dk;
        C.h = IL[qn][k]; C.val = v; C.q = T.q;
        out.chk = Math.max(out.chk, Math.abs(C.sum - v) / Math.max(Math.abs(v), Number.EPSILON));
        delete C.sum;
        out.pos[nm] = C;
    }
    return out;
};

// ================================================== equivalent A/B of the special vehicle
// TRVINFRA-00331 K164852 (individual load effect calculation): per type vehicle a to o, in
// one lane with its own q and D by (8-1) at opt.v, the smallest A (a) or B (b to o) at
// which it gives at least the effect of U at the critical sections of U: in each span (and
// overhang) the section of its largest M and V of each sign (V at a node is the value just
// right of it), and every vertical support, both signs.  q does not scale with A/B, so for
// the vehicles with q the value is the root of f(X) = e (false position, Illinois), the
// others are linear.  A of vehicle a is converted to B with the A/B of opt.BK.  As equivAB in
// BeamStat2D.m (version 2, 2026-12-03).
//   Q = BS.equivAB(IL, opt, LEu)   opt as loadEffect, with opt.uv; LEu the load effect of U
//                                  if already computed (else computed here); opt.prog(fr)
//                                  for progress, returning true cancels (Q = null)
//   Q.names a to o; Q.X (A for a, B for the others), Q.A, Q.B (N), Q.gov, Q.x the governing
//   effect and section, Q.low the index of the lowest B; Q.crit {eff, x, Eu, X[row][vehicle]}
//   with Eu signed; Q.ratio, Q.BK, Q.Du, Q.Dt (%), Q.Lphi, Q.vU, Q.v, Q.dyn, Q.Tu, Q.LEu.
//   Infinity: the vehicle cannot cover U there.
BS.equivAB = function (IL, opt0, LEu0) {
    const opt = optDefaults(opt0);
    const names = 'abcdefghijklmno'.split(''), nV = names.length;
    const x = IL.x, dL = IL.dL, n = x.length;
    const [Lphi] = phiLength(IL, opt);
    const Tu = BS.vehicleModel('U', null, null, 3, false, opt.uv);
    let Dt = BS.dynAllowance(Lphi, opt.v), Du = BS.dynTransport(Lphi, Tu.v);
    if (!opt.dyn) { Dt = 0; Du = 0; }
    const pt = 1 + Dt / 100;
    const Tbk = BS.vehicleModel('c', opt.BK, opt.gapL, 3), ratio = Tbk.A / Tbk.B;   // A/B of the class
    const LEu = LEu0 || BS.loadEffect(IL, 'U', Object.assign({}, opt, { w: 3 }));

    // the effects to cover; the reactions at vertical supports only
    let iv = IL.supDir.map((d, i) => (d === 1 ? i : -1)).filter(i => i >= 0);
    if (!iv.length) iv = IL.supX.map((_, i) => i);
    const ef = [['Mmax', 'M', 1], ['Mmin', 'M', -1], ['Vmax', 'V', 1], ['Vmin', 'V', -1], ['RFmax', 'RF', 1], ['RFmin', 'RF', -1]];
    const E = ef.map(([, qn, s]) => {
        const cols = qn === 'RF' ? iv : IL[qn].map((_, i) => i), xs = qn === 'RF' ? iv.map(i => IL.supX[i]) : Array.from(IL.xp);
        let tol = 0;
        cols.forEach(c => { tol = Math.max(tol, Math.abs(LEu[qn][0][c]), Math.abs(LEu[qn][1][c])); });
        tol *= 1e-6;
        const eu = cols.map(c => { const v = s * LEu[qn][s > 0 ? 1 : 0][c]; return v <= tol ? NaN : v; });   // NaN: nothing to cover
        return { cols, xs, eu };
    });

    // critical sections: per span (and overhang) the largest of U, each sign; every reaction
    const xb = [...new Set([x[0], ...IL.supX.filter((_, i) => IL.supDir[i] === 1), x[n - 1]])].sort((a, b) => a - b);
    const cr = E.map((Ee, e) => {
        const c = Ee.eu.map(() => false);
        if (ef[e][1] === 'RF') return Ee.eu.map(v => !isNaN(v));
        for (let b = 0; b + 1 < xb.length; b++) {
            // V at a node is the value just right of it, so the right end of a span belongs
            // to the next one, except at the end of the beam
            let xr = xb[b + 1] + 1e-9;
            if (ef[e][1] === 'V' && b < xb.length - 2) xr = xb[b + 1] - 1e-9;
            let j = -1, best = -Infinity;
            Ee.xs.forEach((xv, i) => { if (xv >= xb[b] - 1e-9 && xv <= xr && !isNaN(Ee.eu[i]) && Ee.eu[i] > best) { best = Ee.eu[i]; j = i; } });
            if (j >= 0) c[j] = true;
        }
        return c;
    });

    // per vehicle and critical section: the value needed (Infinity: cannot cover it)
    const X = names.map(() => ef.map(() => null));
    for (let k = 0; k < nV; k++) {
        const T1 = BS.vehicleModel(names[k], [1, 1], opt.gapL, 3);   // A = B = 1 N
        const Gd = runWays(toGrid(T1, dL, opt.dx).G, opt.both);
        ef.forEach(([, qn, s], e) => {
            const Ee = E[e], Xk = Ee.eu.map(() => NaN);
            Ee.cols.forEach((c, i) => {
                if (!cr[e][i]) return;
                const z = IL[qn][c], eu = Ee.eu[i];
                const P = Gd.map(G => sweepParts(z, dL, n, G, s));
                const fX = (ph, useQ) => Math.max(...P.map(p => sweepComb(p, ph, s, useQ)));   // max of s*effect
                const a = fX(pt, false);                                 // axles alone, per N of A or B
                if (!(a > 0)) { Xk[i] = Infinity; return; }
                if (T1.q === 0) { Xk[i] = eu / a; return; }              // linear in the value
                const C = sideInt(z, dL, s), Qm = T1.q * s * C[n - 1];   // upper bound of the q part
                Xk[i] = rootIllinois(Xv => fX(pt * Xv, true), eu, Math.max((eu - Qm) / a, 0), eu / a);
            });
            X[k][e] = Xk;
        });
        if (typeof opt.prog === 'function' && opt.prog((k + 1) / nV)) return null;
    }

    // the critical sections and the value each vehicle needs there
    const crit = { eff: [], x: [], Eu: [], X: [] };
    ef.forEach(([nm, , s], e) => E[e].eu.forEach((v, i) => {
        if (!cr[e][i]) return;
        crit.eff.push(nm); crit.x.push(E[e].xs[i]); crit.Eu.push(s * v);
        crit.X.push(names.map((_, k) => X[k][e][i]));
    }));
    // per vehicle: the largest over the critical sections
    const Q = { names, X: [], gov: [], x: [], crit };
    for (let k = 0; k < nV; k++) {
        let v = NaN, j = -1;
        crit.X.forEach((r, i) => { if (!isNaN(r[k]) && (isNaN(v) || r[k] > v)) { v = r[k]; j = i; } });
        Q.X.push(v); Q.gov.push(j >= 0 ? crit.eff[j] : ''); Q.x.push(j >= 0 ? crit.x[j] : NaN);
    }
    Q.B = Q.X.map((v, k) => (names[k] === 'a' ? v / ratio : v));   // in B: vehicle a through the A/B of the class
    Q.A = Q.B.map(v => v * ratio);
    Q.low = -1; let bl = Infinity;
    // the first of the lowest; values within 1e-9 tie (i and l, j and g are equal but for round-off)
    Q.B.forEach((v, k) => { if (v < bl * (1 - 1e-9)) { bl = v; Q.low = k; } });
    Object.assign(Q, { ratio, BK: Tbk.BK || '', Du, Dt, Lphi, vU: Tu.v, v: opt.v, dyn: opt.dyn, Tu, LEu });
    return Q;
};

// the fields of sweep split in the axle part (per unit phi) and the q part, so that the
// envelope can be formed for many values of phi without a new field
function sweepParts(z, dL, n, G, s) {
    const C = sideInt(z, dL, s), P = { G };
    const part = kg => {
        const a = field(z, C, G.g[kg - 1], 1, G, kg, n), q = field(z, C, G.g[kg - 1], 0, G, kg, n);
        for (let b = 0; b < a.F.length; b++) a.F[b] -= q.F[b];
        return { A: a.F, Q: q.F, i0: a.i0 };
    };
    P.p1 = part(1); if (G.g.length === 2) P.p2 = part(2);
    return P;
}
// the largest s*effect from the parts of sweepParts at phi; useQ false = axles alone
function sweepComb(P, phi, s, useQ) {
    const G = P.G, comb = p => { const F = new Float64Array(p.A.length); for (let b = 0; b < F.length; b++) F[b] = phi * p.A[b] + (useQ ? p.Q[b] : 0); return F; };
    const F1 = comb(P.p1);
    let best = -Infinity;
    if (!P.p2) { for (let b = 0; b < F1.length; b++) if (s * F1[b] > best) best = s * F1[b]; return best; }
    const S = bestAhead(comb(P.p2), s, G.step), nr = S.length, sh = G.g[0].k[G.g[0].k.length - 1] + G.gap;
    for (let b = 0; b < F1.length; b++) {
        const r = Math.min(Math.max(P.p1.i0 + b + sh - P.p2.i0, 0), nr - 1), v = s * F1[b] + S[r];
        if (v > best) best = v;
    }
    return best;
}
// smallest X in [lo, hi] with f(X) >= e, f nondecreasing and piecewise linear: false
// position with the Illinois change, bisection when it leaves the bracket
function rootIllinois(f, e, lo, hi) {
    let flo = f(lo), fhi = f(hi), side = 0;
    if (flo >= e) return lo;
    for (let it = 0; it < 100; it++) {
        const w = hi - lo;
        if (w <= 1e-7 * Math.max(hi, Number.EPSILON) || fhi - e <= 1e-10 * Math.abs(e)) break;
        const gl = e - flo, gh = fhi - e;
        let xm = lo + w * gl / (gl + gh);
        if (!(xm > lo && xm < hi)) xm = (lo + hi) / 2;
        const fm = f(xm);
        if (fm >= e) { if (side === 1) flo = e - (e - flo) / 2; hi = xm; fhi = fm; side = 1; }   // Illinois
        else { if (side === -1) fhi = e + (fhi - e) / 2; lo = xm; flo = fm; side = -1; }
    }
    return hi;
}

// cumulative integral of the part of the influence line that q loads
function sideInt(z, dL, s) {
    const n = z.length, C = new Float64Array(n);
    let a = s * z[0] > 0 ? z[0] : 0;
    for (let i = 1; i < n; i++) {
        const b = s * z[i] > 0 ? z[i] : 0;
        C[i] = C[i - 1] + 0.5 * dL * (a + b);
        a = b;
    }
    return C;
}

// effect of one axle group with its share of q, per position (node of its first axle, from
// i0 up, 0 = the first node).  Runs from clear of the bridge on one side to clear of it on the
// other; the first group goes further back by the length of the vehicle, with the second
// group still on the bridge.
function field(z, C, g, phi, G, kg, n) {
    const k = g.k, P = g.P, na = k.length, Kg = k[na - 1], mz = G.mz;
    const i0 = -Kg - mz - (kg === 1 ? G.ext : 0), nI = n + mz - i0 + 1, F = new Float64Array(nI);
    for (let a = 0; a < na; a++) {
        const ka = k[a], pa = P[a] * phi, r0 = i0 + ka;
        const b0 = Math.max(0, -r0), b1 = Math.min(nI, n - r0);
        for (let b = b0; b < b1; b++) F[b] += pa * z[r0 + b];
    }
    if (G.qAll > 0 && kg === 1) {                                // the lanes without a vehicle: whole bridge
        const v = G.qAll * C[n - 1];
        for (let b = 0; b < nI; b++) F[b] += v;
    }
    if (G.qf === 3) {
        const v = G.q * C[n - 1];
        for (let b = 0; b < nI; b++) F[b] += v;
    } else if (G.q > 0 && G.qf > 0) {
        const cl = r => (r < 0 ? 0 : r > n - 1 ? n - 1 : r), two = G.g.length === 2, q = G.q, Ce = C[n - 1];
        const left = kg === 1 || G.qf === 2, end = kg === 2 || !two, gap = !end && G.qf === 2;
        for (let b = 0; b < nI; b++) {
            const i = i0 + b;
            if (left && G.qs !== 2) F[b] += q * C[cl(i - mz)];
            if (end) { if (G.qs !== 1) F[b] += q * (Ce - C[cl(i + Kg + mz)]); }
            else if (gap) F[b] -= q * C[cl(i + Kg + mz)];
        }
    }
    return { F, i0 };
}

// the best second group (s*F) at a row or at whole steps st beyond it; st = 0: at the row
// only.  Past the last row the group is clear of the bridge, which is the last row.
function bestAhead(F, s, st) {
    const nr = F.length, S = new Float64Array(nr);
    for (let r = 0; r < nr; r++) S[r] = s * F[r];
    if (st > 0) for (let r = nr - 2; r >= 0; r--) { const t = S[Math.min(r + st, nr - 1)]; if (t > S[r]) S[r] = t; }
    return S;
}

// the envelope of one influence line, the largest (s = 1) or smallest (s = -1) effect over
// every position of the vehicle and every free distance
function sweep(z, dL, n, G, phi, s) {
    const C = sideInt(z, dL, s), f1 = field(z, C, G.g[0], phi, G, 1, n), F1 = f1.F;
    let best = -Infinity;
    if (G.g.length === 1) {
        for (let b = 0; b < F1.length; b++) { const v = s * F1[b]; if (v > best) best = v; }
        return s * best;
    }
    const f2 = field(z, C, G.g[1], phi, G, 2, n), S = bestAhead(f2.F, s, G.step), nr = S.length, sh = G.g[0].k[G.g[0].k.length - 1] + G.gap;
    for (let b = 0; b < F1.length; b++) {
        const r = Math.min(Math.max(f1.i0 + b + sh - f2.i0, 0), nr - 1), v = s * F1[b] + S[r];
        if (v > best) best = v;
    }
    return s * best;
}

// the arrangement of the sweep at one section, so that it can be drawn: the same fields on
// the one line, with the positions kept
function config(h, x, dL, n, G, phi, s) {
    const C = sideInt(h, dL, s), f1 = field(h, C, G.g[0], phi, G, 1, n), F1 = f1.F, g1 = G.g[0];
    const K1 = g1.k[g1.k.length - 1];
    let xa = [], Pa = [], z1, z2, gz = null, gp = NaN, sumv = -Infinity;
    if (G.g.length === 1) {
        let a = 0;
        for (let b = 0; b < F1.length; b++) if (s * F1[b] > sumv) { sumv = s * F1[b]; a = b; }
        const i1 = f1.i0 + a;
        xa = g1.k.map(k => (i1 + k) * dL); Pa = g1.P.slice();
        z1 = i1 * dL; z2 = (i1 + K1) * dL;
    } else {
        const g2 = G.g[1], f2 = field(h, C, g2, phi, G, 2, n), S = bestAhead(f2.F, s, G.step), nr = S.length, sh = K1 + G.gap;
        const row = b => Math.min(Math.max(f1.i0 + b + sh - f2.i0, 0), nr - 1);
        let a = 0;
        for (let b = 0; b < F1.length; b++) { const v = s * F1[b] + S[row(b)]; if (v > sumv) { sumv = v; a = b; } }
        const r0 = row(a);
        let b2 = r0;                                             // the nearest position of the best
        while (G.step > 0 && s * f2.F[b2] < S[r0] - 1e-9 * Math.abs(S[r0]) && b2 < nr - 1) b2 = Math.min(b2 + G.step, nr - 1);
        const i1 = f1.i0 + a, i2 = f2.i0 + b2;
        xa = [...g1.k.map(k => (i1 + k) * dL), ...g2.k.map(k => (i2 + k) * dL)];
        Pa = [...g1.P, ...g2.P];
        const e1 = (i1 + K1) * dL, s2 = i2 * dL;
        gp = s2 - e1; z1 = i1 * dL; z2 = (i2 + g2.k[g2.k.length - 1]) * dL; gz = [e1, s2];
    }
    const m = G.mz * dL, w = new Float64Array(n);
    if (G.q > 0 && G.qf > 0) {
        for (let i = 0; i < n; i++) {
            let on = (x[i] <= z1 - m && G.qs !== 2) || (x[i] >= z2 + m && G.qs !== 1) || G.qf === 3;
            if (G.qf === 2 && gz && x[i] >= gz[0] + m && x[i] <= gz[1] - m) on = true;
            if (on && s * h[i] > 0) w[i] = G.q;
        }
    }
    if (G.qAll > 0) for (let i = 0; i < n; i++) if (s * h[i] > 0) w[i] += G.qAll;
    const o = { sum: s * sumv, xa: [], Pa: [], gap: gp, w, wAll: G.qAll };
    xa.forEach((v, i) => { if (v > x[0] - 1e-9 && v < x[n - 1] + 1e-9) { o.xa.push(v); o.Pa.push(Pa[i]); } });
    return o;
}

// the vehicle on the element grid: axle offsets, free distance, its step and the q margin
// in nodes
function toGrid(T, dL, dx) {
    const G = { q: T.q, qf: T.qf, qAll: T.qAll, qs: T.qs || 0, step: dx > 0 ? Math.max(rnd(Math.max(dx, 0.1) / dL), 1) : 0, g: [] };
    let snap = 0;
    for (const g of T.g) {
        const k = g.off.map(v => rnd(v / dL));
        k.forEach((v, i) => { snap = Math.max(snap, Math.abs(v * dL - g.off[i])); });
        G.g.push({ k, P: g.P.slice() });
    }
    G.gap = rnd(T.dmin / dL);
    G.mz = rnd(T.qm / dL);
    if (G.qf === 2) G.mz = Math.min(G.mz, Math.floor(G.gap / 2));   // the two margins fit in the smallest gap
    snap = Math.max(snap, Math.abs(G.gap * dL - T.dmin));
    G.ext = G.g.length === 2 ? G.gap + G.g[0].k[G.g[0].k.length - 1] + G.g[1].k[G.g[1].k.length - 1] : 0;
    return { G, snap };
}

// the same vehicle running the other way
function mirror(G) {
    const g = G.g.map(a => { const K = a.k[a.k.length - 1]; return { k: a.k.map(v => K - v).reverse(), P: a.P.slice().reverse() }; }).reverse();
    return Object.assign({}, G, { g });
}

// ================================================== load models
// Type vehicles of TRVINFRA-00331 v3.0 Bilaga 1 and LM1, LM2 of EN 1991-2:2024; see the header
// of BeamStat2D.m.  A/B fitted to the limits of Lasta lagligt 2026.
const AB = { BK1: [120, 180], BK2: [100, 160], BK3: [80, 120], BK4: [120, 180] };
// the number and width (m) of the notional lanes and the width of the remaining area (m) on a
// carriageway of width w (m), EN 1991-2:2024 Table 6.1; below 3 m one lane as wide as w
BS.lanes = function (w) {
    if (w < 5.4) return [1, Math.min(w, 3), Math.max(w - 3, 0)];
    if (w < 6) return [2, w / 2, 0];
    const n1 = Math.floor(w / 3 + 1e-9);
    return [n1, 3, w - 3 * n1];
};
BS.vehicleModel = function (type, BK, gapL, w, freq, uv) {
    BK = BK === undefined || BK === null ? 'BK1' : BK;
    gapL = gapL === undefined || gapL === null ? 45 : gapL;
    w = w === undefined || w === null ? 3 : w;
    const aQ = [0.9, 0.9, 0], aq1 = 0.8, aqi = 1, aqr = 1;       // TSFS 2018:57 Table 11.1
    const ty = String(type).toUpperCase();
    if (ty === 'U') {                                            // special vehicle, a heavy transport (chapter 17)
        if (!uv || !uv.P || !uv.P.length) throw new Error('the special vehicle needs uv.P (and uv.s, uv.v)');
        const P = Array.from(uv.P), s = uv.s ? Array.from(uv.s) : [];
        if (s.length !== P.length - 1) throw new Error('uv.s must have one value less than uv.P');
        const off = [0]; s.forEach(v => off.push(off[off.length - 1] + v));
        // q in front of or behind it, K224267: 5 kN/m at least 2.5 m from the outer axles,
        // unless uv.q (N/m) and uv.a (m) give other values; q = 0: the axles alone
        const q = uv.q == null ? 5e3 : uv.q, qm = uv.a == null ? 2.5 : uv.a, Ltot = off[off.length - 1];
        return { name: 'U', A: NaN, B: NaN, BK: '', lanes: 1, fv: 1, w, v: uv.v == null ? 10 : uv.v,
                 g: [{ off, P }], dmin: 0, qf: q > 0 ? 1 : 0, qm, q, qAll: 0, qs: q > 0 ? 3 : 0,
                 x: off.slice(), P: P.slice(), grp: P.map(() => 1), Ltot, qseg: q > 0 ? [[-Infinity, -qm], [Ltot + qm, Infinity]] : [] };
    }
    if (ty === 'LM1') {                                          // Table 6.2 on the lanes of Table 6.1
        const [n1, wl, wr] = BS.lanes(w), Qi = [300, 200, 100];
        let Q = 0; for (let i = 0; i < Math.min(n1, 3); i++) Q += aQ[i] * Qi[i];
        Q *= 1e3;
        let q = (aq1 * 9 * wl + aqi * 2.5 * wl * (n1 - 1) + aqr * 2.5 * wr) * 1e3;
        if (freq) { Q *= 0.75; q *= 0.40; }                      // psi_1, EN 1990 Table A2.1, gr1a
        return { name: 'LM1', A: NaN, B: NaN, BK: '', lanes: n1, fv: 1, w, g: [{ off: [0, 1.2], P: [Q, Q] }], dmin: 0, qf: 3, qm: 0,
                 q, qAll: 0, x: [0, 1.2], P: [Q, Q], grp: [1, 1], Ltot: 1.2, qseg: [[-Infinity, Infinity]] };
    }
    if (ty === 'LM2') {                                          // one axle beta_Q*400 kN, beta_Q = alpha_Q1
        const P = aQ[0] * 400e3;
        return { name: 'LM2', A: NaN, B: NaN, BK: '', lanes: 1, fv: 1, w, g: [{ off: [0], P: [P] }], dmin: 0, qf: 0, qm: 0,
                 q: 0, qAll: 0, x: [0], P: [P], grp: [1], Ltot: 0, qseg: [] };
    }
    const ab = Array.isArray(BK) ? BK.map(v => v / 1e3) : AB[String(BK).toUpperCase()];
    if (!ab) throw new Error(`unknown bearing class '${BK}' (BK1 to BK4)`);
    const A = ab[0] * 1e3, B = ab[1] * 1e3;
    const tr = [0, 2.4, 3.7, 5.0], pg = [.44, .44, .44, .44], tr2 = [...tr, ...tr.map(v => v + 15)], pg2 = [...pg, ...pg];
    const oh = [0, 3, 4.3, 9.3, 10.6, 11.9], ph = [.55, .5, .5, .44, .44, .44];
    const ol = [0, 3.8, 5.6, 9.6, 11.4, 15, 16], pl = [.44, .55, .55, .55, .55, .33, .33];
    //        offsets 1          loads 1 (B)              dmin   offsets 2         loads 2 (B)           qf
    const Vh = {
        a: [[0],                 [NaN],                   0,     null,             null,                 0],
        b: [[0],                 [.44],                   1.0,   [0],              [.44],                0],
        c: [[0],                 [.50],                   1.3,   [0],              [.50],                0],
        d: [[0],                 [.55],                   1.8,   [0],              [.55],                0],
        e: [[0, 1.0],            [.39, .39],              1.0,   [0],              [.39],                0],
        f: [[0, 1.3],            [.44, .44],              1.3,   [0],              [.44],                0],
        g: [tr,                  pg,                      5.0,   tr,               pg,                   2],
        h: [[0, 3, 4.3],         [.55, .5, .5],           5.0,   [0, 1.3, 2.6],    [.44, .44, .44],      1],
        i: [[0, 3.8, 5.6],       [.44, .55, .55],         4.0,   [0, 1.8, 5.4, 6.4], [.55, .55, .33, .33], 1],
        j: [tr2,                 pg2,                     gapL,  tr2,              pg2,                  2],
        k: [oh,                  ph,                      gapL,  oh,               ph,                   2],
        l: [ol,                  pl,                      gapL,  ol,               pl,                   2],
        m: [[0, 1.3, 3.1, 6.5, 8.3, 9.6], [.33, .5, .5, .44, .44, .44], 0, null, null, 0],
        n: [[0, 2, 4, 5.5, 6.6], [.55, .55, .55, .33, .12], 0, null, null, 0],
        o: [[0, 3.4, 4.7, 10.4, 11.7, 13, 17.8, 19.1, 25.6, 27.4], [.33, .445, .445, .39, .39, .39, .415, .415, .445, .445], 0, null, null, 1]
    };
    const name = String(type).toLowerCase(), V = Vh[name];
    if (!V) throw new Error(`unknown type vehicle '${type}' (a to o, LM1, LM2)`);
    const T = { name, A, B, BK: Array.isArray(BK) ? '' : String(BK).toUpperCase(), lanes: 1, dmin: V[2], qf: V[5], q: V[5] > 0 ? 5e3 : 0, qm: 2.5 };
    T.g = [{ off: V[0].slice(), P: name === 'a' ? [A] : V[1].map(v => B * v) }];
    if (V[3]) T.g.push({ off: V[3].slice(), P: V[4].map(v => B * v) });
    // lanes, K264958: 3 m lanes in w, 1 to 4; vehicles in two of them (1.0 and 0.8)
    T.lanes = Math.min(Math.max(Math.floor(w / 3 + 1e-9), 1), 4);
    T.fv = T.lanes >= 2 ? 1.8 : 1;
    T.w = w;
    T.g.forEach(g => { g.P = g.P.map(v => T.fv * v); });
    T.q = T.fv * T.q;
    T.qAll = 5e3 * Math.max(T.lanes - 2, 0);
    // all the axles at the smallest free distance, for the drawings
    const x1 = T.g[0].off, e1 = x1[x1.length - 1];
    if (T.g.length === 2) {
        T.x = [...x1, ...T.g[1].off.map(v => e1 + T.dmin + v)];
        T.P = [...T.g[0].P, ...T.g[1].P];
        T.grp = [...x1.map(() => 1), ...T.g[1].off.map(() => 2)];
    } else { T.x = x1.slice(); T.P = T.g[0].P.slice(); T.grp = x1.map(() => 1); }
    T.Ltot = T.x[T.x.length - 1];
    T.qseg = [];
    if (T.qf > 0) T.qseg = [[-Infinity, -T.qm], [T.Ltot + T.qm, Infinity]];
    if (T.qf === 2 && T.dmin > 2 * T.qm) T.qseg.splice(1, 0, [e1 + T.qm, e1 + T.dmin - T.qm]);
    return T;
};

root.BS = BS;
})(typeof self !== 'undefined' ? self : this);
