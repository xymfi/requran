# Builds the "Pelajar Lelaki" character (look from reference/character/lelaki.png).
#   blender -b --factory-startup -P tools/blender/character.py -- <out_dir>
# Every garment is a signed-distance shape, meshed with OpenVDB and decimated to
# a triangle budget. Z up, facing -Y, +X is his left, metres, A-pose.
import bpy, sys, os, math
import numpy as np
import openvdb as vdb
from mathutils import Vector, Matrix

bpy.ops.wm.read_factory_settings(use_empty=True)
OUT = sys.argv[sys.argv.index("--") + 1]
os.makedirs(OUT, exist_ok=True)

COL = dict(
    skin="#b9825f", lip="#a3685a", hair="#231a16", teal="#117c86", tealdark="#0d656e",
    white="#eef0f2", grey="#9b9ca2", greydark="#85868d", sock="#e6e7e8", shoe="#ecebe7",
    sole="#d3cec4", stripe="#c9c6bf", black="#1b1c1f", eye="#f2efea", iris="#3a2415", screen="#2e3640",
)

# ---------------------------------------------------------------- sdf helpers
class P:  # sample positions
    def __init__(s, x, y, z): s.x, s.y, s.z = x, y, z

def grid(lo, hi, h):
    ax = [np.arange(l, u + h, h, dtype=np.float32) for l, u in zip(lo, hi)]
    return P(*np.meshgrid(*ax, indexing="ij"))

def ell(p, c, r):
    k = np.sqrt(((p.x-c[0])/r[0])**2 + ((p.y-c[1])/r[1])**2 + ((p.z-c[2])/r[2])**2)
    g = np.sqrt(((p.x-c[0])/r[0]**2)**2 + ((p.y-c[1])/r[1]**2)**2 + ((p.z-c[2])/r[2]**2)**2)
    return k * (k - 1) / np.maximum(g, 1e-5)

def along(p, a, b):
    a, b = np.array(a), np.array(b)
    d = b - a
    return ((p.x-a[0])*d[0] + (p.y-a[1])*d[1] + (p.z-a[2])*d[2]) / np.dot(d, d)

def cap(p, a, b, ra, rb=None):  # capsule with two radii
    rb = ra if rb is None else rb
    t = np.clip(along(p, a, b), 0, 1)
    q = [p.x-(a[0]+t*(b[0]-a[0])), p.y-(a[1]+t*(b[1]-a[1])), p.z-(a[2]+t*(b[2]-a[2]))]
    return np.sqrt(q[0]**2+q[1]**2+q[2]**2) - (ra + (rb-ra)*t)

def smin(a, b, k):
    h = np.clip(0.5 + 0.5*(b-a)/k, 0, 1)
    return b + (a-b)*h - k*h*(1-h)

def smax(a, b, k): return -smin(-a, -b, k)

def loft(p, rows, n=2.4):  # rows: z, half width, half depth, centre x, centre y
    r = np.array(sorted(rows))
    z = r[:, 0]
    zz = np.linspace(z[0], z[-1], 300)
    f = [np.interp(zz, z, r[:, i]) for i in range(1, 5)]
    ker = np.hanning(25)
    ker /= ker.sum()
    f = [np.convolve(np.pad(v, 12, mode="edge"), ker, "valid") for v in f]
    w, d, cx, cy = [np.interp(p.z, zz, v) for v in f]
    k = (np.abs((p.x-cx)/w)**n + np.abs((p.y-cy)/d)**n)**(1/n)
    return (k - 1) * np.minimum(w, d)

def noise(p, s, seed):  # cheap smooth warp
    rng = np.random.default_rng(seed)
    out = 0
    for _ in range(4):
        k = rng.normal(size=3) * s
        out = out + np.sin(p.x*k[0]+p.y*k[1]+p.z*k[2]+rng.uniform(0, 6.28))
    return out / 4

def crease(v): return 1 - 1.6*np.abs(np.sin(v*.5))   # sharp ridge, soft valley

def bump(v, c, w): return np.exp(-((v-c)/w)**2)

# ---------------------------------------------------------------- meshing
MATS = {}
def material(name):
    if name not in MATS:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        c = [int(COL[name][i:i+2], 16)/255 for i in (1, 3, 5)]
        lin = [v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in c]
        b.inputs["Base Color"].default_value = (*lin, 1)
        b.inputs["Roughness"].default_value = .55 if name in ("skin", "lip") else .3 if name in ("iris", "eye", "screen") else .85
        MATS[name] = m
    return MATS[name]

def new_obj(name, verts, faces, mats):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for m in mats: me.materials.append(material(m))
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.shade_smooth()
    return ob

def apply(ob, kind, **kw):
    m = ob.modifiers.new("m", kind)
    for k, v in kw.items(): setattr(m, k, v)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier="m")

def ntris(ob): return sum(len(f.vertices)-2 for f in ob.data.polygons)

def piece(name, fn, lo, hi, h, tris, mats, paint=None, mirror=False, sym=False, smooth=2):
    p = grid(lo, hi, h)
    g = vdb.FloatGrid(1.0)
    g.copyFromArray(fn(p).astype(np.float32))
    pts, quads = g.convertToQuads(isovalue=0.0)
    ob = new_obj(name, pts*h + np.array(lo), quads, mats)
    if smooth: apply(ob, "SMOOTH", factor=.5, iterations=smooth)
    apply(ob, "DECIMATE", ratio=min(1, tris/ntris(ob)))
    if sym: apply(ob, "MIRROR", use_axis=(True, False, False), use_bisect_axis=(True, False, False), merge_threshold=.0005)
    if paint:
        for f in ob.data.polygons: f.material_index = paint(f.center)
    if mirror: mirrored(ob)
    return ob

def mirrored(ob):
    c = ob.copy()
    c.data = ob.data.copy()
    c.name = ob.name + "_R"
    bpy.context.collection.objects.link(c)
    c.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    c.data.flip_normals()
    return c

# ---------------------------------------------------------------- landmarks
SH = np.array([.180, .014, 1.392])
A = math.radians(38)
U = np.array([math.sin(A), 0, -math.cos(A)])          # down the arm
W = np.array([-math.cos(A), 0, -math.sin(A)])         # palm side
V = np.array([0, -1., 0])                             # thumb side
EL = SH + U*.275
WR = EL + U*.25 + np.array([0, -.018, 0])
F = (WR-EL)/np.linalg.norm(WR-EL)
HIP = np.array([.092, .005, .92])
KN = np.array([.108, -.012, .50])
AN = np.array([.118, .022, .10])

# ---------------------------------------------------------------- shirt
def shirt(p):
    t = loft(p, [(.84, .194, .144, 0, .012), (.92, .188, .138, 0, .012), (1.02, .166, .114, 0, .006),
                 (1.10, .165, .112, 0, .002), (1.20, .180, .120, 0, 0), (1.30, .192, .126, 0, .002),
                 (1.36, .190, .120, 0, .008), (1.405, .172, .104, 0, .014), (1.44, .138, .088, 0, .018),
                 (1.47, .100, .078, 0, .018), (1.50, .072, .070, 0, .018), (1.53, .066, .066, 0, .018)], 2.3)
    q = P(np.abs(p.x), p.y, p.z)
    t = smin(t, ell(q, (.082, -.082, 1.305), (.080, .040, .060)), .05)        # pecs
    t = smin(t, ell(q, (.085, .10, 1.32), (.085, .036, .10)), .05)            # shoulder blades
    u = (q.x-SH[0])*U[0] + (q.y-SH[1])*U[1] + (q.z-SH[2])*U[2]
    sl = cap(q, SH, SH + U*.20, .060, .073)
    sl = smin(sl, cap(q, (.06, .018, 1.422), SH + U*.02, .054, .060), .015)     # trapezius slope
    sl = smax(sl, u-.190, .006)
    t = smin(t, sl, .014)
    t = smax(t, p.z - 1.477 - .28*(p.y-.018), .006)
    t = smax(t, -np.maximum(cap(q, SH+U*.1, SH+U*.3, .062), .176-u), .004)    # sleeve opening
    t = smax(t, .868 + .012*np.abs(p.x)/.18 - p.z, .006)                      # hem
    t = smax(t, -np.maximum(np.sqrt(p.x**2 + (p.y-.016)**2) - .064, 1.445-p.z), .004)  # neck hole
    # folds: drag lines across the belly, diagonals from the armpit, sleeve creases
    n = noise(p, 9, 3)
    belly = crease((p.z + .35*p.x + .030*n)*88) * bump(p.z, .99, .075)
    diag = crease((p.z*.8 - .62*q.x + .03*n)*66) * bump(p.z, 1.19, .09) * np.clip(q.x/.12, 0, 1)
    slv = crease((u + .25*q.y + .02*n)*95) * bump(u, .10, .05)
    return t - .0056*belly - .0036*diag - .0022*slv
piece("shirt", shirt, (-.42, -.2, .82), (.42, .2, 1.56), .004, 1600, ["teal"], smooth=1)

def collar(p):  # ribbed neckband
    z0 = 1.474 + .28*(p.y-.018)
    rad = np.sqrt(p.x**2 + (p.y-.016)**2) - .069
    return np.sqrt(rad**2 + ((p.z-z0)/1.35)**2) - .0085
piece("collar", collar, (-.12, -.12, 1.43), (.12, .12, 1.54), .003, 180, ["tealdark"])

# ---------------------------------------------------------------- trousers
def trousers(p):
    q = P(np.abs(p.x), p.y, p.z)
    hips = loft(p, [(.80, .150, .108, 0, .010), (.86, .156, .114, 0, .010), (.93, .148, .104, 0, .008), (1.0, .135, .092, 0, .004)], 2.3)
    hips = smax(smax(hips, p.z-.935, .01), .80-p.z, .05)
    glute = ell(q, (.072, .062, .835), (.078, .070, .085))
    leg = cap(q, HIP + np.array([0, 0, -.03]), KN, .090, .064)
    leg = smin(leg, cap(q, KN, (.116, .026, .20), .063, .052), .03)
    leg = smin(leg, ell(q, (.113, .042, .36), (.058, .054, .11)), .03)
    leg = smin(leg, ell(q, (.117, .020, .188), (.060, .065, .040)), .02)      # blouse over the cuff
    t = smin(smin(hips, glute, .04), leg, .03)
    t = smax(t, .150-p.z, .006)
    gap = smin(cap(q, (0, -.2, .60), (0, .2, .60), .016), cap(q, (0, 0, .1), (0, 0, .70), .012), .01)
    t = smax(t, -gap, .02)
    n = noise(p, 8, 11)
    knee = crease((p.z + .35*p.x + .22*p.y + .03*n)*78) * bump(p.z, .53, .07)
    ank = crease((p.z + .35*p.y + .03*n)*105) * bump(p.z, .25, .075)
    crotch = crease((p.z*.85 + .75*q.x + .02*n)*70) * bump(p.z, .79, .06) * np.clip((-p.y+.03)/.08, 0, 1)
    return t - .0026*knee - .0046*ank - .0034*crotch
piece("trousers", trousers, (-.24, -.2, .12), (.24, .22, 1.02), .004, 1350, ["grey"], smooth=1)

def cuff(p):
    r = np.sqrt((p.x-.118)**2 + ((p.y-.021)/1.1)**2)
    return smax(r-.053-.004*bump(p.z, .15, .03), np.abs(p.z-.148)-.026, .012)
piece("cuff", cuff, (.04, -.07, .10), (.2, .11, .2), .003, 120, ["greydark"], mirror=True)

def sock(p):
    r = np.sqrt((p.x-.118)**2 + ((p.y-.021)/1.15)**2)
    return smax(r-.043-.012*np.clip((.10-p.z)/.06, 0, 1), np.abs(p.z-.095)-.05, .006)
piece("sock", sock, (.04, -.07, .03), (.2, .11, .16), .003, 80, ["sock"], mirror=True)

# ---------------------------------------------------------------- shoes
def toeout(p):
    a = math.radians(8)
    c, s = math.cos(a), math.sin(a)
    x, y = p.x-.124, p.y-.03
    return P(c*x + s*y, -s*x + c*y, p.z)

def foot2d(q, grow=0.):
    y = np.clip(q.y, -.185, .075)
    w = np.interp(y, [-.20, -.17, -.12, -.03, .03, .075], [.037, .045, .049, .043, .040, .036]) + grow
    off = np.interp(y, [-.20, -.1, 0, .075], [-.010, .002, .002, 0])
    return np.sqrt((q.x-off)**2 + (q.y-y)**2*1.1) - w

def upper(p):
    q = toeout(p)
    top = np.interp(q.y, [-.23, -.19, -.13, -.07, -.03, .02, .07, .11], [.046, .058, .070, .096, .116, .110, .112, .118])
    side = foot2d(q) + .20*np.clip(q.z-.03, 0, .1)
    d = smax(smax(side, (q.z-top)*.75, .035), .02-q.z, .005)
    d = smax(d, -ell(q, (0, .022, .135), (.034, .052, .05)), .010)            # ankle opening
    d = smin(d, ell(q, (0, -.045, .108), (.024, .030, .022)), .010)           # tongue
    return d + .0025*bump(q.y, -.150, .004)*(q.z > .03)                       # toe cap seam

piece("shoe", upper, (.04, -.26, .0), (.22, .17, .16), .003, 480, ["shoe"], mirror=True)

def stripes(p):  # two raised side panels
    q = toeout(p)
    k = q.y + .45*(q.z-.03)
    st = np.minimum(np.abs(k+.052), np.abs(k+.024)) - .0075
    return smax(smax(upper(p)-.0022, st, .002), np.maximum(np.abs(q.z-.066)-.026, .026-np.abs(q.x)), .002)
piece("stripes", stripes, (.04, -.2, .02), (.22, .1, .12), .002, 90, ["stripe"], mirror=True, smooth=1)

def sole(p):
    q = toeout(p)
    lift = .016*np.clip((-q.y-.15)/.07, 0, 1.2)**2 + .006*np.clip((q.y-.06)/.05, 0, 1)
    th = .036 + .008*np.clip((q.y+.02)/.1, 0, 1)
    d = smax(foot2d(q, .003), smax(q.z-th, lift+.002-q.z, .004), .008)
    return d + .002*bump(q.z, .026, .003)
piece("sole", sole, (.04, -.26, -.01), (.22, .17, .06), .003, 200, ["sole"], mirror=True)

def laces(p):
    q = toeout(p)
    d = np.full(q.x.shape, 1.)
    for y, z in ((-.125, .0775), (-.103, .0875), (-.081, .0975), (-.060, .109)):
        d = np.minimum(d, cap(q, (-.024, y, z-.007), (.024, y-.008, z-.007), .0052))
        d = np.minimum(d, cap(q, (-.024, y, z-.007), (0, y, z), .0052))
        d = np.minimum(d, cap(q, (0, y, z), (.024, y-.008, z-.007), .0052))
    return d
piece("laces", laces, (.07, -.19, .05), (.2, .01, .13), .002, 120, ["white"], mirror=True)

# ---------------------------------------------------------------- arms + hands
def hp(a, v, w): return WR + F*a + V*v + W*w

def arm(p):
    d = cap(p, SH, EL, .052, .043)
    d = smin(d, ell(p, SH+U*.15+W*-.004+V*.014, (.045, .049, .080)), .02)
    d = smin(d, cap(p, EL, WR, .043, .027), .02)
    d = smin(d, cap(p, EL+F*.03+V*.008, EL+F*.10+V*.004, .048, .041), .02)
    for v in (-.024, -.008, .008, .024): d = smin(d, cap(p, hp(.012, v*.75, 0), hp(.085, v, .004), .015, .0125), .012)  # palm
    d = smin(d, ell(p, hp(.04, .024, .012), (.022, .02, .026)), .012)
    # fingers, relaxed curl towards the palm
    for v, L, spread in ((.029, .070, .006), (.0095, .079, .002), (-.010, .073, -.002), (-.029, .057, -.007)):
        a, b = hp(.086, v, .004), hp(.086+L*.45, v+spread*.6, .012)
        c, e = hp(.086+L*.74, v+spread*.9, .026), hp(.086+L*.88, v+spread, .042)
        f = np.minimum(np.minimum(cap(p, a, b, .0112, .0102), cap(p, b, c, .0102, .0094)), cap(p, c, e, .0094, .0082))
        d = smin(d, f, .0035)
    th = smin(cap(p, hp(.025, .026, .012), hp(.062, .050, .022), .0165, .0125), cap(p, hp(.062, .050, .022), hp(.096, .056, .030), .0122, .0092), .006)
    d = smin(d, th, .010)
    return np.maximum(d, .165 - ((p.x-SH[0])*U[0] + (p.y-SH[1])*U[1] + (p.z-SH[2])*U[2]))
piece("arm", arm, tuple(np.minimum(SH, hp(.2, 0, 0)) - .09), tuple(np.maximum(SH, hp(.2, 0, 0)) + .09), .0028, 640, ["skin"], mirror=True, smooth=1)

def wrist(p):
    r = (p.x-WR[0], p.y-WR[1], p.z-WR[2])
    return [r[0]*a[0] + r[1]*a[1] + r[2]*a[2] for a in (F, V, W)]

def band(p, a0, a1, r, groove=0):  # ring around the wrist
    u, v, w = wrist(p)
    mid = (a0+a1)/2
    return smax(np.sqrt(v**2+(w*1.05)**2)-r+.0018*groove*bump(u, mid, .004), np.abs(u-mid)-(a1-a0)/2, .007)

bl, bh = tuple(WR-.12), tuple(WR+.12)
wb = piece("wristband", lambda p: band(p, -.078, -.018, .0385, 1), bl, bh, .003, 140, ["white"])
mirrored(wb)
bpy.data.objects.remove(wb)      # right wrist only
piece("watchstrap", lambda p: band(p, -.032, -.012, .0335), bl, bh, .0025, 110, ["black"])

def watch(p):
    u, v, w = wrist(p)
    return smax(smax(np.abs(u+.022)-.019, np.abs(v)-.017, .008), np.abs(w+.0335)-.006, .004)

def wpaint(c):
    r = np.array(c)-WR
    return int(np.dot(r, W) < -.0385 and abs(np.dot(r, F)+.022) < .0145 and abs(np.dot(r, V)) < .0125)
piece("watch", watch, bl, bh, .002, 110, ["black", "screen"], wpaint)

# ---------------------------------------------------------------- head
HZ = 1.517   # chin height
HS = 1.13    # slightly large, stylised; scaled about z = 1.545
def hd(p): return P(p.x/HS, p.y/HS, (p.z-HZ)/HS + 1.545)
def hw(x, y, z): return (x*HS, y*HS, (z-1.545)*HS+HZ)

EYE = (.0305, -.0760, 1.6560)
def core(p, q):  # head without ears, neck or lips
    d = ell(p, (0, .016, 1.690), (.074, .098, .094))
    face = loft(p, [(1.535, .022, .026, 0, -.056), (1.552, .034, .038, 0, -.048), (1.58, .046, .056, 0, -.032),
                    (1.61, .0585, .070, 0, -.019), (1.65, .064, .079, 0, -.009), (1.70, .069, .084, 0, -.002), (1.74, .06, .07, 0, .0)], 2.2)
    face = smax(smax(face, p.z-1.73, .03), 1.54-p.z, .016)
    d = smin(d, face, .03)
    d = smin(d, ell(q, (.045, -.056, 1.634), (.021, .022, .014)), .02)          # cheekbone
    d = smin(d, ell(q, (.0425, -.008, 1.588), (.012, .026, .018)), .025)          # jaw corner
    d = smin(d, ell(p, (0, -.079, 1.556), (.019, .014, .014)), .014)            # chin
    d = smin(d, cap(q, (.012, -.087, 1.676), (.046, -.073, 1.678), .010), .014) # brow ridge
    d = smax(d, -ell(q, (.030, -.100, 1.656), (.021, .016, .012)), .014)        # socket
    d = smin(d, cap(p, (0, -.083, 1.672), (0, -.104, 1.632), .0065, .0090), .012)
    d = smin(d, ell(p, (0, -.1065, 1.6285), (.0100, .0105, .0088)), .008)       # nose tip
    d = smin(d, ell(q, (.0115, -.096, 1.625), (.0072, .0095, .0068)), .006)
    d = smin(d, ell(p, (0, -.081, 1.592), (.023, .013, .017)), .014)            # mouth mound
    eye = np.sqrt((q.x-EYE[0])**2+(p.y-EYE[1])**2+(p.z-EYE[2])**2)              # eyelids
    open_ = np.abs(p.z-EYE[2]+.0020-.06*(q.x-EYE[0])) - .0043 + 14*(q.x-EYE[0])**2
    return smin(d, smax(eye-.0162, -open_, .0015), .004)

def head(p0):
    p = hd(p0)
    q = P(np.abs(p.x), p.y, p.z)
    d = core(p, q)
    ear = ell(q, (.0765, .016, 1.645), (.0085, .019, .030))
    ear = smax(ear, -ell(q, (.0860, .012, 1.649), (.008, .0110, .018)), .004)
    d = smin(d, ear, .008)
    nk = cap(p, (0, .024, 1.45), (0, .020, 1.60), .054, .048)
    nk = smin(nk, cap(q, (.045, .0, 1.585), (.012, -.036, 1.465), .009), .02)   # neck muscle
    nk = smin(nk, ell(p, (0, -.030, 1.520), (.009, .011, .013)), .012)
    d = smin(d, nk, .016)
    return np.maximum(d, 1.43-p0.z)
piece("head", head, (-.115, -.15, 1.40), (.115, .15, 1.85), .0022, 1500, ["skin"], sym=True, smooth=1)

def lips(p0):
    p = hd(p0)
    p = P(p.x, p.y, p.z - 7*p.x**2)     # corners turned up
    q = P(np.abs(p.x), p.y, p.z)
    up = smin(ell(q, (.0055, -.0915, 1.5975), (.0125, .0058, .0034)), ell(p, (0, -.0895, 1.5965), (.0205, .0058, .0024)), .003)
    lo = ell(p, (0, -.0910, 1.5895), (.0165, .0064, .0046))
    return smin(up, lo, .0015)
piece("lips", lips, (-.04, -.13, 1.53), (.04, -.06, 1.62), .0012, 120, ["lip"], smooth=1)

def ball(name, c, r, mat, seg=12, rings=8):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings)
    ob = bpy.context.object
    ob.name = name
    ob.data.transform(Matrix.LocRotScale(Vector(c), None, Vector(r)))
    ob.data.materials.append(material(mat))
    bpy.ops.object.shade_smooth()
    return ob

for s in (1, -1):
    ball("eye", hw(s*EYE[0], EYE[1], EYE[2]), [.0145*HS]*3, "eye", 10, 6)
    ball("iris", hw(s*EYE[0], EYE[1]-.0125, EYE[2]-.0008), (.0062*HS, .0026*HS, .0062*HS), "iris", 8, 5)

def brow(p0):
    p = hd(p0)
    q = P(np.abs(p.x), p.y, p.z)
    return smin(cap(q, (.013, -.0960, 1.6730), (.032, -.0925, 1.6775), .0038, .0038), cap(q, (.032, -.0925, 1.6775), (.050, -.0775, 1.6725), .0038, .0020), .002)
piece("brow", brow, (-.08, -.13, 1.61), (.08, -.05, 1.72), .0018, 110, ["hair"])

def hair(p0):  # what shows under the cap: sides, sideburns and nape
    p = hd(p0)
    q = P(np.abs(p.x), p.y, p.z)
    edge = np.interp(p.y, [-.06, -.044, -.030, -.012, .000, .034, .06, .12], [1.69, 1.668, 1.634, 1.634, 1.664, 1.660, 1.624, 1.612])
    d = smax(core(p, q) - .0042, (edge-p.z)*.7, .005)
    return smax(smax(d, p.z-1.688, .004), (-.042-p.y)*.8, .006) + .0010*np.sin(p.y*300+p.z*80)
piece("hair", hair, (-.11, -.09, 1.54), (.11, .14, 1.77), .0025, 380, ["hair"])

# ---------------------------------------------------------------- cap (hand-built so panel edges are crisp)
def build_cap():
    C = np.array(hw(0, .014, 1.694))
    R = np.array([.0905, .1135, .095])*HS
    N, M = 30, 7
    white = lambda i: abs(((i+.5+N/2) % N)-N/2) < N*60/360
    vs, fs, mi = [], [], []
    for j in range(M):
        ph = (j/M)*math.pi/2
        for i in range(N):
            th = 2*math.pi*i/N        # 0 is the front
            rad = math.cos(ph)**.86 * (1 - .010*(1-abs(math.sin(3*th)))**3*(j > 0))
            z = math.sin(ph)*(1+.05*max(0, math.cos(th)))*R[2] - .004*(j == 0)
            vs.append(C + np.array([math.sin(th)*R[0]*rad, -math.cos(th)*R[1]*rad, z]))
    vs.append(C + np.array([0, 0, R[2]*1.01]))
    top = len(vs)-1
    for j in range(M):
        for i in range(N):
            a, b = j*N+i, j*N+(i+1) % N
            fs.append((a, b, b+N, a+N) if j < M-1 else (a, b, top))
            mi.append(int(white(i)))
    ob = new_obj("cap", vs, fs, ["teal", "white"])
    for f, m in zip(ob.data.polygons, mi): f.material_index = m
    ball("button", C + np.array([0, 0, R[2]*1.02]), (.010, .010, .006), "teal", 6, 4)
    # brim: curved bill, sides drooping
    v, f = [], []
    S, T = 14, 3
    G = (T+1)*(S+1)
    for side in (0, 1):
        for t in range(T+1):
            for i in range(S+1):
                th, k = math.radians(-66 + 132*i/S), t/T
                base = np.array([math.sin(th)*R[0]*.985, -math.cos(th)*R[1]*.985, 0])
                reach = .082*HS*max(0, math.cos(th*1.32))**.55
                o = base + np.array([math.sin(th)*.14*reach*k, -reach*k, 0])
                o[2] = .003 - .30*(reach*k) - 5.2*(o[0]**2)*(.25+.75*k) - .004*side
                v.append(C + o)
    for t in range(T):
        for i in range(S):
            a = t*(S+1)+i
            q = (a, a+1, a+S+2, a+S+1)
            f.append(q)
            f.append(tuple(G+x for x in reversed(q)))
    for i in range(S):
        a = T*(S+1)+i
        f.append((a, a+1, G+a+1, G+a))
    new_obj("brim", v, f, ["teal"])
    # bottom band
    v, f = [], []
    for dz, k in ((-.016, .97), (-.016, 1.002), (.004, 1.006)):
        for i in range(N):
            th = 2*math.pi*i/N
            v.append(C + np.array([math.sin(th)*R[0]*k, -math.cos(th)*R[1]*k, dz]))
    for j in range(2):
        for i in range(N): f.append((j*N+i, j*N+(i+1) % N, (j+1)*N+(i+1) % N, (j+1)*N+i))
    ob = new_obj("capedge", v, f, ["teal", "white"])
    for k, fa in enumerate(ob.data.polygons): fa.material_index = int(white(k % N))
build_cap()

objs = [o for o in bpy.data.objects if o.type == "MESH"]
for o in bpy.data.objects:
    if o.type != "MESH": bpy.data.objects.remove(o)
for o in objs: print("TRI %-14s %d" % (o.name, ntris(o)))
print("TRI total", sum(map(ntris, objs)))
zs = [v.co.z for o in objs for v in o.data.vertices]
print("HEIGHT", min(zs), max(zs))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "lelaki.blend"))

# ---------------------------------------------------------------- previews
sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.samples = 48
sc.cycles.use_denoising = True
try:
    pr = bpy.context.preferences.addons["cycles"].preferences
    pr.compute_device_type = "OPTIX"
    pr.get_devices()
    for d in pr.devices: d.use = d.type == "OPTIX"
    sc.cycles.device = "GPU"
except Exception as e: print("cpu", e)
sc.view_settings.view_transform = "Standard"
w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (.80, .86, .95, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = .6

def sun(rot, e):
    l = bpy.data.lights.new("s", "SUN")
    l.energy, l.angle = e, .15
    o = bpy.data.objects.new("s", l)
    o.rotation_euler = [math.radians(a) for a in rot]
    bpy.context.collection.objects.link(o)
sun((48, 0, -35), 2.3)
sun((60, 0, 140), .8)
bpy.ops.mesh.primitive_plane_add(size=40)
bpy.context.object.data.materials.append(material("stripe"))
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
tgt = bpy.data.objects.new("t", None)
for o in (cam, tgt): bpy.context.collection.objects.link(o)
sc.camera = cam
c = cam.constraints.new("TRACK_TO")
c.target, c.track_axis, c.up_axis = tgt, "TRACK_NEGATIVE_Z", "UP_Y"

def shot(name, az, z, tz, dist, lens, res, tx=0):
    a = math.radians(az)
    cam.location = (math.sin(a)*dist+tx, -math.cos(a)*dist, z)
    tgt.location = (tx, 0, tz)
    cam.data.lens = lens
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.filepath = os.path.join(OUT, name+".png")
    bpy.ops.render.render(write_still=True)
for n, az in (("front", 0), ("q", 35), ("side", 90), ("back", 180)): shot(n, az, 1.15, .92, 6.0, 100, (720, 1000))
shot("face", 28, 1.66, 1.63, 1.5, 95, (900, 900))
shot("face0", 0, 1.59, 1.63, 1.5, 95, (900, 900))
shot("hand", 60, 1.1, .92, 1.5, 120, (900, 900), .46)
shot("shoes", 40, .5, .12, 1.5, 95, (900, 900))
