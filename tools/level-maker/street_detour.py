#!/usr/bin/env python3
"""
Đường MÀN PHỐ vòng qua hẻm thật (anh Kha 02/12: "đường đi và món của các màn phố cũng làm lại", chọn
"Phố thật + vòng qua hẻm"). Giữ dáng phố thật, quái rẽ vào 1–2 hẻm có thật gần đó rồi quay ra phố chính.

Cách làm:
  1. Đọc dữ liệu OpenStreetMap quanh phố (docs/research/streets/hem/<id>.json, gọn từ api.openstreetmap.org/api/0.6/map).
  2. Phố chính = đường ngắn nhất trong bản đồ bám theo tuyến cũ (sai ≤ 15 m).
  3. Đường vòng = từ ngã rẽ u trên phố chính, đi hẻm (không đụng phố chính) tới ngã rẽ v xa hơn trên phố chính.
  4. Chọn 1–2 đường vòng để tuyến dài thêm ~40–70% mà các khúc đường trong khung game không sát nhau
     (cách ≥ 80 đơn vị — đủ chỗ vỉa hè + ô đặt món giữa 2 khúc).
  5. Ghi content/streets/geometry_hem/<id>.json (toạ độ thật); tools/osm_street_to_stage.py dùng thay tuyến cũ.

Chạy: python3 tools/level-maker/street_detour.py [--lay]   (--lay: đọc lại .osm đã tải → .json gọn)
"""
import heapq, json, math, os, sys
import xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HEM = os.path.join(ROOT, 'docs/research/streets/hem')
OUT = os.path.join(ROOT, 'content/streets/geometry_hem')
W, H, MARGIN = 360, 520, 30
OK_HW = {'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'pedestrian',
         'footway', 'path', 'steps', 'track', 'primary_link', 'secondary_link', 'tertiary_link', 'road'}
SEP = 80           # 2 khúc đường không kề nhau phải cách nhau ≥ SEP đơn vị (đường 40 + vỉa hè)
TARGET = (1.4, 1.8)
# soát cảnh phố 02/12: đường vòng chỉ dài thêm ~11% mà làm rối khúc đầu (2 lối vào chạy sát nhau) → giữ tuyến cũ
SKIP = {'pho_nguyen_van_troi'}


def compact(osm_path, out_path):
    """.osm (XML) → .json gọn: chỉ đường đi được (highway), toạ độ 6 số lẻ"""
    root = ET.parse(osm_path).getroot()
    nodes = {n.get('id'): (round(float(n.get('lat')), 6), round(float(n.get('lon')), 6)) for n in root.iter('node')}
    ways = []
    for w in root.iter('way'):
        tags = {t.get('k'): t.get('v') for t in w.iter('tag')}
        if tags.get('highway') not in OK_HW or tags.get('access') == 'private' or tags.get('area') == 'yes':
            continue
        ids = [nd.get('ref') for nd in w.iter('nd') if nd.get('ref') in nodes]
        if len(ids) > 1:
            ways.append({'id': w.get('id'), 'hw': tags['highway'], 'name': tags.get('name', ''), 'nodes': ids})
    used = {i for w in ways for i in w['nodes']}
    json.dump({'source': 'api.openstreetmap.org/api/0.6/map', 'attribution': '© OpenStreetMap contributors (ODbL)',
               'nodes': {i: nodes[i] for i in used}, 'ways': ways}, open(out_path, 'w', encoding='utf-8'), separators=(',', ':'))


def dist_m(a, b):
    k = 111320
    return math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * k * math.cos(math.radians(a[0])))


def seg_d(p, a, b):
    ax, ay = a; bx, by = b; px, py = p; dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / ((dx * dx + dy * dy) or 1)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def poly_d_m(p, poly):
    """khoảng cách (m) từ điểm lat/lon tới đường gấp khúc lat/lon"""
    k = 111320; c = math.cos(math.radians(p[0]))
    P = (p[1] * k * c, p[0] * k)
    Q = [(q[1] * k * c, q[0] * k) for q in poly]
    return min(seg_d(P, a, b) for a, b in zip(Q, Q[1:]))


def graph(data):
    N = {i: tuple(v) for i, v in data['nodes'].items()}
    G = {}
    for w in data['ways']:
        for a, b in zip(w['nodes'], w['nodes'][1:]):
            d = dist_m(N[a], N[b])
            G.setdefault(a, {})[b] = (d, w['hw'], w['name'])
            G.setdefault(b, {})[a] = (d, w['hw'], w['name'])
    return N, G


MAJOR = {'primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link'}


def dijkstra(G, s, allow=None, ban=frozenset(), hem=False):
    """hem=True: đường lớn (phố khác) tính gấp 3 → đường vòng ưu tiên đi hẻm"""
    D = {s: 0.0}; prev = {}
    q = [(0.0, s)]
    while q:
        d, u = heapq.heappop(q)
        if d > D.get(u, 1e18):
            continue
        for v, (w, _, _) in G.get(u, {}).items():
            if v in ban or (allow is not None and v not in allow):
                continue
            nd = d + w * (3 if hem and G[u][v][1] in MAJOR else 1)
            if nd < D.get(v, 1e18):
                D[v] = nd; prev[v] = u
                heapq.heappush(q, (nd, v))
    return D, prev


def walk(prev, s, t):
    P = [t]
    while P[-1] != s:
        P.append(prev[P[-1]])
    return P[::-1]


def nearest(N, p, cand=None):
    return min(cand if cand is not None else N, key=lambda i: dist_m(N[i], p))


def main_path(N, G, route):
    """Phố chính trong bản đồ: nối lần lượt các nút gần từng điểm tuyến cũ (≤ 15 m) bằng đoạn ngắn nhất sát tuyến
    (nối từng chặng ngắn để không đi tắt qua đường song song gần đó)"""
    near = {i for i in G if poly_d_m(N[i], route) <= 15}
    pts = []
    for p in route:
        n = nearest(N, p, near)
        if dist_m(N[n], p) <= 15 and (not pts or pts[-1] != n):
            pts.append(n)
    P = [pts[0]]
    for t in pts[1:]:
        if t in P:
            continue
        D, prev = dijkstra(G, P[-1], allow=near)
        if t not in D:
            return None
        P += walk(prev, P[-1], t)[1:]
    return P


def length(N, P):
    return sum(dist_m(N[a], N[b]) for a, b in zip(P, P[1:]))


# ——— khung game: giống tools/osm_street_to_stage.py (xoay cho vừa khung dọc, co giãn đều) ———
def to_m(pts):
    lat0 = 11.942; k = 111320
    return [((lo - 108.436) * k * math.cos(math.radians(lat0)), -(la - lat0) * k) for la, lo in pts]


def fit(routes_ll):
    allp = [p for r in routes_ll for p in to_m(r)]
    best = None
    for deg in range(0, 180, 3):
        a = math.radians(deg); c, s = math.cos(a), math.sin(a)
        rp = [(x * c - y * s, x * s + y * c) for x, y in allp]
        xs = [p[0] for p in rp]; ys = [p[1] for p in rp]
        sw, sh = max(xs) - min(xs) or 1, max(ys) - min(ys) or 1
        sc = min((W - 2 * MARGIN) / sw, (H - 2 * MARGIN) / sh)
        if not best or sc > best[0]:
            best = (sc, a, min(xs), min(ys), sw, sh)
    sc, a, mx, my, sw, sh = best
    c, s = math.cos(a), math.sin(a)
    ox = (W - sw * sc) / 2; oy = (H - sh * sc) / 2
    return [[((x * c - y * s - mx) * sc + ox, (x * s + y * c - my) * sc + oy) for x, y in to_m(r)] for r in routes_ll], sc


def min_sep(route_xy):
    """khoảng cách nhỏ nhất giữa 2 khúc đường KHÔNG kề nhau (cách nhau > 2·SEP theo chiều dài đường) trên cùng 1 tuyến"""
    segs = list(zip(route_xy, route_xy[1:]))
    arc = [0.0]
    for a, b in segs:
        arc.append(arc[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    best = 1e9
    for i, (a, b) in enumerate(segs):
        for j in range(i + 1, len(segs)):
            if arc[j] - arc[i + 1] < 2.2 * SEP:
                continue
            c, d = segs[j]
            m = min(seg_d(a, c, d), seg_d(b, c, d), seg_d(c, a, b), seg_d(d, a, b))
            best = min(best, m)
    return best


def dense(N, P, step=12):
    """nút đường → toạ độ, chèn thêm điểm (để đo khoảng cách khúc đường cho đúng)"""
    pts = []
    for a, b in zip(P, P[1:]):
        pa, pb = N[a], N[b]
        n = max(1, int(dist_m(pa, pb) // step))
        pts += [(pa[0] + (pb[0] - pa[0]) * t / n, pa[1] + (pb[1] - pa[1]) * t / n) for t in range(n)]
    pts.append(N[P[-1]])
    return pts


def simplify_ll(N, P):
    return [N[i] for i in P]


def detours(N, G, M):
    """mọi đường vòng (i, j, đường hẻm) trên phố chính M: rẽ ở M[i], quay lại ở M[j]"""
    onmain = set(M)
    junc = [k for k, u in enumerate(M) if any(v not in onmain for v in G[u])]
    out = []
    for i in junc:
        D, prev = dijkstra(G, M[i], ban=onmain - {M[i]} - {M[k] for k in junc if k > i}, hem=True)
        for j in junc:
            if j <= i or M[j] not in D:
                continue
            alt = walk(prev, M[i], M[j])
            if any(x in onmain for x in alt[1:-1]):
                continue
            base = length(N, M[i:j + 1])
            real = length(N, alt)
            gain = real - base
            major = sum(dist_m(N[a], N[b]) for a, b in zip(alt, alt[1:]) if G[a][b][1] in MAJOR) / (real or 1)
            far = max(min(dist_m(N[x], N[y]) for y in M) for x in alt)
            # hẻm thật: dài thêm ≥ 60 m, không quá 700 m, không đi xa phố chính quá 220 m, ≤ 35% đi trên phố lớn khác
            if gain > 60 and real < 700 and far < 220 and major <= 0.35:
                out.append((i, j, alt, gain))
    return out


def splice(M, chosen):
    P = []
    k = 0
    for i, j, alt, _ in sorted(chosen):
        if i < k:
            return None          # 2 đường vòng chồng lên nhau trên cùng 1 tuyến
        P += M[k:i] + alt[:-1]
        k = j
    return P + M[k:]


def names_of(G, alt):
    s = []
    for a, b in zip(alt, alt[1:]):
        n = G[a][b][2] or f"hẻm ({G[a][b][1]})"
        if not s or s[-1] != n:
            s.append(n)
    return s


def plan(sid, routes_ll):
    data = json.load(open(os.path.join(HEM, f'{sid}.json'), encoding='utf-8'))
    N, G = graph(data)
    mains = [main_path(N, G, r) for r in routes_ll]
    if not all(mains):
        print(sid, '⚠ không bám được phố chính vào bản đồ'); return None
    M = mains[0]
    base = [length(N, m) for m in mains]
    xy0, _ = fit([dense(N, m) for m in mains])
    plen = lambda xy: sum(sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(r, r[1:])) for r in xy) / len(xy)
    L0 = plen(xy0)   # độ dài trung bình các lối vào trong khung
    needs = [min(SEP, 0.9 * min_sep(r)) for r in xy0]   # tuyến gốc đã có khúc gắt thì không đòi hơn tuyến gốc
    cands = [c for m in mains for c in detours(N, G, m)]   # đường vòng trên lối vào nào cũng được
    cands.sort(key=lambda c: -c[3])
    cands = cands[:60]
    opts = [[c] for c in cands] + [[a, b] for x, a in enumerate(cands[:30]) for b in cands[x + 1:30] if not set(a[2][1:-1]) & set(b[2][1:-1])] + \
        [[a, b, c] for x, a in enumerate(cands[:14]) for y, b in enumerate(cands[x + 1:14], x + 1) for c in cands[y + 1:14]
         if all(not set(p[2][1:-1]) & set(q[2][1:-1]) for p, q in ((a, b), (a, c), (b, c)))]
    best = None
    for ch in opts:
        newm = []
        for m in mains:
            sub = [c for c in ch if c[2][0] in m and c[2][-1] in m and m.index(c[2][0]) < m.index(c[2][-1])]
            newm.append(splice(m, [(m.index(c[2][0]), m.index(c[2][-1]), c[2], c[3]) for c in sub]) if sub else m)
        if any(m is None for m in newm):
            continue
        if any(len(set(m)) != len(m) for m in newm) or newm == mains:
            continue
        ratio = length(N, newm[0]) / base[0]
        xy, sc = fit([dense(N, m) for m in newm])
        seps = [min_sep(r) for r in xy]
        if any(sp < nd for sp, nd in zip(seps, needs)):
            continue
        sep = min(seps)
        L = plen(xy)
        # điều người chơi thấy là đường dài trong KHUNG game (đường vòng làm phố rộng ra → co nhỏ lại)
        fr = L / L0
        score = -abs(fr - 1.6) * 2 + min(sep, 120) / 400 - max(0, ratio - 2.2)
        if fr >= 1.1 and (not best or score > best[0]):
            best = (score, ch, newm, ratio, L, sep)
    if not best:
        print(sid, '⚠ không tìm được đường vòng đủ thoáng'); return None
    score, ch, newm, ratio, L, sep = best
    L0 = L0
    hem = [names_of(G, c[2]) for c in ch]
    print(f"{sid}: dài ×{ratio:.2f} ({round(base[0])} → {round(length(N, newm[0]))} m), đường trong khung {L0:.0f} → {L:.0f}, "
          f"khúc gần nhất {sep:.0f} · vòng qua: {hem}")
    return {'routes': [simplify_ll(N, m) for m in newm], 'hem': hem, 'ratio': round(ratio, 2)}


def old_routes():
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    src = open(os.path.join(ROOT, 'tools/osm_street_to_stage.py'), encoding='utf-8').read()
    src = src.split('# phố do máy tự dựng tuyến')[0]
    g = {'__file__': os.path.join(ROOT, 'tools/osm_street_to_stage.py')}
    exec(compile(src, 'osm', 'exec'), g)
    R = {k: v['routes'] for k, v in g['STREETS'].items()}
    gd = os.path.join(ROOT, 'content/streets/geometry')
    for f in sorted(os.listdir(gd)):
        d = json.load(open(os.path.join(gd, f), encoding='utf-8'))
        R.setdefault(d['id'], [[tuple(p) for p in r] for r in d['routes']])
    return R


def main():
    if '--lay' in sys.argv:
        for f in sorted(os.listdir(HEM)):
            if f.endswith('.osm'):
                compact(os.path.join(HEM, f), os.path.join(HEM, f[:-4] + '.json'))
    R = old_routes()
    os.makedirs(OUT, exist_ok=True)
    only = [a for a in sys.argv[1:] if not a.startswith('--')]
    for sid, routes in R.items():
        if sid in SKIP or not os.path.exists(os.path.join(HEM, f'{sid}.json')) or (only and sid not in only):
            continue
        p = plan(sid, [[tuple(x) for x in r] for r in routes])
        if p:
            json.dump({'id': sid, **p, 'attribution': '© OpenStreetMap contributors (ODbL)'},
                      open(os.path.join(OUT, f'{sid}.json'), 'w', encoding='utf-8'), ensure_ascii=False)


if __name__ == '__main__':
    main()
