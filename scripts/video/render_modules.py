"""Montage des vidéos de formation, une vidéo par module : captures + zoom progressif + textes + voix off + musique.
Usage : python3 render_modules.py <dossier de travail> [id de module ...]
Le dossier contient shots/*.png, shots/zones.json, modules.json, logo.png et, pour la voix off, voix.json.
modules.json = {"app": "...", "fichier": "...", "couleurs": {"fond": [r,g,b], "accent": [r,g,b]},
                "modules": [{"id": "01-prise-en-main", "titre": "...", "intro": "...", "scenes": [{"img": "...", "lignes": [...]}]}]}
APERCU=1 : une image par écran (cadrage + premier texte) dans out/apercu, sans vidéo.
"""
import hashlib, json, math, os, re, subprocess, sys, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

D = sys.argv[1]
CHOIX = set(sys.argv[2:])
OUT = os.path.join(D, "out"); os.makedirs(os.path.join(OUT, "clips"), exist_ok=True)
W, H, FPS, XF, SR = 1920, 1080, 25, 0.6, 44100
CFG = json.load(open(os.path.join(D, "modules.json")))
FOND, ACCENT = tuple(CFG["couleurs"]["fond"]), tuple(CFG["couleurs"]["accent"])
CREME = (246, 246, 242)
FONT = "/usr/share/fonts/opentype/inter/"
f_cap = ImageFont.truetype(FONT + "Inter-SemiBold.otf", 40)
f_chip = ImageFont.truetype(FONT + "Inter-SemiBold.otf", 26)
f_num = ImageFont.truetype(FONT + "Inter-Regular.otf", 22)
f_t0 = ImageFont.truetype(FONT + "Inter-SemiBold.otf", 34)
f_t1 = ImageFont.truetype(FONT + "InterDisplay-Bold.otf", 96)
f_t3 = ImageFont.truetype(FONT + "Inter-Regular.otf", 34)
zones = json.load(open(os.path.join(D, "shots", "zones.json")))
logo = Image.open(os.path.join(D, "logo.png")).convert("RGBA")
VOIX = json.load(open(os.path.join(D, "voix.json"))) if os.path.exists(os.path.join(D, "voix.json")) else None
DUREE_VOIX = {}


# ---------- voix off (voix neuronales Microsoft via edge-tts, cache dans out/voix) ----------
def texte_parle(t):
    t = t.replace("«", "").replace("»", "").replace("…", ".").replace("·", ",").replace("→", " puis ").replace("&", " et ")
    for a, b in sorted((VOIX or {}).get("remplacements", {}).items(), key=lambda kv: -len(kv[0])):
        t = re.sub(r"(?<![\w])" + re.escape(a) + r"(?![\w])", b, t)
    return re.sub(r"\s+", " ", t).strip()


def fichier_voix(t):
    cle = hashlib.sha1((VOIX["voix"] + "|" + texte_parle(t)).encode()).hexdigest()[:16]
    return os.path.join(OUT, "voix", cle + ".mp3")


def preparer_voix(textes):
    os.makedirs(os.path.join(OUT, "voix"), exist_ok=True)
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    for t in textes:
        f = fichier_voix(t)
        if not os.path.exists(f) or os.path.getsize(f) == 0:
            cmd = ["edge-tts", "--voice", VOIX["voix"], "--rate=" + VOIX.get("debit", "+0%"),
                   "--text", texte_parle(t), "--write-media", f]
            if proxy:
                cmd[1:1] = ["--proxy", proxy]
            for _ in range(3):
                if subprocess.run(cmd, capture_output=True).returncode == 0 and os.path.getsize(f) > 0:
                    break
            else:
                raise SystemExit(f"Voix impossible à produire : {t[:60]}")
        d = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f],
                           capture_output=True, text=True).stdout.strip()
        DUREE_VOIX[t] = float(d)


def duree_ligne(t):
    if t in DUREE_VOIX:
        return max(DUREE_VOIX[t] + 0.9, len(t) / 19 + 0.5)
    return max(4.6, len(t) / 15.5) + 0.5


# ---------- dessin ----------
def wrap(draw, text, font, largeur):
    mots, lignes, cur = text.split(), [], ""
    for m in mots:
        essai = (cur + " " + m).strip()
        if draw.textlength(essai, font=font) <= largeur:
            cur = essai
        else:
            lignes.append(cur); cur = m
    lignes.append(cur)
    return lignes


def calque(chap, num, texte):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if not texte:
        return im
    d = ImageDraw.Draw(im)
    lignes = wrap(d, texte, f_cap, 1560)
    lh = 54
    bh = 44 + 40 + lh * len(lignes)
    bx0, by1 = 120, H - 56
    by0 = by1 - bh
    ombre = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(ombre).rounded_rectangle([bx0, by0 + 8, W - bx0, by1 + 8], radius=22, fill=(0, 0, 0, 90))
    im = Image.alpha_composite(ombre.filter(ImageFilter.GaussianBlur(14)), im)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([bx0, by0, W - bx0, by1], radius=22, fill=FOND + (244,))
    d.rounded_rectangle([bx0 + 26, by0 + 26, bx0 + 34, by1 - 26], radius=4, fill=ACCENT + (255,))
    etiq = chap.upper()
    d.text((bx0 + 62, by0 + 38), etiq, font=f_chip, fill=ACCENT + (255,), anchor="lm")
    d.text((bx0 + 62 + d.textlength(etiq, font=f_chip) + 18, by0 + 38), num, font=f_num, fill=(185, 200, 196, 255), anchor="lm")
    for i, l in enumerate(lignes):
        d.text((bx0 + 62, by0 + 62 + lh * i + lh / 2), l, font=f_cap, fill=(255, 255, 255, 255), anchor="lm")
    return im


def carte(haut, titre, texte):
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.sqrt(((xx - W * 0.3) / W) ** 2 + ((yy - H * 0.2) / H) ** 2)
    px = np.array(FOND, np.float32)[None, None] * (1.25 - 0.45 * np.clip(r, 0, 1))[..., None]
    im = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8)).convert("RGBA")
    lg = logo.resize((200, int(200 * logo.height / logo.width)), Image.LANCZOS)
    im.alpha_composite(lg, (W // 2 - lg.width // 2, 170))
    d = ImageDraw.Draw(im)
    d.text((W / 2, 445), haut.upper(), font=f_t0, fill=ACCENT + (255,), anchor="mm")
    y = 545
    for l in wrap(d, titre, f_t1, 1600):
        d.text((W / 2, y), l, font=f_t1, fill=CREME + (255,), anchor="mm"); y += 112
    d.rounded_rectangle([W / 2 - 60, y - 20, W / 2 + 60, y - 14], radius=3, fill=ACCENT + (255,))
    for l in wrap(d, texte, f_t3, 1400):
        d.text((W / 2, y + 50), l, font=f_t3, fill=(214, 226, 222, 255), anchor="mm"); y += 48
    return im.convert("RGB")


def ease(u):
    u = min(1, max(0, u))
    return u * u * (3 - 2 * u)


def cadre_cible(nom):
    z = zones.get(nom)
    if not z:
        return None
    x, y, w, h = z
    h = min(h, 600)
    m = 40
    x, y, w, h = x - m, y - m, w + 2 * m, h + 2 * m
    utile = (H - 270) / H
    rw = max(w, h / utile * 16 / 9, W / 1.85)
    rh = rw * 9 / 16
    if rw > W:
        rw, rh = W, H
    cx = x + w / 2
    cy = y + h / 2 + rh * (1 - utile) / 2 - rh * 0.05
    rx = min(max(0, cx - rw / 2), W - rw)
    ry = min(max(0, cy - rh / 2), H - rh)
    return (rx, ry, rw, rh)


def encodeur(chemin):
    return subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                             "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium",
                             "-crf", "19", "-pix_fmt", "yuv420p", chemin], stdin=subprocess.PIPE)


def clip_carte(s, dur):
    cle = hashlib.sha1(json.dumps([s, dur, FOND, ACCENT]).encode()).hexdigest()[:16]
    chemin = os.path.join(OUT, "clips", f"carte-{cle}.mp4")
    if os.path.exists(chemin):
        return chemin
    base = carte(s["haut"], s["titre"], s["texte"])
    n = int(round(dur * FPS)); proc = encodeur(chemin + ".tmp.mp4")
    for k in range(n):
        sc = 1 + 0.03 * k / n
        cw, ch = W / sc, H / sc
        proc.stdin.write(base.crop((int((W - cw) / 2), int((H - ch) / 2), int((W + cw) / 2), int((H + ch) / 2))).resize((W, H), Image.BILINEAR).tobytes())
    proc.stdin.close(); proc.wait(); os.replace(chemin + ".tmp.mp4", chemin)
    return chemin


def clip_ecran(s, chap, num):
    lignes = s["lignes"]
    dur = sum(duree_ligne(t) for t in lignes) + 1.2
    src_path = os.path.join(D, "shots", s["img"] + ".png")
    cle = hashlib.sha1(json.dumps([s, chap, num, zones.get(s["img"]), [duree_ligne(t) for t in lignes], FOND, ACCENT,
                                   os.path.getmtime(src_path)]).encode()).hexdigest()[:16]
    chemin = os.path.join(OUT, "clips", f"ecran-{cle}.mp4")
    if os.path.exists(chemin):
        return chemin, dur
    src = Image.open(src_path).convert("RGB")
    k_src = src.width / W
    cible = cadre_cible(s["img"])
    calques, bornes, t0 = [], [], 0.6
    for l in lignes:
        calques.append(calque(chap, num, l)); bornes.append((t0, t0 + duree_ligne(l))); t0 += duree_ligne(l)
    n = int(round(dur * FPS)); proc = encodeur(chemin + ".tmp.mp4")
    for k in range(n):
        t = k / FPS
        if cible:
            u = ease((t - 0.8) / 2.2)
            rx, ry, rw, rh = cible
            x = rx * u; y = ry * u; w = W + (rw - W) * u; h = H + (rh - H) * u
            dz = 1 - 0.025 * max(0, t - 3) / max(1, dur - 3)
            cx, cy = x + w / 2, y + h / 2
            w, h = w * dz, h * dz
            x, y = cx - w / 2, cy - h / 2
        else:
            sc = 1 + 0.06 * t / dur
            w, h = W / sc, H / sc
            x, y = (W - w) / 2, (H - h) * 0.15
        box = tuple(int(round(v * k_src)) for v in (x, y, x + w, y + h))
        fr = src.resize((W, H), Image.BILINEAR, box=box).convert("RGBA")
        for (b0, b1), c in zip(bornes, calques):
            if b0 <= t < b1:
                a = min(1, (t - b0) / 0.3, (b1 - t) / 0.3)
                if a < 1:
                    c = c.copy(); c.putalpha(c.getchannel("A").point(lambda v: int(v * max(0, a))))
                fr.alpha_composite(c)
                break
        proc.stdin.write(fr.convert("RGB").tobytes())
    proc.stdin.close(); proc.wait(); os.replace(chemin + ".tmp.mp4", chemin)
    return chemin, dur


def musique(total, graine):
    nt = int(SR * (total + 1)); tt = np.arange(nt) / SR
    notes = {"A2": 110.0, "C3": 130.81, "E3": 164.81, "F2": 87.31, "A3": 220.0, "G2": 98.0, "B3": 246.94,
             "D3": 146.83, "G3": 196.0, "C4": 261.63, "E4": 329.63, "F3": 174.61, "D4": 293.66}
    accords = [["C3", "G3", "C4", "E4"], ["A2", "E3", "C4", "E4"], ["F2", "C3", "A3", "E4"], ["G2", "D3", "B3", "D4"]]
    audio = np.zeros(nt)
    for j in range(int(math.ceil(total / 8.0)) + 1):
        a0 = j * 8.0 - 1.5
        seg = (tt >= a0) & (tt < a0 + 11)
        ts = tt[seg] - a0
        env = (np.clip(ts / 2.5, 0, 1) * np.clip((11 - ts) / 3, 0, 1)) ** 1.5
        for nn in accords[(j + graine) % 4]:
            f = notes[nn]
            for h_, g in ((1, 1.0), (2, 0.18), (3, 0.06)):
                audio[seg] += g * env * np.sin(2 * np.pi * f * h_ * ts + j) * (1 + 0.15 * np.sin(2 * np.pi * 0.2 * ts))
    audio /= np.max(np.abs(audio))
    return audio * np.clip(tt / 3, 0, 1) * np.clip((total - tt) / 4, 0, 1) * (0.08 if VOIX else 0.16)


def ecrire_wav(chemin, a):
    with wave.open(chemin, "wb") as w_:
        w_.setnchannels(1); w_.setsampwidth(2); w_.setframerate(SR)
        w_.writeframes((np.clip(a, -1, 1) * 32767).astype(np.int16).tobytes())


# ---------- une vidéo par module ----------
def rendre_module(im, m):
    app = CFG["app"]
    titre = {"type": "carte", "haut": f"{app} · module {im + 1} / {len(CFG['modules'])}", "titre": m["titre"], "texte": m["intro"]}
    fin = {"type": "carte", "haut": app, "titre": m.get("fin_titre", "À vous de jouer"),
           "texte": m.get("fin", "Le bouton d’aide ouvre le manuel à la bonne rubrique.")}
    dit_titre = f"{app}. {m['titre']}. {m['intro']}"
    dit_fin = f"{fin['titre']}. {fin['texte']}"
    textes = [dit_titre, dit_fin] + [l for s in m["scenes"] for l in s["lignes"]]
    if VOIX:
        preparer_voix(textes)
    clips, durees, poses = [], [], []
    d_t = max(5.5, DUREE_VOIX.get(dit_titre, 0) + 2.0)
    clips.append(clip_carte(titre, d_t)); durees.append(d_t); poses.append([(0.8, dit_titre)])
    for k, s in enumerate(m["scenes"]):
        c, d_ = clip_ecran(s, m["titre"], f"{k + 1} / {len(m['scenes'])}")
        clips.append(c); durees.append(d_)
        p, t0 = [], 0.6
        for l in s["lignes"]:
            p.append((t0 + 0.25, l)); t0 += duree_ligne(l)
        poses.append(p)
    d_f = max(5.0, DUREE_VOIX.get(dit_fin, 0) + 2.0)
    clips.append(clip_carte(fin, d_f)); durees.append(d_f); poses.append([(0.8, dit_fin)])
    total = sum(durees) - XF * (len(durees) - 1)
    nt = int(SR * (total + 1))
    audio = musique(total, im)
    if VOIX:
        voix = np.zeros(nt + SR * 10); debut = 0.0
        for d_, p in zip(durees, poses):
            for t_, txt in p:
                raw = subprocess.run(["ffmpeg", "-v", "error", "-i", fichier_voix(txt), "-f", "s16le", "-ac", "1",
                                      "-ar", str(SR), "-"], capture_output=True).stdout
                a = np.frombuffer(raw, np.int16).astype(np.float64) / 32767
                k0 = int((debut + t_) * SR)
                voix[k0:k0 + len(a)] += a[: max(0, len(voix) - k0)]
            debut += d_ - XF
        audio = audio + voix[:nt] * 0.95
    wav = os.path.join(OUT, f"audio-{m['id']}.wav"); ecrire_wav(wav, audio)
    ins, filt, off, prev = [], [], 0.0, "[0:v]"
    for c in clips:
        ins += ["-i", c]
    for i in range(1, len(clips)):
        off += durees[i - 1] - XF
        filt.append(f"{prev}[{i}:v]xfade=transition=fade:duration={XF}:offset={off:.3f}[v{i}]"); prev = f"[v{i}]"
    ins += ["-i", wav]
    filt.append(f"[{len(clips)}:a]atrim=0:{total:.2f}[a]")
    final = os.path.join(D, f"{CFG['fichier']}-{m['id']}.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *ins, "-filter_complex", ";".join(filt),
                    "-map", prev, "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "21",
                    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", final], check=True)
    print(f"{final} : {total:.0f} s", flush=True)


if os.environ.get("APERCU"):
    os.makedirs(os.path.join(OUT, "apercu"), exist_ok=True)
    for m in CFG["modules"]:
        for k, s in enumerate(m["scenes"]):
            src = Image.open(os.path.join(D, "shots", s["img"] + ".png")).convert("RGB")
            kk = src.width / W
            c = cadre_cible(s["img"]) or (0, 0, W, H)
            fr = src.resize((W, H), Image.BILINEAR, box=tuple(int(v * kk) for v in (c[0], c[1], c[0] + c[2], c[1] + c[3]))).convert("RGBA")
            fr.alpha_composite(calque(m["titre"], f"{k + 1} / {len(m['scenes'])}", s["lignes"][0]))
            fr.convert("RGB").save(os.path.join(OUT, "apercu", f"{m['id']}-{k:02d}.jpg"), quality=80)
    sys.exit(0)

for im, m in enumerate(CFG["modules"]):
    if not CHOIX or m["id"] in CHOIX:
        rendre_module(im, m)
