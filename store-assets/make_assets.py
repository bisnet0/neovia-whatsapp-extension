"""Gera as imagens da ficha da Chrome Web Store a partir das capturas reais em store-assets/."""
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

PRIMARY = (195, 65, 30)
TEXT = (26, 28, 30)
MUTED = (93, 99, 105)
SURFACE = (247, 246, 244)
BORDER = (226, 222, 217)
GREEN_BUBBLE = (217, 253, 211)
CHAT_BG = (239, 234, 226)


def font(size, bold=False, light=False):
    candidates = []
    if bold:
        candidates = ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
    elif light:
        candidates = ["C:/Windows/Fonts/segoeuil.ttf", "C:/Windows/Fonts/segoeui.ttf"]
    else:
        candidates = ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    for c in candidates:
        if os.path.exists(c):
            return ImageFont.truetype(c, size)
    return ImageFont.load_default()


def rounded_mask(size, radius):
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return m


def paste_with_shadow(canvas, img, xy, radius=22, shadow_alpha=70):
    img = img.convert("RGBA")
    mask = rounded_mask(img.size, radius)
    # sombra
    pad = 40
    shadow = Image.new("RGBA", (img.size[0] + pad * 2, img.size[1] + pad * 2), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([pad, pad + 10, pad + img.size[0], pad + img.size[1] + 10], radius=radius, fill=(20, 20, 25, shadow_alpha))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    canvas.alpha_composite(shadow, (xy[0] - pad, xy[1] - pad - 6))
    canvas.paste(img, xy, mask)


def draw_bullet(draw, x, y, text, f, color=TEXT, dot=PRIMARY):
    r = 7
    draw.ellipse([x, y + 12 - r // 2, x + r * 2, y + 12 + r * 2 - r // 2], fill=dot)
    draw.text((x + 30, y), text, font=f, fill=color)
    return draw.textbbox((x + 30, y), text, font=f)[3]


def logo(height):
    lg = Image.open(os.path.join(ROOT, "assets", "logo.png")).convert("RGBA")
    w = round(lg.width * height / lg.height)
    return lg.resize((w, height), Image.LANCZOS)


def chat_mock(width=470):
    """Painel estilo WhatsApp: bolha enviada + compositor com a assinatura."""
    pad = 18
    H = 300
    img = Image.new("RGBA", (width, H), CHAT_BG + (255,))
    d = ImageDraw.Draw(img)
    f_name = font(17, bold=True)
    f_msg = font(17)
    f_small = font(12)

    # bolha enviada (verde, à direita)
    bx1, by1, bx2, by2 = width - 290, 28, width - 20, 108
    d.rounded_rectangle([bx1, by1, bx2, 124], radius=14, fill=GREEN_BUBBLE)
    d.polygon([(bx2 - 2, 28), (bx2 + 10, 28), (bx2 - 2, 42)], fill=GREEN_BUBBLE)
    d.text((bx1 + 16, by1 + 14), "Henrique Bisneto", font=f_name, fill=(17, 27, 33))
    d.text((bx1 + 16, by1 + 42), "oi tudo bem contigo", font=f_msg, fill=(17, 27, 33))
    d.text((bx2 - 44, by2 + 2), "10:42", font=f_small, fill=(102, 119, 129))

    # barra do compositor
    cy1, cy2 = H - 66, H - 18
    d.rounded_rectangle([pad, cy1, width - pad, cy2], radius=18, fill=(255, 255, 255))
    d.text((pad + 18, cy1 + 8), "*Henrique Bisneto*", font=f_msg, fill=(26, 28, 30))
    d.text((pad + 18, cy1 + 28), "oi tudo bem contigo", font=f_msg, fill=MUTED)
    # cursor piscando simulado na linha 2
    d.line([(pad + 18 + 168, cy1 + 30), (pad + 18 + 168, cy1 + 48)], fill=PRIMARY, width=2)
    # botão enviar
    d.ellipse([width - pad - 40, cy1 + 8, width - pad - 8, cy1 + 40], fill=(0, 168, 132))
    d.polygon([(width - pad - 28, cy1 + 18), (width - pad - 15, cy1 + 24), (width - pad - 28, cy1 + 30)], fill=(255, 255, 255))
    return img


def screenshot_one():
    W, H = 1280, 800
    img = Image.new("RGBA", (W, H), SURFACE + (255,))
    d = ImageDraw.Draw(img)
    # faixa de acento
    d.rectangle([0, 0, W, 10], fill=PRIMARY)

    lg = logo(58)
    img.alpha_composite(lg, (64, 58))

    d.text((64, 168), "Neovia WA", font=font(66, bold=True), fill=TEXT)
    d.text((66, 262), "Flags internas da NEOVIA para o WhatsApp Web.", font=font(26), fill=MUTED)

    y = 352
    bullets = [
        "Seu nome em toda mensagem, em negrito e com quebra de linha",
        "Funciona em qualquer conversa, nova ou com histórico",
        "O nome é digitado uma única vez e fica salvo",
        "Saiu da conversa sem digitar? Nada vira rascunho",
    ]
    bf = font(21)
    for line in bullets:
        draw_bullet(d, 66, y, line, bf)
        y += 52

    pop = Image.open(os.path.join(HERE, "raw-popup.png")).convert("RGBA")
    target_w = 430
    pop = pop.resize((target_w, round(pop.height * target_w / pop.width)), Image.LANCZOS)
    pop = ImageOps_expand(pop, 1, BORDER + (255,))
    paste_with_shadow(img, pop, (W - target_w - 84, 96), radius=22)

    img.convert("RGB").save(os.path.join(HERE, "screenshot-1-1280x800.png"), "PNG")


def screenshot_two():
    W, H = 1280, 800
    img = Image.new("RGBA", (W, H), SURFACE + (255,))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 10], fill=PRIMARY)
    img.alpha_composite(logo(44), (64, 56))

    d.text((64, 128), "Seu nome em toda mensagem", font=font(50, bold=True), fill=TEXT)
    d.text((66, 200), "Ao abrir a conversa e depois de cada envio, o campo já vem assim:", font=font(22), fill=MUTED)

    # painel de chat simulado
    chat = chat_mock(560)
    chat = ImageOps_expand(chat, 1, BORDER + (255,))
    paste_with_shadow(img, chat, (64, 300), radius=20)

    # card do modal (recorte da captura real)
    raw = Image.open(os.path.join(HERE, "raw-modal-full.png")).convert("RGBA")
    card = raw.crop((600, 228, 1400, 1133))  # 2x da área do card (400x452 CSS)
    cw = 400
    card = card.resize((cw, round(card.height * cw / card.width)), Image.LANCZOS)
    card = ImageOps_expand(card, 2, (226, 222, 217, 255))
    paste_with_shadow(img, card, (720, 250), radius=20)

    d.text((64, 636), "O WhatsApp mostra:", font=font(19, bold=True), fill=TEXT)
    d.text((64, 668), "*Henrique Bisneto* na primeira linha, o cursor já na linha de baixo.", font=font(19), fill=MUTED)
    d.text((64, 698), "Ao enviar, o nome aparece em negrito. O nome é pedido uma única vez.", font=font(19), fill=MUTED)

    img.convert("RGB").save(os.path.join(HERE, "screenshot-2-1280x800.png"), "PNG")


def promo_tile():
    W, H = 440, 280
    img = Image.new("RGBA", (W, H), SURFACE + (255,))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 8], fill=PRIMARY)
    lg = logo(34)
    img.alpha_composite(lg, (28, 34))
    d.text((28, 96), "Neovia WA", font=font(44, bold=True), fill=TEXT)
    d.text((30, 158), "Nome do colaborador em toda", font=font(19), fill=MUTED)
    d.text((30, 184), "mensagem do WhatsApp Web.", font=font(19), fill=MUTED)
    # mini switch decorativo
    d.rounded_rectangle([28, 224, 70, 246], radius=11, fill=PRIMARY)
    d.ellipse([50, 227, 66, 243], fill=(255, 255, 255))
    d.text((80, 228), "Flag pronta para ativar", font=font(15), fill=MUTED)
    img.convert("RGB").save(os.path.join(HERE, "promo-small-440x280.png"), "PNG")


def ImageOps_expand(img, px, color):
    """Adiciona uma borda de 1px (ou px) da cor informada ao redor da imagem."""
    from PIL import ImageOps

    return ImageOps.expand(img, border=px, fill=color)


if __name__ == "__main__":
    screenshot_one()
    screenshot_two()
    promo_tile()
    for name in ["screenshot-1-1280x800.png", "screenshot-2-1280x800.png", "promo-small-440x280.png"]:
        p = os.path.join(HERE, name)
        print(name, Image.open(p).size, os.path.getsize(p))
