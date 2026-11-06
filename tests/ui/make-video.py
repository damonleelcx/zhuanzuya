"""Builds the demo video from the screenshots and scenes.json written by demo.js.
   python make-video.py <shots dir> <out.mp4>
Needs Pillow and ffmpeg on PATH (or FFMPEG=...). Frames are streamed to ffmpeg, nothing large is written to disk."""
import json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SHOTS, OUT = sys.argv[1], sys.argv[2]
ASSETS = os.path.join(os.path.dirname(__file__), '..', '..', 'miniprogram', 'assets', 'agent')
FFMPEG = os.environ.get('FFMPEG', 'ffmpeg')
W, H, FPS = 1920, 1080, 24
SCENE_S, FADE_S, CARD_S = 3.6, 0.45, 4.2
FONT = r'C:\Windows\Fonts\msyh.ttc'
BOLD = r'C:\Windows\Fonts\msyhbd.ttc'
f = lambda size, bold=False: ImageFont.truetype(BOLD if bold else FONT, size)
PURPLE, YELLOW = (91, 91, 248), (255, 216, 77)
GROUP_EN = {'平台': 'Platform', '转租鸭': 'Meet the agent', '转租人': 'For listers', '找房人': 'For seekers', '问答': 'Q&A', '安全': 'Safety', '管理员': 'Admin'}

def background():
    bg = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(bg)
    for y in range(H):
        t = y / H
        d.line([(0, y), (W, y)], fill=(int(70 + 40 * t), int(68 + 30 * t), int(220 + 20 * t)))
    glow = Image.new('L', (W, H), 0)
    g = ImageDraw.Draw(glow)
    g.ellipse([-300, -300, 900, 700], fill=90)
    g.ellipse([1300, 600, 2300, 1500], fill=70)
    glow = glow.filter(ImageFilter.GaussianBlur(160))
    bg = Image.composite(Image.new('RGB', (W, H), (150, 140, 255)), bg, glow)
    return bg

def circle(img, size):
    img = img.convert('RGB').resize((size, size), Image.LANCZOS)
    m = Image.new('L', (size, size), 0)
    ImageDraw.Draw(m).ellipse([0, 0, size, size], fill=255)
    return img, m

def phone(shot_path, height=920):
    s = Image.open(shot_path).convert('RGB')
    w = int(s.width * height / s.height)
    s = s.resize((w, height), Image.LANCZOS)
    pad = 18
    frame = Image.new('RGBA', (w + pad * 2, height + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(frame)
    d.rounded_rectangle([0, 0, w + pad * 2 - 1, height + pad * 2 - 1], 56, fill=(22, 22, 30, 255))
    m = Image.new('L', (w, height), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, height - 1], 42, fill=255)
    frame.paste(s, (pad, pad), m)
    shadow = Image.new('RGBA', (frame.width + 120, frame.height + 120), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([60, 80, frame.width + 60, frame.height + 80], 56, fill=(10, 10, 40, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(28))
    shadow.alpha_composite(frame, (60, 60))
    return shadow

def wrap(text, font, width, draw):
    lines, cur = [], ''
    for ch in text:
        if draw.textlength(cur + ch, font=font) > width:
            lines.append(cur); cur = ch
        else:
            cur += ch
    if cur: lines.append(cur)
    return lines

BG = background()
DUCK, DUCK_M = circle(Image.open(os.path.join(ASSETS, 'portrait.jpg')), 84)

def brand(img):
    img.paste(DUCK, (80, 64), DUCK_M)
    d = ImageDraw.Draw(img)
    d.text((184, 70), '转租鸭', font=f(40, True), fill='white')
    d.text((186, 120), 'AI 租房助手 · Demo', font=f(22), fill=(225, 225, 255))

def scene_frame(sc, idx, total):
    img = BG.copy()
    brand(img)
    d = ImageDraw.Draw(img)
    x = 140
    group = f"{GROUP_EN.get(sc['group'], '')} · {sc['group']}"
    tw = d.textlength(group, font=f(26, True))
    d.rounded_rectangle([x, 330, x + tw + 44, 380], 25, fill=YELLOW)
    d.text((x + 22, 335), group, font=f(26, True), fill=(60, 45, 0))
    d.text((x, 410), sc['title'], font=f(78, True), fill='white')
    y = 530
    for line in wrap(sc['sub'], f(36), 780, d):
        d.text((x, y), line, font=f(36), fill=(232, 232, 255)); y += 56
    d.text((x, 950), f'{idx:02d} / {total:02d}', font=f(26, True), fill=(210, 210, 255))
    bar = 760
    d.rounded_rectangle([x + 110, 962, x + 110 + bar, 970], 4, fill=(120, 120, 220))
    d.rounded_rectangle([x + 110, 962, x + 110 + int(bar * idx / total), 970], 4, fill=YELLOW)
    return img

def card_frame(title, lines, sub=None, avatar=True):
    img = BG.copy()
    d = ImageDraw.Draw(img)
    if avatar:
        a, m = circle(Image.open(os.path.join(ASSETS, 'portrait.jpg')), 260)
        ring = Image.new('L', (284, 284), 0); ImageDraw.Draw(ring).ellipse([0, 0, 283, 283], fill=255)
        img.paste(Image.new('RGB', (284, 284), YELLOW), (W // 2 - 142, 150), ring)
        img.paste(a, (W // 2 - 130, 162), m)
    tw = d.textlength(title, font=f(96, True))
    d.text(((W - tw) / 2, 470), title, font=f(96, True), fill='white')
    y = 610
    for i, line in enumerate(lines):
        font = f(40, i == 0)
        lw = d.textlength(line, font=font)
        d.text(((W - lw) / 2, y), line, font=font, fill=(235, 235, 255)); y += 66
    if sub:
        lw = d.textlength(sub, font=f(26))
        d.text(((W - lw) / 2, 960), sub, font=f(26), fill=(200, 200, 245))
    return img

scenes = json.load(open(os.path.join(SHOTS, 'scenes.json'), encoding='utf8'))
total = len(scenes)
intro = card_frame('转租鸭', ['帮你转租，没问题鸭！', '提前退租不白亏押金 · 找房更放心 · 一个 AI 助手全搞定'], '微信小程序实机演示 · 模型：通义千问（Forge） · 数据为演示数据')
outro = card_frame('全部功能演示完毕', ['64 个意图 · 51 个工具 · 64 个技能 · 12 个代理角色',
                                      '持久任务图 · 崩溃恢复 · 人工确认 · 独立核对 · 隐私保护',
                                      '114 项测试通过 · 真机模拟器验证'], 'github.com/damonleelcx/zhuanzuya（私有）')

proc = subprocess.Popen([FFMPEG, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                         '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT], stdin=subprocess.PIPE)

def emit(img):
    proc.stdin.write(img.convert('RGB').tobytes())

def render(base, ph=None, n=0, slide=False):
    """Frame i of a scene: the phone eases in from the right and zooms gently."""
    frames = []
    for i in range(n):
        t = i / max(1, n - 1)
        img = base.copy()
        if ph is not None:
            z = 1.0 + 0.025 * t
            p = ph.resize((int(ph.width * z), int(ph.height * z)), Image.BILINEAR) if i % 2 == 0 or True else ph
            ease = min(1, i / (FPS * 0.5))
            dx = int((1 - (1 - (1 - ease) ** 3)) * 120) if slide else 0
            px = 1180 - (p.width - ph.width) // 2 + dx
            py = (H - p.height) // 2
            img.paste(p, (px, py), p)
        frames.append(img)
    return frames

def crossfade(a, b, n):
    for i in range(n):
        emit(Image.blend(a, b, (i + 1) / (n + 1)))

fade = int(FADE_S * FPS)
prev = None
sequence = [('card', intro)] + [('scene', s) for s in scenes] + [('card', outro)]
for k, (kind, item) in enumerate(sequence):
    if kind == 'card':
        frames = [item] * int(CARD_S * FPS)
    else:
        base = scene_frame(item, k, total)
        frames = render(base, phone(os.path.join(SHOTS, item['file'])), int(SCENE_S * FPS), slide=True)
    if prev is not None:
        crossfade(prev, frames[0], fade)
    for fr in frames:
        emit(fr)
    prev = frames[-1]
    print(f'{k + 1}/{len(sequence)}', flush=True)
proc.stdin.close()
proc.wait()
print('wrote', OUT)
