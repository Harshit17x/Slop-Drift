"""Build an A80 from sections in metres. Run in a fresh background Blender process:
blender -b --factory-startup -P tools/blender/cars/build_supra.py -- /path/to/Supra.blend
Then run node tools/compress_glb.mjs src/assets/cars/supra.glb.
Author coordinates are lateral, longitudinal (rear positive), height.
"""
import sys, math, bpy
from pathlib import Path
from math import pi, sin, cos, sqrt, exp, copysign
from mathutils import Vector as V, Euler
from collections import defaultdict

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
root = Path(__file__).resolve().parents[3]
blend = Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else root/'tools/blender/cars/Supra.blend'
bpy.context.preferences.filepaths.save_version = 0
materials = {}
def mat(name, rgb, metal=0, rough=.45, coat=0, alpha=1):
    m = bpy.data.materials.new('A80_'+name)
    m.use_nodes = True
    color = [((int(rgb[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4)]
    m.diffuse_color = (*color,alpha)
    m.metallic, m.roughness = metal, rough
    m.use_backface_culling = True
    p = m.node_tree.nodes.get('Principled BSDF')
    for k,v in [('Base Color',(*color,1)),('Metallic',metal),('Roughness',rough),('Coat Weight',coat),
                ('Coat Roughness',.1),('Alpha',alpha)]:
        p.inputs[k].default_value = v
    if alpha < 1:
        m.surface_render_method = 'BLENDED'
    materials[name] = m
    return name

red = mat('Paint','cf101b',.29,.19,.85)
black = mat('Shadow','0a0b0e',.04,.68)
trim = mat('Trim','21232a',.18,.39)
rubber = mat('Tyre','212226',0,.79)
rim = mat('Alloy','d5dae0',.81,.22,.24)
steel = mat('Steel','808187',.75,.31)
bright = mat('Chrome','e1e4e6',.94,.14)
glass = mat('Glass','1b3141',.21,.09,.65,.32)
lens = mat('Cover','b2c2cc',.16,.09,.5,.17)
leather = mat('Leather','303138',0,.68)
brake = mat('Brembo','a8110a',.21,.22)
valve = mat('Cam','ac0711',.42,.27,.33)
gold = mat('Brass','bc843b',.72,.32)
white = mat('Porcelain','d9ddda',.12,.35)
head = mat('Dipped','deebf2',.58,.12,.56)
main = mat('Main','d2dde4',.5,.15,.5)
rear = mat('Tail','ae0510',.29,.18,.58)
back = mat('Reverse','bec5c8',.33,.17,.44)
amber = {s:mat('Left' if s<0 else 'Right','ef7007',.27,.18,.52) for s in [-1,1]}
darkred = mat('Reflector','730408',.35,.23,.34)
sides = (-1,1)
tau = 2*pi
batches = defaultdict(lambda: [[],[],[]])
pivots = {}
group = 'body'
def part(g, pivot=(0,0,0)):
    global group
    group = g
    pivots[g] = V(pivot)

def put(m, points, faces, smooth=True):
    verts, polys, shading = batches[group,m]
    idx = len(verts)
    verts.extend(map(V,points))
    polys.extend(tuple(idx+i for i in f) for f in faces)
    shading.extend([smooth]*len(faces))

def loft(m, rows, out=None, wrap=False, smooth=True, cap=False):
    a = len(rows[0])
    pts = [V(v) for row in rows for v in row]
    fs = []
    for j in range(len(rows)-1):
        for i in range(a if wrap else a-1):
            k,l = j*a+i,j*a+(i+1)%a
            fs.append((k,l,l+a,k+a))
    if cap:
        fs += [tuple(reversed(range(a))),tuple(range(len(pts)-a,len(pts)))]
    if out is not None:
        k,l,_,h = fs[len(fs)//2//(a if wrap else a-1)*(a if wrap else a-1)+a//2-1]
        if (pts[l]-pts[k]).cross(pts[h]-pts[k]).dot(V(out)) < 0:
            fs = [f[::-1] for f in fs]
    put(m,pts,fs,smooth)

def seq(n,a=0,b=1): return [a+(b-a)*i/n for i in range(n+1)]
def angles(n): return [tau*i/n for i in range(n)]
def mix(a,b,t): return a+(b-a)*t
def clamp(t): return min(1,max(0,t))
def sp(x,k): return copysign(abs(x)**k,x)
def bell(x,w): return exp(-(x/w)**2)
def path(keys,n=4):
    p = list(map(V,keys))
    return [p[i].lerp(p[i+1],t) + t*(1-t)*.5*((1-t)*(2*p[i]-p[max(i-1,0)]-p[i+1])+
            t*(2*p[i+1]-p[i]-p[min(len(p)-1,i+2)])) for i in range(len(p)-1)
            for t in seq(n)[:-1]] + [p[-1]]

def tube(m, pts, r, n=8, close=False):
    p = list(map(V,pts))
    if close: p.append(p[0])
    rows=[]
    last=None
    for i,c in enumerate(p):
        d=(p[i+1 if i+1<len(p) else 1 if close else i]-p[i-1 if i else -2 if close else 0]).normalized()
        u = (d.cross((0,0,1) if abs(d.z)<.85 else (0,1,0)) if last is None else last-d*d.dot(last)).normalized()
        v = d.cross(u)
        rad = r[i] if isinstance(r,list) else r
        rows.append([c+rad*(cos(t)*u+sin(t)*v) for t in angles(n)])
        last=u
    loft(m,rows,wrap=True,cap=not close)

def box(m, c, dims, bevel=0, rot=(0,0,0)):
    # Rounded cuboid, small radii with a flat centre on each face.
    a = V(dims)*.5
    R = Euler(rot).to_matrix()
    b = min(bevel,min(a)*.94)
    for k in range(3):
        i,j = (k+1)%3,(k+2)%3
        def axis(i):
            return [-a[i],-a[i]+b,a[i]-b,a[i]] if b else [-a[i],a[i]]
        for s in sides:
            rows=[]
            for y in axis(j):
                row=[]
                for x in axis(i):
                    p=V()
                    p[i],p[j],p[k]=x*s,y,a[k]*s
                    if b:
                        q=V(copysign(min(abs(p[l]),a[l]-b),p[l]) for l in range(3))
                        p=q+(p-q).normalized()*b
                    row.append(V(c)+R@p)
                rows.append(row)
            loft(m,rows,smooth=False)

def orb(m,c,r,k=1,rot=(0,0,0),n=16):
    R=Euler(rot).to_matrix()
    loft(m,[[V(c)+R@V((r[0]*sp(cos(t)*cos(a),k),r[1]*sp(sin(t)*cos(a),k),r[2]*sp(sin(a),k)))
          for t in angles(n)] for a in seq(n//2,-pi/2,pi/2)],wrap=True)

def lathe(m,c,axis,profile,n=32):
    # Profile from inboard to outboard, in (distance along axle, radius).
    d=V(axis).normalized()
    u=d.orthogonal().normalized()
    v=d.cross(u)
    loft(m,[[V(c)+d*h+r*(cos(a)*u+sin(a)*v) for a in angles(n)] for h,r in profile],wrap=True)

def ring(m,c,axis,r,b,n=32):
    lathe(m,c,axis,[(b*sin(a),r+b*cos(a)) for a in seq(6,0,tau)],n)
def disc(m,c,axis,r,h,n=24):
    lathe(m,c,axis,[(-h,.001),(-h,r*.95),(-.8*h,r),(h*.8,r),(h,r*.95),(h,.001)],n)

def curve(keys,t):
    for i,(a,b) in enumerate(zip(keys,keys[1:])):
        if t>b[0]: continue
        q=clamp((t-a[0])/(b[0]-a[0]))
        l,r=keys[max(0,i-1)],keys[min(len(keys)-1,i+2)]
        da=(b[1]-l[1])/(b[0]-l[0])
        db=(r[1]-a[1])/(r[0]-a[0])
        return mix(a[1],b[1],q*q*(3-2*q))+q*(1-q)*(b[0]-a[0])*((1-q)*da-q*db)
    return keys[-1][1]

# Swept shoulder and wheel cuts. End sections curl into the fascias.
part('body')
F,B = -2.265,2.255
height=[(F,.507),(-2.19,.58),(-2.04,.647),(-1.77,.706),(-1.35,.761),(-.89,.796),(-.63,.807),(-.3,.815),(.38,.834),(.93,.87),(1.36,.909),(1.73,.91),(2.03,.895),(2.19,.867),(B,.819)]
width=[(F,.823),(-2.21,.849),(-2,.872),(-1.5,.898),(-1.2,.902),(-.58,.877),(.09,.87),(.7,.89),(1.3,.916),(1.65,.916),(2.01,.894),(2.19,.877),(B,.838)]
def wrap(y):
    return .288*clamp((-1.61-y)/.655)**2-.221*clamp((y-1.67)/.585)**2
def crown(y): return curve(height,y)
def half(y): return curve(width,y)
def arch(y): return min(abs(y-1.265),abs(y+1.265))
def sill(y):
    d=arch(y)
    return .137+.036*bell(y-2.23,.43) if d>.375 else .318+sqrt(max(0,.375**2-d**2))
def edge(y):
    return crown(y)-.081+.064*bell(y+1.41,.56)+.036*bell(y-1.27,.52)+.042*bell(y+2.22,.3)
def top(y,f):
    a=abs(f)
    flare=.061*bell(y+1.39,.63)+.044*bell(y-1.31,.6)
    z=crown(y)-.03*a*a+flare*bell(a-.80,.19)
    z+=.012*bell(a-.54,.064)*bell(y+1.45,.75)
    # Rounded transition from shoulder to door skin.
    z+=(1-sqrt(max(0,1-a**9)))*(edge(y)-crown(y)+.03-flare*bell(.2,.19))
    return V((f*half(y),y+wrap(y)*(.55*a*a+.45*a**6),z))
def flank(y,z):
    t=clamp((edge(y)-z)/max(.01,edge(y)-.14))
    d=arch(y)
    scoop=.03*bell(z-.34,.132)*bell(y-.53,.47)
    return half(y)+.005*sin(pi*t)-.049*t**3-.014*bell(z-.47,.125)-scoop+.016*bell(d-.355,.12)*t
def side(y,z,s): return V((s*flank(y,z),y+wrap(y),z))
def stations(a,b,n=10): return seq(n,a,b)
ys=seq(16,F,-1.64)+seq(24,-1.64,-.89)[1:]+seq(33,-.89,.89)[1:]+seq(24,.89,1.64)[1:]+seq(14,1.64,B)[1:]
ys=sorted(set(round(y,6) for y in ys+[-2.117,-.748,-.68,1.8]+[a+.375*cos(t) for a in (-1.265,1.265) for t in seq(20,0,pi)]))
def hoodfrac(y): return .443+.315*clamp((y+2.117)/1.369)**.76
for s in sides:
    # The crown stops at the base of the glass. The two wings wrap around the engine.
    loft(red,[[top(y,s*f) for f in [mix(hoodfrac(y),1,1-(1-t)**1.8) for t in seq(15)]] for y in ys],(0,0,1))
    for p,q in [(F,-2.117),(1.8,B)]:
        loft(red,[[top(y,s*f*hoodfrac(y)) for f in seq(14)] for y in ys if p<=y<=q],(0,0,1))
    # Vertical lip below each semicircular arch.
    for a,b in [(F,-1.64),(-1.64,-.89),(-.89,.89),(.89,1.64),(1.64,B)]:
        def low(y): return sill(y) if abs((b-a)-.75)<.01 else .137+.036*bell(y-2.23,.43)
        loft(red,[[side(y,mix(low(y),edge(y),t),s) for t in seq(12)] for y in ys if a<=y<=b],(s,0,0))
    for a in (-1.265,1.265):
        archpts=[(a-.375,.145)]+[(a-.375*cos(t),.318+.375*sin(t)) for t in seq(40,0,pi)]+[(a+.375,.145)]
        arc=[side(y,z,s) for y,z in archpts]
        loft(red,[arc,[p+V((-s*.035,0,0)) for p in arc]],(0,0,-1))
        tube(red,arc,.008,6)
        inner=[V((s*.564,p.y,p.z)) for p in arc]
        loft(black,[[p+V((-s*.031,0,0)) for p in arc],inner],(0,0,-1))
        put(black,inner,[tuple(range(len(inner)))[::-s]],False)
    box(red,(s*.832,0,.173),(.093,1.77,.092),.029)
    box(trim,(s*.836,0,.13),(.105,1.79,.023),.008)
    seam=[(-.617,.801),(-.653,.693),(-.66,.39),(-.6,.237),(-.42,.217),(.41,.218),(.58,.277),(.652,.505),(.66,.702),(.625,.849)]
    tube(black,[side(y,min(z,edge(y)),s) for y,z in path(seam)],.0032,5)
    for y in (-.617,.625):
        tube(black,[top(y,s*f) for f in seq(9,.883,1)],.0032,5)
    tube(red,[side(y,.255+.042*(y+.56)**3,s) for y in seq(26,-.57,.586)],.012)
    orb(black,side(.485,.735,s),(.011,.113,.031),.77)
    orb(red,side(.484,.746,s)+V((.009*s,0,0)),(.016,.106,.017),.64)
    disc(bright,side(.622,.736,s),(s,0,0),.013,.009,12)
    scoop=[(.536,.29),(.63,.32),(.78,.5),(.833,.49),(.826,.38),(.757,.303),(.617,.27)]
    scoop=[side(y,z,s)+V((s*.006,0,0)) for y,z in path(scoop+[scoop[0]])[:-1]]
    tube(red,scoop,.009,7,True)
    loft(black,[scoop,[p.lerp(side(.728,.384,s)+V((s*.018,0,0)),.999) for p in scoop]],(s,0,0),True)
    orb(amber[s],side(-1.802,.415,s),(.012,.068,.021),.6)
box(black,(0,0,.153),(1.23,3.94,.062),.017)

# Inner fender shields close the arch at full steering lock.
for s in sides:
    for a in (-1.265,1.265):
        box(black,(s*.557,a,.389),(.038,.709,.344),.016)
# A separate panel and its folded edge, pivot on the scuttle.
hoodY=-.748
part('Bonnet',(0,hoodY,crown(hoodY)))
for s in sides:
    hrows=[[top(y,s*f*hoodfrac(y)) for f in seq(14)] for y in ys if -2.117<=y<=hoodY]
    loft(red,hrows,(0,0,1))
    loft(trim,[[p-V((0,0,.017)) for p in row] for row in hrows],(0,0,-1))
    for line in [hrows[0],hrows[-1],[r[-1] for r in hrows]]:
        tube(black,line,.003,6)
        tube(trim,[p-V((0,0,.009)) for p in line],.009)
    for a,b in [(0,.8),(.91,.52)]:
        tube(black,[top(y,s*hoodfrac(y)*mix(a,b,t))-V((0,0,.019)) for t,y in zip(seq(24),seq(24,-2.08,-.79))],.014)
part('body')


# The greenhouse follows a single continuous section through both pieces of curved glass.
def roofZ(y):
    return curve([(-.748,.806),(-.56,.91),(-.19,1.143),(.006,1.234),(.13,1.258),(.47,1.274),(.69,1.26),(.93,1.215),(1.31,1.086),(1.61,.973),(1.8,.914)],y)
def canopy(y,f):
    w=.765-.154*bell(y-.31,.86)
    a=clamp((roofZ(y)-.818)/.425)
    return V((f*w, y+(.147*bell(y+.55,.67)-.306*bell(y-1.8,.63))*f*f,
              roofZ(y)-(.004+.035*a)*f*f-.031*a*abs(f)**10))
def base(y,s):
    p=canopy(y,s)
    return top(p.y,s*.885)
for s in sides:
    for a,b,kind in [(-.748,.003,glass),(.003,.68,red),(.68,1.8,glass)]:
        loft(kind,[[canopy(y,s*f) for f in seq(14)] for y in seq(18,a,b)],(0,0,1))
        if kind==glass:
            for y in (a,b): tube(trim,[canopy(y,s*f) for f in seq(18)],.013)
    for y in (-.748,1.8):
        loft(red,[[top(y,s*f*.89).lerp(canopy(y,s*f),t) for f in seq(16)] for t in seq(3)],(0,0,1))
    rail=[canopy(y,s) for y in seq(45,-.748,1.8)]
    tube(red,rail,.028,10)
    tube(trim,[p+V((s*.019,0,-.019)) for p in rail],.012)
    for a,b,m in [(-.748,-.635,red),(-.635,.61,glass),(.61,.684,trim),(.684,1.21,glass),(1.21,1.8,red)]:
        def window(y,t):
            return base(y,s).lerp(canopy(y,s),t)+V((s*.025*sin(t*pi),0,0))
        loft(m,[[window(y,t) for y in seq(20,a,b)] for t in seq(8)],(s,0,0))
        if m==glass:
            for y in [a,b]: tube(trim,[window(y,t) for t in seq(10)],.011)
            tube(trim,[window(y,0) for y in seq(21,a,b)],.012)
    tube(trim,[canopy(-.7+.015*sin(pi*t),s*(.89*t-.01))+V((0,-.012,.009)) for t in seq(14)],.008)
    tube(trim,[canopy(-.731,s*.7),canopy(-.692,s*.38)+V((0,0,.012))],.011)
    # Mirrors, gaskets, and silvered glass facing the driver.
    orb(trim,(s*.809,-.462,.856),(.038,.116,.068),.78)
    tube(red,[(s*.844,-.447,.833),(s*.901,-.45,.922),(s*.967,-.43,.938)],.029,10)
    orb(red,(s*.971,-.437,.944),(.112,.081,.061),.68,rot=(0,0,.18*s),n=20)
    orb(trim,(s*.972,-.38,.944),(.104,.021,.054),.64,rot=(0,0,.18*s))
    orb(bright,(s*.971,-.374,.944),(.097,.021,.047),.64,rot=(0,0,.18*s))
    tube(black,[top(y,s*.799)+V((0,0,.004)) for y in seq(19,1.49,1.916)],.003)
for y in seq(9,.928,1.63):
    tube(steel,[canopy(y,f)+V((0,0,.001)) for f in seq(16,-.905,.905)],.00084,4)
tube(black,[canopy(1.748,.2+.63*t)+V((0,0,.024)) for t in seq(14)],.009)
tube(trim,[canopy(1.77,.09),canopy(1.734,.55)+V((0,0,.031))],.011)
tube(black,[top(1.916,f)+V((0,0,.002)) for f in seq(30,-.799,.799)],.003)

# Bumpers turn in at their corners, following the fender in plan.
def end(y,f,z):
    a=abs(f)
    lip= .04*bell(z-.46,.064)+.022*bell(z-.187,.045) if y==F else .057*bell(z-.4,.166)+.014*bell(z-.576,.046)
    return V((f*flank(y,z),y+wrap(y)*(.55*a*a+.45*a**6)+(1-a**5)*lip*(-1 if y==F else 1),z))
def nose(x,h,d=0): return end(F,x/.823,h)-V((0,d,0))
def tail(x,h,d=0): return end(B,x/.838,h)+V((0,d,0))
for s in sides:
    for y,n,z0 in [(F,-1,.137),(B,1,.173)]:
        def bumper(f,t):
            p=top(y,f)
            z=mix(z0,p.z,t)
            v=end(y,f,z)
            return v.lerp(p,clamp((t-.93)/.07)**2)
        loft(red,[[bumper(s*f,t) for f in seq(40)] for t in seq(30)],(0,n,0))
        tube(black,[bumper(s*f,.839 if y==F else .598) for f in seq(30)],.003)
    loft(trim,[[nose(s*x,.145+.036*t,.028+.021*t) for x in seq(28,0,.823)] for t in seq(3)],(0,-1,0))
    tube(trim,[nose(s*x,.146,.044) for x in seq(30,0,.823)],.015)
    tube(trim,[side(y,.155,s)+V((0,-.047*(1-t),0)) for t,y in zip(seq(15),seq(15,F,-1.646))],.019)

# Superelliptical openings with folded paint returns, black recess and alloy fins.
def recess(mapping,x,z,w,h,b,d=0,skew=0,outline=red,inside=black,shape=.44):
    def loop(k,dep):
        return [mapping(x+k*(w*sp(cos(t),shape)+skew*sp(sin(t),shape)),z+k*h*sp(sin(t),shape),dep+d) for t in angles(48)]
    out=(0,-1 if mapping==nose else 1,0)
    loft(outline,[loop(1.11,.002),loop(1.05,b*.78),loop(1,b),loop(.964,b*.83)],out,True)
    loft(inside,[loop(.965,b*.83),loop(.925,.009),loop(.65,.01),loop(.34,.01),loop(.001,.01)],out,True)
recess(nose,0,.312,.481,.104,.039,.008,.023)
for h in seq(10,.239,.385):
    tube(steel,[nose(x,h,.024) for x in seq(16,-.419,.419)],.003,5)
for x in seq(14,-.408,.408):
    tube(trim,[nose(x,h,.026) for h in seq(6,.227,.4)],.004,5)

def emblem(c,w,out):
    for u,v,z in [(1,.66,0),(.32,.6,0),(.79,.28,.197)]:
        tube(bright,[V(c)+V((u*w*cos(t),.003*out,w*(v*sin(t)+z))) for t in angles(30)],w*.045,6,True)
emblem(nose(0,.548,.021),.047,-1)
emblem(tail(0,.767,.006),.061,1)
for s in sides:
    recess(nose,s*.637,.32,.106,.091,.031,.007,.027*s,shape=.61)
    recess(nose,s*.65,.387,.096,.032,.018,.03,.008*s,trim,bright)
    for x in seq(13,.574,.726):
        tube(steel if x<.666 else amber[s],[nose(s*x,h,.047) for h in seq(4,.365,.407)],.0027 if x<.666 else .0057,6)
    # Three separate optical bowls sit on a swept black surround.
    def optic(u,v,d):
        f=.68+.24*u+.055*v
        y=-2.124+.131*v+.027*u
        return top(y,s*f)+V((0,-.018-d,.01+d*.54))
    def cover(k,d):
        return [optic(k*sp(cos(a),.67),k*sp(sin(a),.71),d) for a in angles(48)]
    loft(trim,[cover(1.055,-.016),cover(1.018,.001),cover(.993,.007),cover(.95,.004)],(0,-1,1),True)
    loft(black,[cover(k,.004) for k in seq(9,.95,.001)],(0,-1,1),True)
    tube(steel,cover(.967,.009),.004,6,True)
    for u,v,r,m in [(-.54,-.21,.062,main),(.11,-.175,.055,head),(.645,-.159,.042,bright)]:
        p=optic(u,v,.0005)
        axis=(s*.44,-.66,.69)
        lathe(bright,p,axis,[(-.016,r),(.008,r),(.015,r*.94),(.016,r*.89),(-.005,.54*r)],26)
        disc(m,p,axis,r*.84,.012)
        ring(steel,p+V(axis)*.014,axis,r*.72,.003,22)
        orb(m,p+V(axis)*.012,(.45*r,.014,.41*r),n=16)
        ring(trim,p+V(axis)*.017,axis,r*.56,.0027,22)
    loft(lens,[cover(k,.008+.055*(1-k*k)) for k in seq(7,1,.001)],(0,-1,1),True)
    # Rear lens carrier with four independently detailed circular lamps.
    recess(tail,s*.544,.683,.274,.088,.026,.005,-s*.016,red,black,.59)
    for i,x in enumerate([.351,.48,.61,.739]):
        p=tail(s*x,.682,.025)
        axis=V((s*(.12+.73*(x/.84)**4),1,.039)).normalized()
        m=[back,rear,rear,amber[s]][i]
        disc(trim,p,axis,.066,.015)
        ring(steel,p+axis*.013,axis,.061,.0035)
        lathe(m,p,axis,[(.014,.059),(.022,.057),(.029,.049),(.032,.038),(.034,.012),(.034,.001)],32)
        for j in range(3):
            ring(m,p+axis*(.033-.0019*j),axis,.023+j*.012,.0019,24)
    tube(darkred,[tail(s*x,.57,.011) for x in seq(13,.499,.724)],.009)
recess(tail,0,.413,.293,.11,.025,.009,0,red,trim)
box(black,(0,2.346,.41),(.389,.018,.151),.007)
box(white,(0,2.357,.41),(.367,.009,.134),.004)
for s in sides:
    disc(steel,(.158*s,2.363,.461),(0,1,0),.007,.003,8)
tube(black,[tail(x,.697,.006) for x in seq(16,-.27,.27)],.004)
# Lower valance, return crease, diffuser blades and the exhaust relief.
for s in sides:
    tube(red,[tail(s*x,.289-.025*(x/.838)**4,.005) for x in seq(24,0,.825)],.011)
    loft(trim,[[tail(s*x,.17+t*(.041+.047*bell(x-.549,.128)),.006) for x in seq(28,0,.775)]
        for t in seq(5)],(0,1,0))
    tube(black,[tail(s*x,.17,.006) for x in seq(27,0,.771)],.009)
    for x in [.137,.33]:
        box(trim,(s*x,2.058,.161),(.017,.337,.068),.007,(-.05,0,0))
# Single rolled outlet, canister and underbody.
lathe(steel,(-.56,2,.213),(0,1,0),[(-.55,.044),(-.42,.092),(.09,.092),(.12,.067),(.22,.066)],32)
lathe(bright,(-.56,2,.213),(0,1,0),[(.14,.067),(.322,.077),(.338,.076),(.341,.071),(.331,.067)],40)
lathe(black,(-.56,2,.213),(0,1,0),[(.332,.067),(.26,.06),(.259,.001)],36)
tube(steel,path([(-.56,1.69,.175),(-.53,1.28,.146),(-.18,.63,.136),(-.18,-.51,.136),(.31,-1.14,.36)]),.035)
box(trim,(0,1.59,.21),(1.19,.83,.146),.04)

# A80 hoop spoiler. Tapered and swept airfoil sections with flared feet.
for s in sides:
    profile=[(.736,1.822,.886,.076,.244),(.733,1.84,.934,.057,.18),(.746,1.899,1.018,.039,.124),
             (.759,1.96,1.131,.031,.095),(.738,1.991,1.182,.037,.093),(.673,1.996,1.206,.07,.093)]
    loft(red,[[(s*(x+w*sp(cos(t),.75)),y+d*sp(sin(t),.71),z) for t in angles(22)]
              for x,y,z,w,d in profile],(s,0,0),True,cap=True)
    orb(trim,(s*.732,1.81,.891),(.085,.251,.025),.64)
    orb(red,(s*.732,1.81,.905),(.083,.247,.029),.64)
loft(red,[[(x,1.997+.10*cos(a),1.218-.017*(x/.724)**6+.029*sin(a)+.009*cos(a))
           for a in angles(24)] for x in seq(40,-.745,.745)],(0,-1,0),True,cap=True)


# 17-inch split-finish wheels, concentric channels, six forged spokes and five lugs.
for axle,y,r,w,track in [('F',-1.265,.322,.235,.76),('R',1.265,.318,.255,.767)]:
    for s in sides:
        suffix=axle+('R' if s==1 else 'L')
        centre=V((track*s,y,r))
        axis=V((s,0,0))
        part('wheel_'+suffix,centre)
        def at(h,u=0,v=0):
            return centre+V((h*s,u,v))
        b=w*.5
        profile=[(-b+.02,.216),(-b,.237),(-b-.004,.267),(-b,.291),(-b+.013,r-.006),(-b+.028,r)]
        for d in [-.066,-.023,.023,.066]:
            profile+=[(d-.004,r),(d-.003,r-.007),(d+.003,r-.007),(d+.004,r)]
        profile+=[(b-.028,r),(b-.013,r-.006),(b,.291),(b+.004,.267),(b,.237),(b-.007,.218),(b-.016,.216)]
        lathe(rubber,centre,axis,profile,54)
        ring(rubber,at(b+.003),axis,.256,.0025,48)
        ring(rubber,at(b+.003),axis,.279,.002,48)
        for t in angles(40):
            for k in sides:
                tube(trim,[at(k*(b-.014),.314*cos(t),.314*sin(t)),at(k*b,.294*cos(t+.052),.294*sin(t+.052))],.0022,4)
        lathe(trim,centre,axis,[(-b+.023,.206),(-b+.025,.218),(b-.009,.219),(b-.009,.202),(-b+.023,.206)],44)
        lathe(rim,centre,axis,[(b-.023,.218),(b,.224),(b+.004,.221),(b+.004,.214),(b-.017,.202),(b-.071,.197)],54)
        disc(steel,at(b-.052),axis,.16,.009,44)
        ring(trim,at(b-.042),axis,.106,.004)
        disc(trim,at(b-.04),axis,.084,.013)
        for t in angles(22):
            for d in [.123,.146]:
                p=at(b-.041,d*cos(t+d*3),d*sin(t+d*3))
                pts=[p+V((0,.0036*cos(a),.0036*sin(a))) for a in angles(6)]
                put(black,pts,[tuple(range(6))[::s]],False)
        for t in angles(6):
            def spoke(h,d,offset):
                return at(h,d*cos(t)-offset*sin(t),d*sin(t)+offset*cos(t))
            loft(rim,[[spoke(b+h+.015*sp(cos(a),.48),d,width*sp(sin(a),.48)+delta) for a in angles(12)]
                for d,h,width,delta in [(.039,-.017,.036,0),(.069,-.013,.031,0),(.096,-.006,.022,.002),
                                        (.164,-.002,.017,.009),(.19,-.007,.021,.01),(.207,-.015,.033,.011)]],
                 (-s,0,0),True,cap=True)
        disc(rim,at(b-.023),axis,.068,.019,28)
        disc(trim,at(b-.002),axis,.034,.006)
        ring(bright,at(b+.004),axis,.033,.002)
        disc(rim,at(b+.004),axis,.016,.005,12)
        for t in angles(5):
            bolt=at(b-.004,.049*cos(t),.049*sin(t))
            disc(black,bolt,axis,.011,.004,10)
            disc(bright,bolt+axis*.004,axis,.007,.007,6)
        part('caliper_'+suffix,centre)
        cy=.131 if axle=='F' else -.128
        box(brake,at(b-.055,cy,.011),(.069,.07,.163),.022)
        for dz in [-.033,.033]:
            disc(brake,at(b-.023,cy,dz),axis,.033,.009,12)
        box(white,at(b-.013,cy,0),(.002,.012,.057),.001)

# Cabin visible from outside. The player's driver replaces the Blender steering wheel.
part('A80_ExteriorCabin')
box(black,(0,.28,.238),(1.53,1.9,.103),.033)
box(trim,(0,-.544,.625),(1.52,.351,.352),.08)
orb(trim,(-.36,-.485,.783),(.25,.178,.096),.79)
box(trim,(0,.05,.376),(.254,1.19,.231),.048)
box(leather,(0,-.342,.578),(.285,.135,.367),.036,(-.27,0,-.19))
box(black,(0,-.268,.604),(.211,.028,.129),.006,(-.27,0,-.19))
tube(steel,[(-.025,-.105,.456),(-.025,-.114,.629)],.012)
orb(trim,(-.025,-.114,.629),(.032,.033,.037))
for x in [-.486,-.355,-.224]:
    disc(black,(x,-.318,.755),(0,1,.22),.059,.014)
    ring(steel,(x,-.304,.758),(0,1,.22),.057,.003)
    tube(white,[(x,-.291,.758),(x-.033,-.288,.729)],.002)
for x in [-.678,-.065,.064,.68]:
    disc(black,(x,-.328,.706),(0,1,.1),.048,.019)
    ring(steel,(x,-.309,.71),(0,1,.1),.043,.003)
box(black,(0,-.109,1.132),(.205,.048,.058),.015)
box(bright,(0,-.084,1.132),(.186,.003,.046))
for s in sides:
    x=s*.367
    box(leather,(x,.161,.358),(.457,.513,.156),.061)
    box(trim,(x,.435,.696),(.48,.143,.686),.061,(-.205,0,0))
    box(leather,(x,.385,.689),(.308,.102,.572),.047,(-.205,0,0))
    for j in sides:
        orb(leather,(x+j*.189,.334,.702),(.054,.106,.278),.87,(-.21,0,.09*j))
        orb(trim,(x+j*.19,.12,.41),(.061,.225,.068),.78)
        box(steel,(x+j*.075,.51,1.008),(.011,.011,.118))
    orb(leather,(x,.527,1.054),(.143,.075,.095),.62)
    box(leather,(x,1.003,.413),(.492,.433,.199),.065)
    box(trim,(x,1.204,.641),(.48,.198,.455),.075,(-.29,0,0))
    box(trim,(s*.779,.173,.51),(.088,1.53,.55),.035)
    box(leather,(s*.711,.064,.572),(.091,.577,.072),.024)
    box(bright,(s*.726,-.139,.679),(.016,.129,.023),.006)
    anchor=canopy(.647,s).lerp(base(.647,s),.235)
    tube(trim,[anchor,anchor+V((-s*.049,0,0))],.024)
    tube(black,[anchor+V((-s*.049,0,0)),(s*.672,.61,.388)],.018)
box(trim,(0,1.489,.789),(1.405,.573,.143),.054)
part('A80_Steering')
c=V((-.367,-.183,.743))
ring(black,c,(0,1,.22),.169,.019,40)
orb(trim,c,(.083,.043,.064),.68)
for a in [0,pi,1.5*pi]:
    tube(trim,[c,c+V((.162*cos(a),-.036*sin(a),.162*sin(a)))],.024)
emblem(c+V((0,.044,0)),.027,1)


# 2JZ-GTE bay, firewall and front crossmember. The runtime hides this batch under the shut hood.
part('A80_Engine')
box(black,(0,-1.412,.238),(1.297,1.415,.151),.03)
box(trim,(0,-.754,.511),(1.349,.118,.558),.027)
box(black,(0,-.781,.755),(1.302,.104,.066),.013)
box(trim,(0,-1.34,.424),(.415,.793,.351),.038)
box(steel,(0,-1.34,.586),(.332,.736,.157),.028)
for s in sides:
    box(red,(s*.555,-1.317,.461),(.228,1.091,.356),.046)
    disc(red,(s*.525,-1.265,.593),(0,0,1),.131,.09,24)
    disc(trim,(s*.525,-1.265,.683),(0,0,1),.092,.012)
    disc(gold,(s*.525,-1.265,.699),(0,0,1),.036,.012,12)
    for a in angles(3):
        disc(bright,(s*.525+.072*cos(a),-1.265+.072*sin(a),.701),(0,0,1),.013,.011,6)
    box(valve,(s*.084,-1.299,.677),(.108,.72,.089),.037)
    for y in seq(7,-1.576,-1.016):
        disc(steel,(s*.116,y,.722),(0,0,1),.007,.006,6)
    tube(black,path([(s*.182,-1.59,.632),(s*.185,-1.284,.67),(s*.187,-.939,.691),(s*.429,-.881,.59)]),.014)
box(black,(0,-1.307,.671),(.064,.677,.034),.012)
for y in seq(5,-1.546,-1.044):
    box(trim,(0,y,.701),(.056,.062,.031),.009)
    tube(black,[(0,y,.706),(.16,y+.021,.691)],.006,6)
box(valve,(0,-1.299,.716),(.078,.689,.033),.014)
box(valve,(0,-1.647,.631),(.291,.108,.129),.03)
emblem((0,-1.704,.637),.041,-1)
disc(black,(.088,-1.54,.725),(0,0,1),.032,.012)
box(steel,(.088,-1.54,.739),(.042,.017,.009))
for y in seq(5,-1.556,-1.023):
    tube(steel,path([(-.142,y,.544),(-.23,y,.622),(-.303,y,.629),(-.354,y,.585)]),.034,10)
    tube(gold,path([(.153,y,.537),(.206,y,.513),(.261,y+.038,.489),(.317,-1.432 if y<-1.29 else -1.109,.504)]),.025,8)
box(rim,(-.342,-1.264,.601),(.163,.614,.126),.047)
for x in [-.399,-.296]:
    tube(bright,[(x,-1.513,.661),(x,-1.021,.661)],.006)
tube(gold,[(-.198,-1.621,.648),(-.198,-.942,.648)],.009)
for y in [-1.472,-1.112]:
    disc(steel,(.313,y,.549),(0,1,0),.102,.119,26)
    ring(gold,(.313,y+.086,.549),(0,1,0),.094,.025,24)
    ring(rim,(.313,y-.081,.549),(0,1,0),.082,.034,28)
    ring(bright,(.313,y-.12,.549),(0,1,0),.042,.009,20)
    tube(steel,path([(.315,y-.093,.611),(.348,y-.078,.648),(.422,y-.076,.556),(.415,y-.078,.426)]),.026,10)
    tube(black,[(.313,y-.127,.549),(.313,y-.221,.549)],.044)
def hose(m,keys,r):
    pts=path(keys,5)
    tube(m,pts,r,14)
    for i in [2,len(pts)-3]:
        disc(bright,pts[i],pts[i+1]-pts[i-1],r*1.046,.008,18)
hose(bright,[(-.341,-1.534,.605),(-.341,-1.728,.601),(-.294,-1.834,.561),(-.294,-1.941,.346)],.053)
hose(rim,[(.314,-1.585,.552),(.317,-1.731,.547),(.402,-1.832,.515),(.434,-1.87,.473)],.052)
box(black,(.451,-1.836,.442),(.197,.247,.197),.022)
for x in seq(8,.392,.529): box(trim,(x,-1.84,.541),(.006,.211,.012))
box(black,(-.519,-1.722,.48),(.194,.276,.208),.014)
box(trim,(-.519,-1.722,.591),(.201,.28,.032),.008)
for j in sides:
    box(valve if j<0 else black,(-.537,-1.722+j*.097,.615),(.045,.041,.023),.007)
    tube(black,path([(-.531,-1.722+j*.1,.61),(-.446,-1.725+j*.122,.618),(-.43,-1.636+j*.11,.462)]),.009)
box(steel,(0,-1.986,.427),(.786,.078,.296),.009)
box(rim,(0,-1.986,.58),(.809,.074,.037),.011)
disc(bright,(.144,-1.987,.603),(0,0,1),.033,.009,16)
disc(valve,(.144,-1.987,.613),(0,0,1),.02,.002,12)
hose(black,[(.168,-1.957,.529),(.188,-1.822,.547),(.107,-1.779,.602),(.104,-1.673,.612)],.023)
for x,z,r in [(0,.422,.073),(-.134,.463,.052),(.111,.494,.04)]:
    disc(black,(x,-1.744,z),(0,1,0),r,.026)
    disc(steel,(x,-1.771,z),(0,1,0),r*.51,.007,12)
tube(trim,[(.03,-1.764,.348),(-.167,-1.764,.424),(-.171,-1.764,.501),(.109,-1.764,.531),(.154,-1.764,.479),(.057,-1.764,.381)],.009,6,True)
box(red,(0,-2.075,.552),(.842,.058,.049),.013)
for x in seq(8,-.39,.39): disc(steel,(x,-2.078,.58),(0,0,1),.01,.006,6)
disc(white,(-.538,-.978,.657),(0,0,1),.064,.053)
disc(black,(-.538,-.978,.717),(0,0,1),.055,.013)
for j in range(3):
    tube(trim,path([(-.472,-.955,.631),(-.279,-.86,.696+j*.016),(.238,-.838,.699+j*.016),(.511,-.943,.588)]),.007)
tube(steel,path([(-.523,-1.265,.708),(-.391,-1.144,.746),(0,-1.063,.758),(.391,-1.144,.746),(.523,-1.265,.708)]),.015,10)

# Viscous fan clutch ahead of the accessory belt, with a separate shaft for inspection.
disc(steel,(0,-1.801,.422),(0,1,0),.026,.079)
ring(trim,(0,-1.866,.422),(0,1,0),.139,.009,40)
part('A80_Fan',(0,-1.856,.422))
disc(trim,(0,-1.856,.422),(0,1,0),.042,.018,24)
disc(rim,(0,-1.879,.422),(0,1,0),.026,.009,18)
for a in angles(7):
    # Swept and pitched blades with a broader tip.
    for facing in [-1,1]:
        rows=[]
        for t in seq(5):
            r=mix(.037,.13,t)
            rows.append([V((r*cos(phi),-1.856+.013*u+.001*facing,.422+r*sin(phi)))
                for u in [-1,0,1] for phi in [a-.24*t+u*(.305-.118*t)]])
        loft(trim,rows,(0,facing,0))
for a in angles(4):
    disc(steel,(.019*cos(a),-1.89,.422+.019*sin(a)),(0,1,0),.004,.004,6)

# Bake groups by material for the GLB, preserving hinge and wheel origins.
def blender(p): return (p[0],-p[1],p[2])
collection=bpy.data.collections.new('Supra MK4')
scene.collection.children.link(collection)
nodes={}
for key,pivot in pivots.items():
    obj=bpy.data.objects.new(key,None)
    obj.empty_display_size=.07
    collection.objects.link(obj)
    obj.location=blender(pivot)
    nodes[key]=obj
    if key in ['Bonnet','A80_Engine']: obj.parent=nodes['body']
    if key=='A80_Fan': obj.parent=nodes['A80_Engine']
    if key=='A80_Engine': obj.location.z-=.052  # clear the bonnet reinforcement
for (g,m),(pts,faces,smooth) in batches.items():
    name=g+'_'+m
    data=bpy.data.meshes.new(name)
    # Reflect the longitudinal axis for Blender, so reverse winding once.
    # Body artwork is projected in rest coordinates. Place the offset on
    # the hinged part's child transform so the wrap continues across the seam.
    origin = V() if g=='Bonnet' else pivots[g]
    data.from_pydata([blender(p-origin) for p in pts],[],[f[::-1] for f in faces])
    data.validate()
    data.polygons.foreach_set('use_smooth',smooth)
    data.update()
    data.materials.append(materials[m])
    obj=bpy.data.objects.new(name,data)
    collection.objects.link(obj)
    obj.parent=nodes[g]
    obj.location=blender(origin-pivots[g])
    obj.select_set(g!='A80_Steering')
for g,obj in nodes.items(): obj.select_set(g!='A80_Steering')
def lettering(label, pos, size, m, rot, italic=0):
    font=bpy.data.curves.new('Inscription',type='FONT')
    font.body=label
    font.size=size
    font.shear=italic
    font.align_x=font.align_y='CENTER'
    font.extrude=.001
    font.resolution_u=4
    font.materials.append(materials[m])
    obj=bpy.data.objects.new('Badge_'+label,font)
    collection.objects.link(obj)
    obj.location=blender(pos)
    obj.rotation_euler=rot
    obj.parent=nodes['body']
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj
    with bpy.context.temp_override(selected_editable_objects=[obj]):
        bpy.ops.object.convert(target='MESH')
lettering('SUPRA',(0,2.363,.413),.088,black,(pi/2,0,0),.19)
lettering('Turbo',(.504,2.215,.807),.042,bright,(pi/2,0,.235),.22)
lettering('2JZ-GTE',(0,-1.327,.734),.039,white,(0,0,pi/2))
bpy.context.view_layer.objects.active.parent=nodes['A80_Engine']
bpy.context.view_layer.objects.active=nodes['body']
bpy.ops.export_scene.gltf(filepath=str(root/'src/assets/cars/supra.glb'),export_format='GLB',
    use_selection=True,export_animations=False,export_yup=True,export_tangents=False,export_cameras=False)
bpy.ops.object.select_all(action='DESELECT')
hood=nodes['Bonnet']
hood.rotation_euler.x=0
hood.keyframe_insert('rotation_euler',frame=1)
hood.rotation_euler.x=1.14
hood.keyframe_insert('rotation_euler',frame=54)
scene.frame_start=1
scene.frame_end=80
scene.frame_set(1)
scene.timeline_markers.new('Closed',frame=1)
scene.timeline_markers.new('2JZ-GTE',frame=54)
for screen in bpy.data.screens:
    for a in screen.areas:
        if a.type=='VIEW_3D':
            view=a.spaces.active
            view.region_3d.view_distance=6.4
            view.region_3d.view_location=(0,0,.65)
            view.region_3d.view_rotation=(V((0,0,.62))-V((4,6,2.3))).to_track_quat('-Z','Y')
            view.overlay.show_overlays=False
            view.shading.type='MATERIAL'
bpy.ops.wm.save_as_mainfile(filepath=str(blend.resolve()),compress=True)
