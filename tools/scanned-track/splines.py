"""Smooth periodic surfaces along a closed track, shared by the scanned-track tools.

Everything along the lap is a uniform cubic B-spline with KNOTS knots, the form that
apps/sandbox/src/scanned/geometry.ts evaluates. Smoothing is a penalised least-squares fit (P-spline:
Eilers and Marx, "Flexible smoothing with B-splines and penalties", Statistical Science
11(2), 1996) with a third-difference penalty. `cutoff` is the wavelength, m, at which the
fit follows about half of a wave [DERIVED: penalty set equal to the data term there].
"""
import numpy as np
import scipy.sparse as sp
from scipy.sparse.linalg import splu


def basis(s, length, knots):
    """Knot indices and weights of the four B-splines over each s."""
    x = (np.asarray(s) / length * knots) % knots
    i = x.astype(int)
    t = x - i
    w = np.c_[(1 - t) ** 3, 3 * t**3 - 6 * t**2 + 4, -3 * t**3 + 3 * t**2 + 3 * t + 1, t**3] / 6
    return (i[:, None] + np.arange(4) - 1) % knots, w


def evaluate(c, s, length, cross=None):
    """Spline value at s; with `cross` (one row per s) sums the columns of c by it."""
    i, w = basis(s, length, len(c))
    if cross is None:
        return np.einsum("ij,ij...->i...", w, c[i])
    return np.einsum("ij,ijk,ik->i", w, c[i], cross)


def fit(s, z, length, knots, cutoff, cross=None, scale=0.03, reject=0.12, passes=6, weight=None):
    """Robust smooth fit. Returns coefficients (knots x columns), residuals and weights."""
    m = 1 if cross is None else cross.shape[1]
    cross = np.ones((len(s), 1)) if cross is None else cross
    i, w = basis(s, length, knots)
    rows = np.repeat(np.arange(len(s)), 4 * m)
    cols = (i[:, :, None] * m + np.arange(m)).reshape(-1)
    a = sp.csr_matrix(((w[:, :, None] * cross[:, None, :]).reshape(-1), (rows, cols)), (len(s), knots * m))
    shift = sp.csr_matrix((np.ones(knots), (np.arange(knots), (np.arange(knots) + 1) % knots)), (knots, knots))
    d = shift - sp.identity(knots, format="csr")
    d3 = d @ d @ d
    half = np.pi * (length / knots) / cutoff
    strength = len(s) / knots * (cross**2).mean(0) / (2 * np.sin(half)) ** 6
    penalty = sp.kron(d3.T @ d3, sp.diags(strength))
    base = np.ones(len(s)) if weight is None else weight
    wt = base.copy()
    for _ in range(passes):
        c = splu((a.T @ a.multiply(wt[:, None]) + penalty).tocsc()).solve(a.T @ (wt * z))
        r = z - a @ c
        wt = base / (1 + (r / scale) ** 2)
        wt[np.abs(r) > reject] = 0
    c = c.reshape(knots, m)
    return (c[:, 0] if m == 1 else c), r, wt


def crown(u):
    """Shape of the road across its width: Legendre polynomials 0 to 4, u from -1 (right edge) to 1."""
    return np.polynomial.legendre.legvander(np.asarray(u), 4)
