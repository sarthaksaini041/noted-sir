"""Sculpts the Noted, Sir mascot and exports it for the web.

    blender -b --factory-startup --python mascot/build.py -- [--preview out.png] [--glb out.glb] [--cpu]
    gltf-transform meshopt out.glb public/mascot.glb

Shapes are distance fields melted together and turned into meshes, so everything looks grown, not assembled.
Coordinates are y up and z towards the viewer, as on the web. `mesh` turns them into Blender's.
"""
import math, sys, time
import bpy, bmesh
import numpy as np
import openvdb
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opt = lambda name: ARGS[ARGS.index(name) + 1] if name in ARGS else None
START = time.time()
rng = np.random.default_rng(11)
V = lambda *a: np.array(a, dtype=np.float32)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)

# ---------------------------------------------------------------- distance fields
L = lambda p: np.sqrt((p * p).sum(-1))
def smin(a, b, k): h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * .25
def smax(a, b, k): return -smin(-a, -b, k)
def step(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def egg(p, c, r): r = V(*r); return (L((p - V(*c)) / r) - 1) * r.min()
def taper(p, a, b, ra, rb):
    a, b = V(*a), V(*b); ba = b - a; h = np.clip(((p - a) @ ba) / (ba @ ba), 0, 1)
    return L(p - a - h[..., None] * ba) - (ra + (rb - ra) * h)
def chain(p, pts, rs, k=.05):
    d = taper(p, pts[0], pts[1], rs[0], rs[1])
    for i in range(1, len(pts) - 1): d = smin(d, taper(p, pts[i], pts[i + 1], rs[i], rs[i + 1]), k)
    return d
def curve(pts, n):  # Catmull-Rom
    P = [np.array(q, float) for q in pts]; P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]; out = []
    for t in np.linspace(0, len(P) - 3 - 1e-6, n):
        i = int(t); u = t - i; a, b, c, d = P[i:i + 4]
        out.append(.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3))
    return out
mirror = lambda p: np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
def lumps(p, f): return np.sin(p[..., 0] * f + 1.3 * np.sin(p[..., 1] * f * .7)) * np.sin(p[..., 1] * f * 1.1 + p[..., 2] * f * .6) * np.sin(p[..., 2] * f * .9 + 2)

# ---------------------------------------------------------------- meshes
def material(name, color, rough, metal=0., coat=0., emit=0.):
    m = bpy.data.materials.new(name); m.use_nodes = True; m.use_backface_culling = True
    t = m.node_tree; b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    c = t.nodes.new("ShaderNodeVertexColor"); c.layer_name = "Color"; t.links.new(c.outputs[0], b.inputs["Base Color"])
    m["tint"] = color; b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal; b.inputs["Coat Weight"].default_value = coat; b.inputs["Coat Roughness"].default_value = .06
    return m
MAT = dict(
    hide=material("hide", (.014, .009, .018), .34, .12, .66), latex=material("latex", (.90, .91, .96), .34, 0, .52),
    tooth=material("tooth", (.98, .88, .72), .26, 0, .42), white=material("white", (.97, .97, .95), .12, 0, 1.),
    eye=material("eye", (1, 1, 1), .06, 0, 1.), wet=material("wet", (.88, .028, .09), .27, 0, .60),
    cloth=material("cloth", (.82, .03, .03), .55), tape=material("tape", (.80, .76, .66), .62), ink=material("ink", (.02, .015, .02), .3, 0, .6),
    water=material("water", (.10, .40, 1.), .05, 0, 1.))
to_blender = lambda v: np.stack([v[:, 0], -v[:, 2], v[:, 1]], -1)
def mesh(name, verts, faces, mat, color=None, parent=None, at=(0, 0, 0), smooth=True):
    """`color` is a function of the points. It returns linear RGB, or a multiplier for the material's own colour."""
    if any(at): parent, name, at = node(name, at, parent), name + "_m", (0, 0, 0)  # compression rewrites mesh transforms, so moving parts turn on empties
    v = np.asarray(verts, dtype=np.float32); me = bpy.data.meshes.new(name); me.from_pydata(to_blender(v).tolist(), [], [tuple(int(i) for i in f) for f in faces]); me.validate(); me.update()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); me.materials.append(MAT[mat])
    c = np.ones((len(me.vertices), 4), np.float32); c[:, :3] = MAT[mat]["tint"]
    if color is not None: c[:, :3] = color(v, c[:, :3].copy())
    me.color_attributes.new("Color", "FLOAT_COLOR", "POINT").data.foreach_set("color", c.ravel())
    if smooth: me.shade_smooth()
    if parent: o.parent = parent
    o.location = (at[0], -at[2], at[1]); return o
def node(name, at=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None); bpy.context.collection.objects.link(o); o.location = (at[0], -at[2], at[1]); o.parent = parent; o.empty_display_size = .1; return o
def solid(name, f, lo, hi, vox, mat, keep=1., color=None, parent=None):
    lo, hi = np.array(lo, np.float32), np.array(hi, np.float32); n = np.ceil((hi - lo) / vox).astype(int)
    # Measure every fourth cell first, then fill in only the blocks the surface passes through
    q = 4; m = n // q + 1; n = m * q; at = lambda i, k: lo + (i * k).astype(np.float32) * vox
    rough = f(at(np.stack(np.meshgrid(*[np.arange(k) for k in m], indexing="ij"), -1) + .375, q)); field = np.repeat(np.repeat(np.repeat(np.sign(rough), q, 0), q, 1), q, 2) * vox * 4
    near = np.abs(rough) < vox * q * 2.4; near = np.repeat(np.repeat(np.repeat(near, q, 0), q, 1), q, 2); cells = np.argwhere(near)
    field = field.astype(np.float32); field[near] = np.concatenate([f(at(c, 1)) for c in np.array_split(cells, max(1, len(cells) // 200000))])
    grid = openvdb.FloatGrid(background=float(vox * 4)); grid.copyFromArray(np.clip(field, -vox * 4, vox * 4)); pts, quads = grid.convertToQuads(isovalue=0.)
    # The field is negative inside. Keep OpenVDB's outward winding for both AO and face culling.
    pts = pts * vox + lo
    # Two steps of Newton put every point exactly on the surface
    for _ in range(2):
        e = vox * .5; g = np.stack([f(pts + d) - f(pts - d) for d in np.eye(3, dtype=np.float32) * e], -1) / (2 * e); pts = pts - (f(pts) / np.maximum((g * g).sum(-1), .25))[:, None] * g
    o = mesh(name, pts, quads, mat, None, parent)
    if keep < 1:
        d = o.modifiers.new("d", "DECIMATE"); d.ratio = keep; bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.modifier_apply(modifier="d"); o.select_set(False)
    if name.startswith("body_"):
        smooth = o.modifiers.new("polish", "SMOOTH"); smooth.factor = .48; smooth.iterations = 2
        bpy.ops.object.modifier_apply(modifier=smooth.name)
    me = o.data; v = points(o); c = np.ones((len(v), 4), np.float32); c[:, :3] = MAT[mat]["tint"]
    if color is not None: c[:, :3] = color(v, c[:, :3].copy())
    a = me.color_attributes.get("Color") or me.color_attributes.new("Color", "FLOAT_COLOR", "POINT"); a.data.foreach_set("color", c.ravel()); me.shade_smooth()
    print(f"{time.time() - START:5.1f}s {name}: {len(me.vertices)} points", flush=True); return o
def points(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get("co", a); a = a.reshape(-1, 3); return np.stack([a[:, 0], a[:, 2], -a[:, 1]], -1)
def shape(o, name, move):
    if not o.data.shape_keys: o.shape_key_add(name="Basis")
    k = o.shape_key_add(name=name); k.data.foreach_set("co", to_blender(move(points(o))).ravel().astype(np.float32)); k.value = 0
def join(name, parts, parent=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]; bpy.ops.object.join(); o = parts[0]; o.name = o.data.name = name; o.parent = parent; o.select_set(False); return o
def sweep(path, radii, sides=8, flat=1., up=(0, 0, 1), bump=None):
    """A tube along points. Returns vertices and faces, closed at both ends."""
    P = np.array(path, float); T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1)[:, None]; v, f = [], []
    side = np.cross(up, T[0]); side = np.cross((1, .2, 0), T[0]) if np.linalg.norm(side) < 1e-3 else side; side /= np.linalg.norm(side)
    for i, (p, t, r) in enumerate(zip(P, T, radii)):
        side = side - t * (side @ t); side /= np.linalg.norm(side); nor = np.cross(t, side)
        for j in range(sides):
            a = 2 * math.pi * j / sides; k = 1 + (bump(i / (len(P) - 1), a) if bump else 0); v.append(p + r * k * (side * math.cos(a) + nor * math.sin(a) * flat))
    n = len(P)
    f = [(i * sides + j, i * sides + (j + 1) % sides, (i + 1) * sides + (j + 1) % sides, (i + 1) * sides + j) for i in range(n - 1) for j in range(sides)]
    v += [P[0], P[-1]]; a, b = n * sides, n * sides + 1
    f += [(a, (j + 1) % sides, j) for j in range(sides)] + [(b, (n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides) for j in range(sides)]
    return np.array(v), f
def merge(tubes):
    vs, fs, k = [], [], 0
    for v, f in tubes: vs.append(v); fs += [tuple(i + k for i in q) for q in f]; k += len(v)
    return np.concatenate(vs), fs
def thorn(root, d, length, r, bend, segs=7, sides=7):
    d = np.array(d, float); d /= np.linalg.norm(d); t = np.linspace(0, 1, segs) ** .85; b = np.array(bend, float)
    return sweep([np.array(root) - d * r * .8 + d * length * u + b * length * u * u for u in t], [r * (1 - u) ** .85 * (1 + .55 * math.exp(-u * 9)) + .0015 for u in t], sides)
def ball(r, rings, colors, sides=28):
    """A sphere facing the viewer. Colours change at exact angles, so the pupil has a sharp edge without a texture."""
    v, c = [(0, 0, r)], [colors[0]]
    for a, col in zip(rings, colors): v += [(r * math.sin(a) * math.cos(2 * math.pi * j / sides), r * math.sin(a) * math.sin(2 * math.pi * j / sides), r * math.cos(a)) for j in range(sides)]; c += [col] * sides
    f = [(0, 1 + j, 1 + (j + 1) % sides) for j in range(sides)]; n = len(rings)
    f += [(1 + i * sides + j, 1 + (i + 1) * sides + j, 1 + (i + 1) * sides + (j + 1) % sides, 1 + i * sides + (j + 1) % sides) for i in range(n - 1) for j in range(sides)]
    return np.array(v), f, np.array(c, np.float32)
def eyeball(name, at, r, parent, feline=False):
    # Keep each iris and its limbal ring on the turning eyeball. Paint radial fibres on two
    # staggered rings so they soften naturally when an entire eye is only twenty pixels wide.
    pupil, iris = (.418, .631) if feline else (.407, .668)
    ink = (.002, .002, .009)
    if feline:
        core, edge, white, rim = (1., .38, .012), (.82, .048, .003), (1., .54, .042), (.78, .029, .006)
    else:
        core, edge, white, rim = (.035, .399, .93), (.007, .068, .485), (.99, 1., 1.), (.51, .57, .87)
    rings = [pupil * .6, pupil - .012, pupil + .012, (pupil + iris) * .5, iris - .07, iris - .035, iris + .018, iris + .04, .98, 1.17, 1.45, 1.80, 2.4, 2.94]
    v, f, c = ball(r, rings, [ink, ink, core, core, edge, ink, ink, white, white, rim, rim, rim, rim, rim], 40)
    if feline:
        slit = v[1:121]
        slit[:, 0] *= .65
        slit[:, 1] *= 1.13
        slit[:, 2] = np.sqrt(r*r - (slit[:, :2] ** 2).sum(-1))
    fibre = np.arange(120) % 40
    c[81:201] *= ((.78 + .2 * np.sin(fibre * 8.17))[:, None] * (1 - .68 * v[81:201, 1:2] / r))
    # These tiny secondary catchlights follow a sideways glance.
    for x, y, size in ((-.15, .141, .106), (.177, -.159, .054)):
        glint, faces, _ = ball(r * size, [.38, .8, 1.2, 1.6, 2.1], [(1.,)*3] * 5, 12)
        v, f = merge([(v, f), (glint + V(x, y, math.sqrt(1 - x*x - y*y) - size * .38) * r, faces)])
        c = np.vstack((c, np.ones_like(glint)))
    eye = mesh(name, v, f, "eye", lambda *_: c, parent, at)
    def dilate(p):
        # Move only the pupil boundary and the innermost iris. Slide on the sphere
        # so the surrounding white, glints and lids stay perfectly still.
        disc = p[1:121]
        disc[:, 0] *= 1.31 if feline else 1.23
        disc[:, 1] *= 1.045 if feline else 1.23
        disc[:, 2] = np.sqrt(r*r - (disc[:, :2] ** 2).sum(-1))
        return p
    shape(eye, "dilate", dilate)
    return eye

def sway(o, start, end, amount):
    # Only the free ends flex. The roots stay welded to the head even through a jaw change.
    def bend_tip(p):
        t = step(start, end, p[:, 1])
        return p + np.stack([t * amount, -p[:, 0] * t * amount * .5, 0 * t], -1)
    shape(o, "sway", bend_tip)

# ================================================================ the beast
JAW = V(0, -.06, -.02)                                   # the hinge
MOUTH, GAPE = V(0, -.235, .50), (.41, .235)
BE = [((-.232, .139, .492), .19), ((.234, .126, .515), .156)]
def beast_full(p):
    m = mirror(p); d = egg(p, (0, .03, -.02), (.60, .57, .56))
    d = smin(d, egg(p, (0, -.20, .24), (.50, .36, .38)), .16)                  # muzzle
    d = smin(d, egg(p, (0, -.50, .15), (.42, .20, .40)), .12)                  # jaw
    d = smin(d, taper(m, (.05, .138, .66), (.30, .35, .56), .096, .116), .06); d = smin(d, taper(m, (.30, .35, .56), (.56, .49, .24), .116, .04), .07)   # brow
    d = smin(d, egg(p, (0, .35, .32), (.35, .22, .153)), .096)
    for k in (.10, .19): d = smin(d, taper(m, (.012, .212 + k, .552 - k * .7), (.335, .393 + k * .8, .34 - k * .6), .046, .034), .082)          # frown lines
    d = smin(d, taper(m, (.50, -.02, .30), (.40, -.42, .30), .085, .065), .10)                 # cheekbone
    d = smin(d, chain(m, [(.10, .00, .63), (.27, -.03, .60), (.43, -.10, .47)], [.04, .05, .03]), .05)  # sneer
    d = smin(d, egg(p, (0, .057, .68), (.134, .074, .096)), .05)
    d = smax(d, -taper(m, (.055, .046, .78), (.084, .085, .68), .032, .016), .016)
    d = smin(d, taper(m, (.33, .32, .10), (.505, .525, .10), .17, .142), .088)
    for c, r in BE: d = smax(d, -egg(p, c, (r * 1.053,) * 3), .029)
    return d
def rim(p):  # a lip that follows the opening
    q = (p[..., :2] - MOUTH[:2]) / V(*GAPE); k = L(q); near = q / np.maximum(k, 1e-4)[..., None] * V(*GAPE) + MOUTH[:2]
    z = .66 - .95 * near[..., 0] ** 2 - .30 * (near[..., 1] + .15) ** 2 ; return np.sqrt(((p[..., :2] - near) ** 2).sum(-1) + (p[..., 2] - z) ** 2)
hole = lambda p: egg(p, (0, MOUTH[1], .52), (GAPE[0], GAPE[1], .62))
def beast(p): d = smin(beast_full(p), rim(p) - .052, .06); return smax(d, -hole(p), .035) + .0035 * lumps(p, 26)
def beast_color(p, c):
    # Violet along the planes of the brow, warm reflected light tucked under the lip.
    c *= (1. + .35 * lumps(p, 31))[:, None]
    c += step(.12, .52, p[:, 1:2]) * V(.005, .006, .015)
    c += step(.13, .045, rim(p))[:, None] * V(.024, .004, .01)
    inside = step(.045, .0, hole(p)) * step(.70, .50, p[:, 2]); depth = step(.45, -.05, p[:, 2])[:, None]
    c = c * (1 - inside[:, None]) + inside[:, None] * (V(.38, .008, .028) * (1 - depth) + V(.05, .001, .008) * depth)
    glow = np.maximum.reduce([step(r * 1.38, r * 1.04, L(p - V(*k))) for k, r in BE])[:, None]; return c * (1 - glow) + glow * V(.49, .018, .004)
def turn(p, angle, w=1.):  # rotates about the jaw hinge
    q = p - JAW; a = angle * w; c, s = np.cos(a), np.sin(a); return np.stack([q[:, 0], q[:, 1] * c - q[:, 2] * s, q[:, 1] * s + q[:, 2] * c], -1) + JAW
def jaw_weight(p): line = -.215 + .10 * step(.30, -.15, p[:, 2]); return step(.10, -.10, p[:, 1] - line) * step(-.42, .10, p[:, 2])
SHUT, SCREAM = -.44, .36
def jaw_shapes(o):
    w = jaw_weight(points(o))
    shape(o, "shut", lambda p: turn(p, SHUT, w)); shape(o, "scream", lambda p: turn(p, SCREAM, w) + np.stack([0 * w, .05 * step(-.1, .5, p[:, 1]) * step(0, .4, p[:, 2]), 0 * w], -1))

B = node("beast")
skin = solid("beast_skin", beast, (-.76, -.86, -.70), (.76, .80, .86), .0135, "hide", .278, beast_color, B); jaw_shapes(skin); sway(skin, .58, 1.26, .14)
quills = []; flex = []; colours = []
# A heavy swept pair with growth rings and worn amber tips. Their buried bases follow
# the skull and the very ends bend by the same amount as the crown.
for side in (-1, 1):
    t = np.linspace(0, 1, 42)
    path = curve([(.40, .415, .1), (.655, .64, .072), (.79, .902, .014), (.745, 1.085, .04), (.535, 1.295 + side * .04, .22)], len(t))
    path = np.array(path) * V(side, 1, 1)
    ridge = np.cos(t * math.pi * 16)
    radius = (.166 + .014 * ridge) * (1 - t ** 1.35) ** .88 + .002
    v, f = sweep(path, radius, 14, .87, bump=lambda u, a: .045 * math.cos(5 * a + 3 * u))
    quills.append((v, f))
    k = step(.58, 1.26, v[:, 1])
    flex.append(np.stack([k * .14, -v[:, 0] * k * .07, k * 0], -1))
    band = V(.018, .011, .026) * (1. + .70 * ridge[:, None])
    band += step(.55, .98, t[:, None]) ** 2 * V(1., .44, .11)
    colours.append(np.vstack((np.repeat(band, 14, axis=0), band[[0, -1]])))
    # Two asymmetric brass cuffs, each part of the same flexible mesh as the horn.
    if side == -1:
        for i in (12, 16):
            lip = radius[i] + .016
            v, f = sweep(path[i-1:i+2], [lip - .007, lip, lip - .007], 18, .87)
            quills.append((v, f))
            k = step(.58, 1.26, v[:, 1])
            flex.append(np.stack([k * .14, -v[:, 0] * k * .07, k * 0], -1))
            colours.append(np.tile(V(.99, .434, .046), (len(v), 1)))

# Project all the roots in a single batch. No quill should emerge through the eye sockets.
N = 315
y = 1 - 2 * (np.arange(N) + .5) / N
a = np.arange(N) * 2.39996
r = np.sqrt(1 - y * y)
directions = np.stack([r * np.cos(a), y, r * np.sin(a)], -1)
roots = directions * 1.6
for _ in range(40): roots -= directions * np.maximum(beast(roots), -.01)[:, None] * .7
for d, root in zip(directions, roots):
    if d[2] > .50 - .15 * abs(d[0]) or d[1] < -.78: continue
    if L(root) < .3 or (root[1] > .48 and abs(root[0]) > .28): continue
    mane = math.exp(-((d[2] - .18) / .24) ** 2); k = rng.random()
    length = .10 + .16 * k + mane * (.18 + .55 * k ** 1.7); out = d + V(0, .10, -.25 * (1 - mane)); curl = np.cross(d, (0, 0, 1)) * (rng.random() - .5) * .8 + V(0, .16, -.12)
    # Clear the horns and the neighbouring face. Leave a few much longer, swept-back guard hairs.
    cap = 1.32 - .29 * max(0, d[0]) - .40 * abs(d[0] * d[1]) + .10 * k
    length = min(length, cap - L(root))
    if length < .08: continue
    # Alternate curved, blade-like locks at the silhouette with fine, dark underfur.
    curl[1] += .17 * mane
    v, f = thorn(root, out, length, .03 + .087 * length, curl, 8 if length > .30 else 4, 8)
    quills.append((v, f))
    u = step(.04, length * .88, L(v - root))[:, None]
    flex.append(np.cross((0, 0, -.31), v - root) * u)
    colours.append(V(.011, .006, .019) + u * V(.015, .013, .033) + u ** 3 * mane * V(.68, .026, .003))
q = mesh("beast_quills", *merge(quills), "hide", lambda *_: np.concatenate(colours), B); jaw_shapes(q)
shape(q, "sway", lambda p: p + np.concatenate(flex))
def fang(a, size, up):
    x, y = GAPE[0] * .93 * math.cos(a), GAPE[1] * .93 * math.sin(a) + MOUTH[1]; z = .60 - .95 * x * x - .30 * (y + .15) ** 2
    d = V(x * .62 + (rng.random() - .5) * .14, up, .33)
    return thorn((x, y - up * .01, z), d, size, .04 + .115 * size, (-x * 1.25, -.025, -.27), 8, 10)
def stain(p, c):  # darker at the gums
    edge = GAPE[1] * np.sqrt(np.clip(1 - (p[:, 0] / GAPE[0]) ** 2, 0, 1)); k = step(.09, .0, edge - np.abs(p[:, 1] - MOUTH[1]))[:, None]; return c * (1 - k) + c * V(.62, .40, .22) * k
upper = [.165, .15, .325, .15, .126, .165, .133, .36, .165, .13]; lower = [.13, .285, .12, .155, .11, .17, .12, .32, .14]
mesh("beast_teeth", *merge([fang(math.pi * (.07 + .86 * i / (len(upper) - 1)), s, -1) for i, s in enumerate(upper)]), "tooth", stain, B)
J = node("beast_jaw", JAW, B)
v, f = merge([fang(-math.pi * (.10 + .80 * i / (len(lower) - 1)), s, 1) for i, s in enumerate(lower)]); mesh("beast_teeth_low", v - JAW, f, "tooth", lambda p, c: stain(p + JAW, c), J)
path = curve([(0, -.30, -.05), (.0, -.27, .25), (.01, -.32, .56), (.032, -.42, .79), (.095, -.65, .88), (.22, -.805, .84), (.293, -.796, .78)], 34)
rad = [.135 + .035 * math.sin(u * 3) if u < .62 else .163 * math.sqrt(max(0, 1 - ((u - .62) / .38) ** 2)) + .004 for u in np.linspace(0, 1, 34)]
# Lay the wide axis across the mouth. A furrow runs down the centre of the curled tip.
v, f = sweep(path, np.array(rad) * .431, 24, 1.71, (1, 0, 0), lambda u, a: -.32 * math.exp(-((a - math.pi) / .24) ** 2) + .03 * math.sin(u * 52) * math.sin(a * 4))
def tongue_color(p, c):
    t = step(.18, .79, p[:, 2:3] + JAW[2])
    return V(.057, .001, .012) * (1 - t) + V(.81, .023, .10) * t
tongue = mesh("beast_tongue", v - JAW, f, "wet", tongue_color, J)
shape(tongue, "lick", lambda p: p + np.stack([.22 * step(.5, .85, p[:, 2]) + .20 * step(-.35, -.75, p[:, 1]), .10 * step(.5, .85, p[:, 2]) + .06 * step(-.35, -.75, p[:, 1]), .10 * step(-.35, -.75, p[:, 1])], -1))
shape(tongue, "hide", lambda p: p * V(.8, .35, .42) + V(0, -.06, .05))
for (c, r), s in zip(BE, "LR"): eyeball(f"beast_eye{s}", c, r, B, True)
def strip(cx, cy, tilt, w, h, off):  # tape that hugs the shut mouth
    v, n, m = [], 34, 7; ca, sa = math.cos(tilt), math.sin(tilt)
    for i in range(n):
        for j in range(m):
            a, b = (i / (n - 1) - .5) * w, (j / (m - 1) - .5) * h; a += (.012 if j % 2 else -.012) * (i in (0, n - 1)); x, y = cx + a * ca - b * sa, cy + a * sa + b * ca
            v.append((x, y, 1.1))
    v = np.array(v, np.float32); shutface = lambda p: smin(smin(egg(p, (0, .03, -.02), (.60, .57, .56)), egg(p, (0, -.20, .24), (.50, .34, .43)), .16), egg(p, (0, -.20, .30), (.44, .15, .40)), .06)
    for _ in range(60): v[:, 2] -= np.clip(shutface(v) - off, -.05, .2) * .7
    v[:, 2] = np.maximum(v[:, 2], .05); return v, [(i * m + j, (i + 1) * m + j, (i + 1) * m + j + 1, i * m + j + 1) for i in range(n - 1) for j in range(m - 1)]
TAPE = node("tape", parent=B); tape = join("beast_tape", [mesh("t", *strip(0, -.20, t, 1.06, .22, o), "tape", None, TAPE) for t, o in ((.30, .066), (-.24, .086))], TAPE)
m = tape.modifiers.new("s", "SOLIDIFY"); m.thickness = .012; m.offset = 1; bpy.context.view_layer.objects.active = tape; bpy.ops.object.modifier_apply(modifier="s")

# ================================================================ the balloon
CE = [((-.225, .135, .465), .193), ((.225, .122, .485), .164)]
chorn = curve([(.33, .42, .02), (.50, .62, .0), (.55, .82, .0), (.44, 1.02, .04)], 8)
def grin(p, grow=0., talk=0.):  # the outline of the smile, seen from the front
    x, y = p[..., 0], p[..., 1] + .205; y = y - 1.02 * x * x; b = V(.365 + grow, .092 + grow); t = 1 - np.minimum(np.abs(x) / b[0], 1) ** 4 * .5
    dx, dy = np.abs(x) - b[0] + .05, np.abs(y) - b[1] * t + .05; return np.sqrt(np.maximum(dx, 0) ** 2 + np.maximum(dy, 0) ** 2) + np.minimum(np.maximum(dx, dy), 0) - .05
def calm_base(p):
    m = mirror(p); d = egg(p, (0, 0, 0), (.64, .60, .58)); d = smin(d, egg(m, (.42, -.10, .32), (.19, .17, .17)), .10)
    d = smin(d, egg(p, (0, -.42, .22), (.24, .16, .26)), .14); d = smin(d, egg(p, (0, .035, .60), (.085, .075, .085)), .035)
    rs = [.10, .165, .150, .060]; h = taper(m, chorn[0], chorn[1], .075, .15)
    for i in range(1, 7): h = smin(h, taper(m, chorn[i], chorn[i + 1], [0, .15, .165, .16, .14, .11, .07][i], [0, .165, .16, .14, .11, .07, .035][i]), .04)
    h = smin(h, L(m - V(.42, 1.06, .045)) - .050, .02); d = smin(d, h, .045)                    # horns, each with a knot
    d = smin(d, taper(p, (0, -.56, 0), (0, -.72, -.02), .08, .15), .06)
    return d
def lay(f, pts, lift=0., down=False):  # drops points onto a surface, from the front or from above
    p = np.array([(x, 1.4, y) if down else (x, y, 1.4) for x, y in pts], np.float32); k = 1 if down else 2
    for _ in range(90): p[:, k] -= np.clip(f(p) - lift, -.02, .1) * .8
    return [tuple(q) for q in p]
arcs = lambda c, r, k, lo, hi, n=9: [(c[0] + math.cos(t) * r * k, c[1] + math.sin(t) * r * k * .95) for t in np.linspace(lo, hi, n)]
BAGS = [(lay(calm_base, arcs(c, r, k, -2.75, -.40), 0), w) for c, r in CE for k, w in ((1.30, .024), (1.62, .017))]
FEET = [lay(calm_base, [(s * .455, .14 + t * .10), (s * .50, .14 + t * .32), (s * .545, .14 + t * .60)]) for s in (-1, 1) for t in (-.25, .05, .35)]
FOLDS = [lay(calm_base, [(s * x, y) for x, y in ((.10, .0), (.20, -.012), (.31, -.035), (.40, -.075), (.465, -.15), (.475, -.23))]) for s in (-1, 1)]
FROWN = [lay(calm_base, [(-w, y - .015), (-w * .45, y + .012), (w * .15, y - .004), (w * .6, y + .012), (w, y - .010)]) for y, w in ((.33, .13), (.385, .20), (.44, .15))]
VEIN = [lay(calm_base, [(q[0], q[1]) for q in curve([(.24, .50, 0), (.30, .44, 0), (.28, .385, 0), (.36, .35, 0), (.385, .29, 0), (.45, .27, 0)], 13)]), lay(calm_base, [(.36, .35), (.41, .375), (.46, .365)])]
def calm_full(p):
    d = calm_base(p); m = mirror(p)
    # Twenty years of customer service: bags under the eyes, smile lines, a crease of worry, a vein that is about to go
    for q, w in BAGS: n = len(q); d = smin(d, chain(p, q, [w * math.sin(math.pi * (i + .6) / (n + .2)) ** .6 for i in range(n)], .015), .022)
    for q in FEET: d = smax(d, -chain(p, q, [.013, .010, .004], .01), .016)
    for q in FOLDS: d = smax(d, -chain(p, q, [.006, .014, .020, .022, .018, .006], .015), .035)
    for q in FROWN: d = smax(d, -chain(p, q, [.004, .013, .014, .013, .004], .015), .022)
    for q in VEIN: n = len(q); d = smin(d, chain(p, q, [.008] + [.018] * (n - 2) + [.008], .012), .018)
    d = smax(d, -egg(m, (.032, .000, .672), (.018, .014, .03)), .014); d = smax(d, -taper(p, (0, -.44, .50), (0, -.52, .43), .012, .006), .03)    # nostrils, chin
    ear = smin(egg(m, (.655, .03, -.03), (.075, .15, .11)), egg(m, (.70, .08, -.02), (.055, .10, .09)), .04); ear = smax(ear, -egg(m, (.715, .04, .05), (.045, .085, .06)), .025); d = smin(d, ear, .03)
    for i in range(3): t = .16 + i * .13; q = [chorn[0][k] + (chorn[2][k] - chorn[0][k]) * t for k in range(3)]; d = smax(d, -(np.abs(taper(m, q, (q[0] + .02, q[1] + .035, q[2]), .135 + .02 * i, .135 + .02 * i)) - .006), .02) if i else d
    return d
def calm(p):
    d = calm_full(p); g = grin(p); z = np.sqrt(np.maximum(.405 - .92 * p[..., 0] ** 2 - 1.1 * p[..., 1] ** 2, 0)); lip = np.sqrt(g * g + (p[..., 2] - z + .01) ** 2) - .042
    d = smin(d, np.where(p[..., 2] > 0, lip, 1.), .035); d = smax(d, -np.maximum(g, .30 - p[..., 2]), .02)
    for c, r in CE: d = smax(d, -egg(p, c, (r * 1.03,) * 3), .025)
    seam = np.exp(-(p[..., 0] / .012) ** 2) * step(.1, -.1, p[..., 2]) * .012; return d + seam
def calm_color(p, c):
    m = mirror(p)
    b = step(.215, .06, L((m - V(.48, -.138, .408)) * V(1, 1.1, .8)))[:, None] * .84
    c = c * (1 - b) + V(1., .23, .245) * b
    # Thin rubber at the nose, warm ears and the rolled edge of the grin.
    warmth = np.maximum(step(.155, .04, L(m - V(0, .02, .68))), step(.61, .74, m[:, 0]))
    c *= 1 - warmth[:, None] * V(.025, .36, .30)
    c *= 1 - (step(.06, .01, np.abs(grin(p))) * step(.4, .53, p[:, 2]))[:, None] * V(.055, .38, .29)
    c *= 1 - step(.53, .94, p[:, 1:2]) * V(.16, .075, .004)
    inside = (step(.012, -.01, grin(p)) * step(.62, .30, p[:, 2]) * step(.2, .3, p[:, 2]))[:, None]
    return c * (1 - inside) + V(.17, .004, .019) * inside
def worry(p):  # the smile shrinks and wobbles
    k = (step(.17, .03, grin(p)) * step(.1, .25, p[:, 2])); x = p[:, 0]; y = p[:, 1] + .205; nx = x * .56; ny = (y - 1.02 * x * x) * .62 + .022 * np.sin(nx * 46)
    z = np.sqrt(np.maximum(.405 - .92 * nx ** 2 - 1.1 * p[:, 1] ** 2, 0)) - np.sqrt(np.maximum(.405 - .92 * x ** 2 - 1.1 * p[:, 1] ** 2, 0)); return p + np.stack([(nx - x) * k, (ny - y) * k, z * k], -1)
def talk(p): k = step(.15, .02, grin(p)) * step(.1, .25, p[:, 2]); y = p[:, 1] + .205 - 1.02 * p[:, 0] ** 2; return p + np.stack([0 * k, k * np.clip(y * 1.3, -.11, .035), 0 * k], -1)
C = node("calm")
skin = solid("calm_skin", calm, (-.80, -.92, -.66), (.80, 1.18, .80), .012, "latex", .24, calm_color, C)
# Tiny sunk dots stay round at a distance and follow both the puff and the smile.
freckles = []
for side in (-1, 1):
    for x, y, radius in ((.426, -.075, .014), (.509, -.081, .016), (.484, -.137, .012)):
        centre = lay(calm, [(x * side, y)], -.003)[0]
        v, f, _ = ball(radius, [.45, .92, 1.4, 2, 2.5], [(1.,)*3]*5, 10)
        freckles.append((v + centre, f))
skin = join("calm_skin", [skin, mesh("freckles", *merge(freckles), "latex", lambda p, c: c * V(.50, .064, .042), C)], C)
shape(skin, "worry", worry); shape(skin, "talk", talk)
sway(skin, .63, 1.11, .19)
def puff(p):
    t = step(.25, .07, L((mirror(p) - V(.48, -.16, .34)) * V(1., 1., .8)))
    return p + np.stack([np.sign(p[:, 0]) * t * .095, -.035 * t, .105 * t], -1)
shape(skin, "puff", puff)
def tooth(x0, x1, up):  # one very regular tooth on the curve of the smile
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=.14, segments=3, profile=.6, affect="EDGES"); bm.verts.ensure_lookup_table()
    v = np.array([q.co[:] for q in bm.verts]); f = [[w.index for w in q.verts] for q in bm.faces]; bm.free(); v[:, 0] = (x0 + x1) / 2 + v[:, 0] * (x1 - x0) * .985; h = .098
    y = v[:, 1] * h + up * h * .505; z = np.sqrt(np.maximum(.405 - .92 * v[:, 0] ** 2 - 1.1 * .04, 0)) - .072 + v[:, 2] * .07; return np.stack([v[:, 0], y - .205 + 1.02 * v[:, 0] ** 2, z], -1), f
edges = np.array([0, .098, .180, .250, .312, .366]); teeth = [tooth(s * a, s * b, u) if s > 0 else tooth(-b, -a, u) for a, b in zip(edges, edges[1:]) for s in (1, -1) for u in (1, -1)]
v, f = merge(teeth); f = [q for q in f]; dent = mesh("calm_teeth", v, f, "white", lambda p, c: np.where(((p[:, 0] > .182) & (p[:, 0] < .249) & (p[:, 1] + .205 - 1.02 * p[:, 0] ** 2 > 0))[:, None], V(1., .52, .05), c), C); shape(dent, "worry", lambda p: worry(p) * V(1, 1, 1) + V(0, 0, -.03))
shape(dent, "talk", lambda p: p + np.stack([0 * p[:, 0], np.where(p[:, 1] + .205 - 1.02 * p[:, 0] ** 2 < 0, -.085, .012), 0 * p[:, 0]], -1))
for i, ((c, r), s) in enumerate(zip(CE, "LR")):
    eyeball(f"calm_eye{s}", c, r, C)
    # The lid is half a shell. Turning it closes the eye.
    n, k, R = 28, 12, r * 1.11; v = []
    for shell in (R, r * 1.02): v += [(shell * math.cos(a) * math.cos(b), shell * math.sin(b), shell * math.sin(a) * math.cos(b)) for b in np.linspace(.0, math.pi / 2 - .01, k) for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]
    f = [(j * n + i2, j * n + (i2 + 1) % n, (j + 1) * n + (i2 + 1) % n, (j + 1) * n + i2) for j in range(k - 1) for i2 in range(n)]; f = [q[::-1] for q in f] + [tuple(x + n * k for x in q) for q in f]
    f += [((i2 + 1) % n, i2, i2 + n * k, (i2 + 1) % n + n * k) for i2 in range(n)]; mesh(f"calm_lid{s}", v, f, "latex", lambda p, col: col * (.068 + .932 * step(.0, .042, p[:, 1:2])), C, c)
    sx = -1 if i == 0 else 1
    b = curve([(-sx * .128, -.008, .03), (-sx * .036, .046, .022), (sx * .038, .037, .006), (sx * .15, -.037, -.056)], 14)
    mesh(f"calm_brow{s}", *sweep(b, [.044 * math.sin(math.pi * min(.99, max(.05, u))) ** .48 * (1.18 - .6*u) for u in np.linspace(0, 1, 14)], 9, .65), "ink", None, C, (sx * .235, .427 - .038 * i, .475))
for i, (x, y, z) in enumerate([(-.40, .36, .36), (.06, .45, .44), (.44, .30, .34)]):
    d = [(0, .11 - .16 * u, 0) for u in np.linspace(0, 1, 14)]; mesh(f"calm_drop{i}", *sweep(d, [.042 * math.sqrt(max(0, 1 - ((u - .72) / .285) ** 2)) + .001 if u > .72 else .043 * (u / .72) ** 1.3 + .001 for u in np.linspace(0, 1, 14)], 14, 1, (1, 0, 0)), "water", None, C, (x, y, z))

# Headset, thin hair, and the cracks where the other one gets through
band = [(.735 * math.cos(a), .02 + .665 * math.sin(a), -.20 - .02 * math.sin(a)) for a in np.linspace(-.02, math.pi + .02, 40)]
boom = curve([(-.77, -.08, .02), (-.74, -.28, .30), (-.60, -.42, .52), (-.40, -.47, .66)], 18)
gear = [sweep(band, [.038] * 40, 10, 1.9, (0, 0, 1)), sweep(boom, [.017] * 18, 8)]
for s in (-1, 1):
    gear.append(sweep([(s * x, .03, -.03) for x in (.655, .67, .72, .73, .74, .747, .756, .794, .83, .843, .85, .86)], [.125, .176, .183, .166, .166, .173, .173, .168, .146, .094, .09, .006], 26))
gear.append(sweep([(-.48 + .16 * u, -.455 - .028 * u, .645 + .03 * u) for u in np.linspace(0, 1, 12)], [.067 * math.sqrt(max(.02, 1 - (2 * u - 1) ** 2)) for u in np.linspace(0, 1, 12)], 16))
def headset_color(p, c):
    x = np.abs(p[:, 0])
    cup = (np.abs(p[:, 1] - .03) < .20) & (p[:, 2] > -.215)
    c[cup & (x > .751) & (x < .85)] = V(.96, .014, .016)
    c[cup & (x > .738) & (x < .75)] = V(.95, .49, .095)
    c[(p[:, 2] > .56) & (x > .41) & (x < .43)] = V(.99, .04, .02)
    return c
mesh("headset", *merge(gear), "ink", headset_color, C)
hair = []
# The comb-over has escaped the headset. Give the swept locks a glossy blue-black parting.
for i in range(9):
    u = i / 8
    path = curve([(-.245, .437, .245 - u*.265), (-.174, .541 + .089*u, .318 - .225*u),
                  (.024, .57 + .15*u, .32 - .237*u), (.17, .553 + .152*u, .30 - .226*u),
                  (.286 + .06*u, .47 + .036*u, .259 - .18*u)], 15)
    hair.append(sweep(path, [.053 * (1 - t**3) + .005 for t in np.linspace(0, 1, 15)], 8, .92))
mesh("hair", *merge(hair), "ink", lambda p, c: c + step(.56, .74, p[:, 1:2]) * V(.007, .009, .025), C)
def crack(pts, w):  # a flat black split that follows the skin
    out = []; pts = curve(pts, 14)
    path = lay(calm, [(q[0] + .010 * (-1) ** i, q[1]) for i, q in enumerate(pts)], .002)
    return sweep(path, [w * math.sin(math.pi * min(.96, max(.04, i / 13))) ** .7 + .001 for i in range(14)], 6, .5)
splits = [crack([(-.50, .36, 0), (-.40, .40, 0), (-.33, .33, 0), (-.27, .43, 0), (-.18, .47, 0)], .016), crack([(-.33, .33, 0), (-.36, .27, 0), (-.42, .25, 0)], .011), crack([(-.40, .40, 0), (-.41, .47, 0)], .010), crack([(.50, -.27, 0), (.43, -.33, 0), (.42, -.41, 0), (.34, -.45, 0)], .013)]
for p, length in zip(lay(calm, [(-.40, .40), (-.33, .335), (-.27, .43), (.43, -.33)]), (.15, .20, .12, .11)):
    splits.append(thorn(p, p / np.linalg.norm(p), length, .030, (0, .05, -.03), 7, 7))
mesh("cracks", *merge(splits), "hide", None, C)

# ================================================================ necks, straight here and bent on the page
def neck(name, mat, radius, rows, sides, extra=None):
    ys = np.linspace(0, 1, rows); parts = [sweep([(0, y, 0) for y in ys], [radius(y) for y in ys], sides, 1, (0, 0, 1), extra)]; return parts
beads = 7; bead = lambda y: (.125 + .075 * math.sqrt(abs(math.sin(math.pi * min(.9999, y) * beads)))) * (1.12 - .24 * y)
mesh("neck_calm", *merge(neck("c", "latex", bead, 71, 22)), "latex", lambda p, c: c * (.52 + .48 * step(.0, .5, np.abs(np.sin(math.pi * p[:, 1] * beads))))[:, None] * V(1, 1, 1))
cord = lambda u, a: .13 * math.cos(a * 5 + u * 5) + .05 * math.cos(a * 9 - u * 7)
spikes = [thorn((.15 * math.cos(a), y, .15 * math.sin(a)), (math.cos(a), .45, math.sin(a)), .13 + .20 * rng.random(), .032, (0, .35, 0)) for y, a in [(.10 + .82 * i / 21, i * 2.4) for i in range(22)]]
mesh("neck_beast", *merge(neck("b", "hide", lambda y: .27 - .11 * math.sin(math.pi * min(1, y * 1.05)) ** .8 - .12 * step(.65, 1., y), 40, 30, cord) + spikes), "hide")

# ================================================================ body, leaning on the counter at y = -1.45
FLOOR = -1.45; border = lambda p: .02 + .09 * np.sin(p[..., 1] * 7.5 + 1) + .045 * np.sin(p[..., 1] * 19) + .02 * np.sin(p[..., 1] * 41) + .05 * np.sin(p[..., 2] * 6)
torso = lambda p: smin(smin(egg(p, (0, -1.62, -.16), (.86, .72, .50)), taper(mirror(p), (.32, -1.10, -.16), (.80, -1.26, -.16), .20, .20), .16), taper(mirror(p), (.36, -1.12, -.14), (.36, -.92, -.13), .22, .18), .12)
arm = lambda p: smin(taper(p, (.82, -1.24, -.14), (1.30, -1.56, -.05), .185, .13), taper(p, (1.30, -1.56, -.05), (1.28, -1.34, .42), .13, .10), .10)
def hand(p, r, ln, spread, n):  # fingers hook over the edge of the counter
    d = egg(p, (1.27, -1.33, .52), (.17 * spread, .10, .17)); tips = []
    for i in range(n):
        x = 1.27 + (i - (n - 1) / 2) * .115 * spread; o = (i - (n - 1) / 2) * .05 * spread; z = .86 - .05 * abs(i - (n - 1) / 2)
        pts = [(x - o * .5, -1.32, .60), (x + o * .3, -1.30 + .05 * ln, .76), (x + o * .8, -1.36, z + .05), (x + o, -1.36 - .20 * ln, z + .06)]; d = smin(d, chain(p, pts, [r * 1.05, r * 1.1, r, r * .85], .03), .035); tips.append(pts[-1])
    d = smin(d, chain(p, [(1.13, -1.33, .50), (1.02, -1.33, .62), (.99, -1.39, .73)], [r, r * 1.05, r * .85], .03), .04); return d, tips
flip = lambda p: p * V(-1, 1, 1); clip = lambda d, p: smax(d, -2.0 - p[..., 1], .02)
white_body = lambda p: clip(smin(smin(torso(p), arm(p), .10), hand(p, .062, .72, 1.12, 3)[0], .05), p)
def white_half(p): return smax(white_body(p), border(p) - .10 - p[..., 0], .02)
talons = lambda p: hand(p, .053, .97, 1.12, 4)
black_body = lambda p: clip(smin(smin(torso(p) - .022, arm(flip(p)) + .012, .10), talons(flip(p))[0], .05), p)
def black_half(p): return smax(black_body(p), p[..., 0] - border(p), .045) + .0035 * lumps(p, 24)
lo, hi = (-.25, -2.02, -.75), (1.62, -.70, 1.08)
parts = [solid("body_calm", white_half, lo, hi, .017, "latex", .169)]
black = [solid("body_beast", black_half, (-1.62, -2.02, -.75), (.32, -.70, 1.08), .016, "hide", .19)]
# Hooked nails taper out of the fingertips. Their points curl back towards the counter.
def nail(tip, i):
    t = np.linspace(0, 1, 10)
    length = (.145, .177, .167, .137, .10)[i]
    root = np.array(tip) * (-1, 1, 1)
    path = [root + V((i - 1.4) * .018 * u, .018 - length * u, .012 + .17 * u - .18 * u*u) for u in t]
    return sweep(path, .047 * (1 - t**1.4) ** .8 + .002, 12, .82, (0, 0, 1))
tips = talons(np.zeros((1, 3), np.float32))[1] + [(.99, -1.39, .73)]
mesh("claws", *merge([nail(tip, i) for i, tip in enumerate(tips)]), "tooth",
     lambda p, c: c * (.24 + .76 * step(-1.55, -1.64, p[:, 1:2])) * V(.98, .80, .60))
back = []
for i in range(46):
    x, y = -.10 - 1.05 * rng.random(), -1.0 - .75 * rng.random(); p = np.array([[x, y + .9, .25 * rng.random() - .1]], np.float32); d = V(-.45 * abs(x), 1, .15); d /= np.linalg.norm(d); p = np.array([[x, -.55, -.35 + .55 * rng.random()]], np.float32)
    for _ in range(50): p[:, 1] -= np.clip(black_half(p), -.02, .2) * .7
    if p[0, 1] < -1.62 or (abs(x + .36) < .20): continue
    back.append(thorn(p[0], d + V(-.25, 0, 0), .10 + .24 * rng.random() ** 1.5, .036, (-.25, .1, -.1)))
black.append(mesh("back", *merge(back), "hide")); join("body_beast", black)

# collar, tie and a badge that is lying
def cloth(name, fn, n, m, mat, thick, color=None):
    v = [fn(i / (n - 1), j / (m - 1)) for i in range(n) for j in range(m)]; o = mesh(name, v, [(i * m + j, (i + 1) * m + j, (i + 1) * m + j + 1, i * m + j + 1) for i in range(n - 1) for j in range(m - 1)], mat, color)
    s = o.modifiers.new("s", "SOLIDIFY"); s.thickness = thick; s.offset = 0; b = o.modifiers.new("b", "BEVEL"); b.width = thick * .35; b.segments = 2; bpy.context.view_layer.objects.active = o
    for k in ("s", "b"): bpy.ops.object.modifier_apply(modifier=k)
    return o
NX, NY, NZ = .37, -.93, -.13
def flap(side):
    def fn(u, v):
        a = side * (.10 + u * 2.7); r = .225 + .10 * v; drop = .20 * v * (1 + .75 * math.exp(-(u / .16) ** 2)); return (NX + r * math.sin(a) + side * .05 * v * math.exp(-(u / .2) ** 2), NY + .06 - drop, NZ + (r + .04 * v) * math.cos(a) * 1.08)
    return fn
collar = [cloth("c", flap(s), 26, 7, "latex", .026, lambda p, c: c * V(.50, .66, 1.0)) for s in (1, -1)]; join("collar", collar)
def front(x, y): 
    p = np.array([[x, y, 1.0]], np.float32)
    for _ in range(50): p[:, 2] -= np.clip(torso(p), -.02, .2) * .8
    return float(p[0, 2])
def tie(u, v): w = (.052 + .085 * u) * (1 if u < .84 else max(.02, (1 - u) / .16)); x = NX - .03 + (v - .5) * 2 * w - .05 * u; y = NY - .16 - .78 * u; return (x, y, max(front(NX - .05, max(y, -1.6)), NZ + .27) + .045 - .25 * (x - NX + .03 + .05 * u) ** 2 + .02 * math.sin(u * 5))
stripes = lambda p, c: np.where((np.mod(p[:, 0] * .8 + p[:, 1], .17) < .045)[:, None], V(1., .55, .02), c)
join("tie", [cloth("t1", tie, 72, 8, "cloth", .035, stripes), solid("t2", lambda p: egg(p, (NX - .02, NY - .11, NZ + .33), (.088, .078, .07)), (.1, -1.25, -.1), (.6, -.85, .4), .012, "cloth", .4)])
# Shirt buttons, a pocket with pens, and a watch that says it is Sunday
bits = [sweep([(.14 - .03 * i, y, front(.14, y) + z) for z in (.005, .012, .024, .026)], [.024, .028, .024, .004], 14) for i, y in enumerate((-1.10, -1.27, -1.42))]
mesh("buttons", *merge(bits), "white", lambda p, c: c * V(.35, .48, .85))
pens = [sweep([(x, y, front(.70, -1.12) + .045) for y in (-1.20, -1.19, -1.045, -1.04, -.985, -.98)], [.012, .017, .017, .020, .020, .004], 10) for x in (.665, .712)]
mesh("pens", *merge(pens), "cloth", lambda p, c: np.where((p[:, 0] > .69)[:, None], V(.02, .12, .9), c))
ring = [(1.28 + .128 * math.cos(a), -1.375 + .112 * math.sin(a), .33 + .03 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 30)]
mesh("watch", *merge([sweep(ring, [.034] * 30, 8, .45, (0, 0, 1)), sweep([(1.28, -1.255 + h, .345 + h * .6) for h in (0, .005, .03, .036)], [.07, .08, .074, .01], 22)]), "ink", lambda p, c: np.where((p[:, 1] > -1.226)[:, None], V(.95, .75, .25), c))
bx, by = .80, -1.27; bz = front(bx, by) + .035; tilt = Matrix.Rotation(-.10, 4, "Y") @ Matrix.Rotation(.30, 4, "Z")
bpy.ops.mesh.primitive_cube_add(size=1); badge = bpy.context.object; badge.scale = (.36, .035, .19); bpy.ops.object.transform_apply(scale=True); w = badge.modifiers.new("b", "BEVEL"); w.width = .015; w.segments = 3; w.affect = "EDGES"; bpy.ops.object.modifier_apply(modifier="b")
bv = points(badge); bf = [tuple(p.vertices) for p in badge.data.polygons]; bpy.data.objects.remove(badge); card = mesh("badge", bv, bf, "white", lambda p, c: np.where((p[:, 1] > .03)[:, None], V(.85, .02, .02), c), smooth=False)
bpy.ops.object.text_add(); t = bpy.context.object; t.data.body = "I'M FINE"; t.data.align_x = "CENTER"; t.data.size = .088; t.data.extrude = .004; t.data.offset = .0022; t.data.resolution_u = 3; bpy.ops.object.convert(target="MESH")
tv = np.empty(len(t.data.vertices) * 3, np.float32); t.data.vertices.foreach_get("co", tv); tv = tv.reshape(-1, 3); tf = [tuple(p.vertices) for p in t.data.polygons]; bpy.data.objects.remove(t); word = mesh("word", tv + V(0, -.065, .020), tf, "ink", None, smooth=False)
pin = node("word_pin")
for o in (card, pin): o.matrix_world = Matrix.Translation((bx, -bz, by)) @ tilt
word.parent = pin

# ================================================================ pose, used for previews and for baking the shadows
def bend(o, a, b, c, d):
    """Bends a straight neck along a Bezier curve. The page does the same in its vertex shader."""
    a, b, c, d = (np.array(k, float) for k in (a, b, c, d)); p = points(o); t = p[:, 1:2]; s = 1 - t
    at = s ** 3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t ** 3 * d; T = 3 * s * s * (b - a) + 6 * s * t * (c - b) + 3 * t * t * (d - c); T /= np.linalg.norm(T, axis=1)[:, None]
    X = np.cross(T, (0, 0, 1)); X /= np.linalg.norm(X, axis=1)[:, None]; Z = np.cross(X, T); return at + X * p[:, :1] + Z * p[:, 2:3]
get = bpy.data.objects.get
def place(o, at, s, yaw=0, pitch=0, roll=0): o.location = (at[0], -at[2], at[1]); o.scale = (s,) * 3; o.rotation_euler = (pitch, -roll, yaw)
def key(o, **k):
    for n, v in k.items(): get(o).data.shape_keys.key_blocks[n].value = v
def pose(kind):
    hot, cool = kind == "beast", kind == "calm"
    bp, bs = ((-.10, .16, .35), 1.10) if hot else ((-1.22, -.42, -.30), .70) if cool else ((-.92, .24, 0), .92)
    cp, cs = ((1.50, -.34, -.60), .66) if hot else ((.16, .12, .35), 1.18) if cool else ((.92, .22, 0), .96)
    place(B, bp, bs, -.05 if hot else .4 if cool else -.22, 0, .06 if not cool else -.15); place(C, cp, cs, .0 if cool else -.4 if hot else .20, 0, -.05)
    scream = 1. if hot else .55; key("beast_skin", shut=float(cool), scream=0 if cool else scream); key("beast_quills", shut=float(cool), scream=0 if cool else scream); key("beast_tongue", hide=float(cool), lick=0)
    J.rotation_euler.x = SHUT if cool else SCREAM * scream; get("beast_tape").hide_render = not cool
    key("calm_skin", worry=float(hot), talk=0); key("calm_teeth", worry=float(hot), talk=0)
    for i, s in enumerate("LR"):
        get(f"calm_lid{s}").rotation_euler = (math.radians(-60 if hot else 8), math.radians((6, -6)[i]), 0); get(f"calm_brow{s}").rotation_euler = (0, math.radians((14, -14)[i] if not hot else (-26, 26)[i]), 0)
    for i in range(3): get(f"calm_drop{i}_m").hide_render = not hot
    return bp, bs, cp, cs
def necks(bp, bs, cp, cs):
    out = []
    for n, r, h, s, off in (("neck_beast", (-.36, -1.12, -.14), bp, bs, (-.02, -.36, -.31)), ("neck_calm", (.37, -1.02, -.13), cp, cs, (0, -.64, -.02))):
        e = np.array(h) + np.array(off) * s; r = np.array(r); L_ = np.linalg.norm(e - r); o = get(n); d = bpy.data.objects.new(n + "_bent", o.data.copy()); bpy.context.collection.objects.link(d); d["bent"] = 1
        d.data.vertices.foreach_set("co", to_blender(bend(o, r, r + (0, L_ * .42, .02), e - (0, L_ * .42, .02), e)).ravel().astype(np.float32)); o.hide_render = True; out.append(d)
    return out
def light(hue=True):
    s = bpy.context.scene; w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (.35, .38, .5, 1); w.node_tree.nodes["Background"].inputs[1].default_value = .35
    for name, at, size, power, col in (("key", (-2.4, 3.4, 3.2), 1.6, 165, (1, .97, .93)), ("strip", (3.2, 1.4, 2.6), 1.2, 90, (.75, .85, 1)), ("rimL", (-3.6, .8, -2.2), 2., 330, (1, .12, .04)), ("rimR", (3.4, 1.2, -2.4), 2., 260, (.25, .5, 1)), ("low", (0, -1.2, 3.5), 2.5, 30, (1, .45, .3))):
        l = bpy.data.lights.new(name, "AREA"); l.energy = power; l.size = size; l.color = col; o = bpy.data.objects.new(name, l); s.collection.objects.link(o); o.location = (at[0], -at[2], at[1]); o.rotation_euler = (Vector((0, 0, 0)) - o.location).to_track_quat("-Z", "Y").to_euler()
    c = bpy.data.cameras.new("c"); c.lens_unit = "FOV"; o = bpy.data.objects.new("c", c); s.collection.objects.link(o); o.location = (0, -9.4, .1); o.rotation_euler = (math.pi / 2, 0, 0); c.angle = 2 * math.atan(2.05 / 9.4); s.camera = o
def cycles(samples):
    s = bpy.context.scene; s.render.engine = "CYCLES"; s.cycles.samples = samples; s.cycles.use_denoising = True; p = bpy.context.preferences.addons["cycles"].preferences
    if "--cpu" in ARGS:
        s.cycles.device = "CPU"
        return s
    for kind in ("OPTIX", "CUDA"):
        try: p.compute_device_type = kind; p.get_devices(); [setattr(d, "use", d.type == kind) for d in p.devices]; s.cycles.device = "GPU"; break
        except Exception as e: print(kind, e)
    return s
if opt("--preview"):
    s = cycles(int(opt("--samples") or 40)); light(); s.render.film_transparent = True; s.view_settings.view_transform = "Standard"; s.render.resolution_x, s.render.resolution_y = 1000, 830
    for kind in (opt("--poses") or "both,beast,calm").split(","):
        for o in [o for o in bpy.data.objects if o.get("bent")]: bpy.data.objects.remove(o)
        necks(*pose(kind)); s.render.filepath = opt("--preview").replace(".png", f"-{kind}.png"); bpy.ops.render.render(write_still=True)
print("TOTAL", sum(len(o.data.vertices) for o in bpy.data.objects if o.type == "MESH"))
if opt("--glb"):
    # Shadows in the folds are baked into the vertex colours, so the page needs no textures and no shadow pass.
    s = cycles(48); s.world = s.world or bpy.data.worlds.new("w"); s.world.light_settings.distance = .5
    for o in [o for o in bpy.data.objects if o.get("bent")]: bpy.data.objects.remove(o)
    bent = necks(*pose("both")); dull = {"calm_drop0_m", "calm_drop1_m", "calm_drop2_m", "beast_tape", "word"}
    for o in list(bpy.data.objects):
        if o.type != "MESH" or o.name in dull or "eye" in o.name or o.name in ("neck_calm", "neck_beast"): continue
        me = o.data; before = np.empty(len(me.vertices) * 4, np.float32); me.color_attributes["Color"].data.foreach_get("color", before)
        ao = me.color_attributes.new("AO", "FLOAT_COLOR", "POINT"); me.color_attributes.active_color = ao
        bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS"); a = np.empty(len(before), np.float32); me.color_attributes["AO"].data.foreach_get("color", a)
        me.color_attributes.remove(me.color_attributes["AO"]); a = np.clip(a.reshape(-1, 4)[:, :3], 0, 1); before = before.reshape(-1, 4); cold = V(.42, .46, .68) if before[0, 2] > .5 else V(.25, .2, .2)
        before[:, :3] *= a + (1 - a) * cold; target = get(o.name[:-5]).data if o.name.endswith("_bent") else me
        target.color_attributes["Color"].data.foreach_set("color", before.ravel()); target.color_attributes.active_color = target.color_attributes["Color"]
    for o in bent: bpy.data.objects.remove(o)
    print(f"{time.time() - START:.1f}s shadows baked", flush=True)
    # Keep the AO bake local to each part above. Batch permanent neighbours for the web.
    for a, b in (("headset", "hair"), ("body_calm", "collar"), ("tie", "pens"), ("badge", "buttons")):
        join(a, [get(a), get(b)], get(a).parent)
    for o in bpy.data.objects:
        if o.type == "MESH" and o.data.shape_keys: [setattr(k, "value", 0) for k in o.data.shape_keys.key_blocks]
        if o.type == "MESH": o.data.color_attributes.active_color = o.data.color_attributes["Color"]
    for o in (B, C): place(o, (0, 0, 0), 1)
    J.rotation_euler.x = 0
    for n in "LR": get(f"calm_lid{n}").rotation_euler = get(f"calm_brow{n}").rotation_euler = (0, 0, 0)
    bpy.ops.export_scene.gltf(filepath=opt("--glb"), export_format="GLB", export_yup=True, export_morph=True, export_morph_normal=True, export_animations=False, export_skins=False, export_cameras=False, export_lights=False, export_texcoords=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False)
if opt("--blend"): bpy.ops.wm.save_as_mainfile(filepath=opt("--blend"))
