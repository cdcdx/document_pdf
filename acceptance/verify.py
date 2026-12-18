"""Check real Arupa PDF tool artifacts; run python -B verify.py [output-directory]."""
import argparse
import ctypes
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import re
from xml.etree import ElementTree
from zipfile import ZipFile
from PIL import Image, ImageChops
import pypdf
import pypdfium2 as pdf
import pypdfium2.raw as raw

ROOT = Path(__file__).resolve().parent
TYPES = {'/Highlight', '/Underline', '/StrikeOut'}


def require(condition, label):
    if not condition:
        raise ValueError(label)


def inspect_pdf(path, edited):
    data = path.read_bytes()
    require(0 < len(data) <= 100_000_000 and data.startswith(b'%PDF-'), 'PDF envelope')
    d = pdf.PdfDocument(data)
    r = pypdf.PdfReader(BytesIO(data),strict=True)
    order = [1,3,2] if edited else [1,2,3]
    angles = [0,0,270] if edited else [0,0,0]
    require(len(d)==len(r.pages)==3, 'page count')
    destination = r.get_destination_page_number(r.named_destinations['sample-footnote'])+1
    require(destination==order.index(2)+1, 'footnote name did not move with original page 2')
    stats,links = [],[]
    for i,pg in enumerate(r.pages):
        page = d[i]
        tp = page.get_textpage()
        text = tp.get_text_bounded()
        tp.close()
        require(f'Sample page {order[i]}' in text, f'wrong order at page {i+1}: {text}')
        require(pg.rotation==angles[i]==page.get_rotation(), f'wrong angle at page {i+1}')
        annots = pg.get('/Annots') or []
        require(raw.FPDFPage_GetAnnotCount(page)==len(annots), 'PDFium and pypdf annotation counts differ')
        expected = Counter({k:1 for k in TYPES}) if edited else Counter()
        if edited and i==0:
            expected['/Text'] = 1
        if order[i] in (1,2):
            expected['/Link'] = 1
        seen = Counter()
        for j,a in enumerate(annots):
            obj = a.get_object()
            kind = str(obj['/Subtype'])
            seen[kind] += 1
            handle = raw.FPDFPage_GetAnnot(page,j)
            try:
                require(raw.FPDFAnnot_GetSubtype(handle)==getattr(raw,'FPDF_ANNOT_'+kind[1:].upper()), 'subtype mismatch')
                if kind=='/Link':
                    dest = raw.FPDFLink_GetDest(d, raw.FPDFAnnot_GetLink(handle))
                    target = raw.FPDFDest_GetDestPageIndex(d,dest)+1 if dest else None
                    require(target==order.index(3-order[i])+1, f'wrong target at page {i+1}: {target}')
                    links.append([i+1,target])
                    continue
                left,bottom,right,top = obj['/Rect']
                require(right>left and top>bottom and not (int(obj.get('/F',0))&35),f'invisible {kind}')
                if kind in TYPES:
                    pts = obj.get('/QuadPoints') or []
                    require(len(pts)>0 and len(pts)%8==0 and all(math.isfinite(v) for v in pts),
                            f'missing or malformed quads for {kind}')
                    require(len(pts)==8*raw.FPDFAnnot_CountAttachmentPoints(handle), 'PDFium quad mismatch')
                    for start in range(0,len(pts),8):
                        quad=pts[start:start+8]
                        for coords in (quad[::2],quad[1::2]):
                            require(max(coords)>min(coords),f'flat {kind} on page {i+1}')
                if kind=='/Text':
                    require(obj['/Contents']=='PDF tools QA', 'comment text')
                    # The fixture has space on the left. The note should not cover its first word.
                    highlight=next(a.get_object() for a in annots if a.get_object()['/Subtype']=='/Highlight')
                    require(abs(highlight['/Rect'][0]-right-4)<0.01,'note does not clear selected text')
            finally:
                raw.FPDFPage_CloseAnnot(handle)
        require(seen==expected, f'page {i+1} expected {expected}, got {seen}')
        stats.append(dict(source_page=order[i],degrees=pg.rotation,annotations=seen))
        page.close()
    d.close()
    return dict(sha256=sha256(data).hexdigest(),pages=stats,named_target=destination,links=links)


def check_png(data, expected=None):
    with Image.open(BytesIO(data)) as png:
        require(png.format=='PNG' and png.size in ((1224,1584),(1584,1224)), 'expected letter page at 2x')
        png.verify()
    with Image.open(BytesIO(data)) as png:
        image = png.convert('RGB')
    if expected is not None:
        size=(1584,1224) if expected==3 else (1224,1584)
        require(image.size==size,f'wrong image orientation at page {expected}')
    red,green,blue = image.split()
    chroma = ImageChops.lighter(ImageChops.difference(red,green),ImageChops.difference(red,blue))
    colored = sum(chroma.histogram()[40:])
    require(colored>500,'missing colored annotations or blank PNG')
    return dict(size=list(image.size),colored_pixels=colored,pixel_hash=sha256(image.tobytes()).hexdigest())


def verify(folder,pdf_only=False,zip_pages=(1,2,3),png_page=None,source=None):
    sample = inspect_pdf(source or ROOT/'sample.pdf',False)
    result = dict(verifier_pdfium=str(pdf.PDFIUM_INFO),pypdf=pypdf.__version__,source_sha256=sample['sha256'],
                  edited=inspect_pdf(folder/'edited.pdf',True))
    if not pdf_only:
        zipped = {}
        with ZipFile(folder/'pages.zip') as archive:
            names = [f'page-{p:03}.png' for p in zip_pages]
            require(archive.namelist()==names, f'wrong PNG members: {archive.namelist()}')
            for page,name in zip(zip_pages,names):
                require(archive.getinfo(name).file_size <= 100_000_000,'oversize PNG')
                zipped[page]=check_png(archive.read(name),page)  # read validates CRC
            require(len({item['pixel_hash'] for item in zipped.values()})==len(zipped),'duplicate ZIP pages')
        single=check_png((folder/'page.png').read_bytes(),png_page)
        matches=[p for p,info in zipped.items() if info['pixel_hash']==single['pixel_hash']]
        if png_page in zipped or (png_page is None and len(zip_pages)==3):
            require(len(matches)==1 and (png_page is None or matches==[png_page]),
                    'single-page export does not match expected ZIP member')
        result.update(png=single,matched_zip_page=matches,zip=zipped)
    return result


def verify_inline(path):
    """Reopen the binary, independently of the viewer's in-memory preview."""
    reader = pypdf.PdfReader(path, strict=True)
    actual = [''.join(page.extract_text().split()) for page in reader.pages]
    require(actual == ['Samplepage1QA', 'Samplepage2', 'Samplepage3'],
            f'inline text or untouched pages changed: {actual}')
    with pdf.PdfDocument(path) as document:
        page = document[0]
        text = page.get_textpage()
        require(''.join(text.get_text_range().split()) == 'Samplepage1QA',
                'saved text not selectable')
        red, black = [], []
        for index in range(raw.FPDFPage_CountObjects(page.raw)):
            obj = raw.FPDFPage_GetObject(page.raw, index)
            if raw.FPDFPageObj_GetType(obj) != raw.FPDF_PAGEOBJ_TEXT:
                continue
            size = raw.FPDFTextObj_GetText(obj, text.raw, None, 0)
            buf = (raw.FPDF_WCHAR * (size // 2))()
            require(size and raw.FPDFTextObj_GetText(obj, text.raw, buf, size) == size,
                    'unreadable saved text object')
            value = bytes(buf).decode('utf-16le').rstrip('\0')
            rgba = [ctypes.c_uint() for _ in range(4)]
            require(raw.FPDFPageObj_GetFillColor(obj, *rgba), 'missing text color')
            color = tuple(item.value for item in rgba)
            font = raw.FPDFTextObj_GetFont(obj)
            flags = raw.FPDFFont_GetFlags(font)
            bold = (raw.FPDFFont_GetWeight(font) >= 600 or
                    (flags >= 0 and flags & 0x40000) or
                    raw.FPDFTextObj_GetTextRenderMode(obj) == raw.FPDF_TEXTRENDERMODE_FILL_STROKE)
            if color == (255, 64, 80, 255):
                require(bold and raw.FPDFFont_GetIsEmbedded(font) == 1,
                        'appended text not bold or font missing')
                red.append(value)
            else:
                require(color == (0, 0, 0, 255) and not bold, 'style leaked onto original text')
                black.append(value)
        require(''.join(red) == 'QA' and ''.join(black).strip() == 'Sample page 1',
                f'wrong formatted range: {red}, {black}')
        text.close()
        page.close()


def verify_extended(folder):
    """Read the saved document, rendered pixels, split archive and converted files independently."""
    def read_pdf(source, order):
        reader = pypdf.PdfReader(source, strict=True)
        actual = [page.extract_text().strip() for page in reader.pages]
        expected = [value if isinstance(value, str) else f'Sample page {value}' for value in order]
        require(actual == expected, f'{source}: {actual} != {expected}')
        return reader

    path = folder / 'shapes.pdf'
    reader = read_pdf(path, [1, 2, 3])
    annots = [item.get_object() for item in reader.pages[0]['/Annots']]
    types = [item['/Subtype'] for item in annots]
    require(types == ['/Square', '/Circle', '/Ink', '/Ink', '/Highlight'] + ['/Stamp'] * 4,
            f'annotation types: {types}')
    require([len(item['/InkList'][0]) for item in annots[2:4]] == [4, 10], 'line or arrow')
    require(len(annots[4]['/QuadPoints']) == 8, 'area highlight')
    require(all('/N' in item['/AP'] for item in annots[5:]), 'missing stamp appearance')
    with pdf.PdfDocument(path) as document:
        page = document[0]
        bitmap = page.render(scale=2, draw_annots=True)
        rendered = bitmap.to_pil().convert('RGB')
        bitmap.close()
        page.close()
    rendered.save(folder / 'rendered.png')
    with Image.open(folder / 'page.png') as png:
        require(png.format == 'PNG' and png.size == rendered.size == (1224, 1584), 'letter page at 2x')
        for i, item in enumerate(annots):
            x, y, u, v = item['/Rect']
            rect = tuple(round(p * 2) for p in (x, 792 - v, u, 792 - y))
            for label, raster in [('saved PDF', rendered), ('PNG export', png)]:
                region = raster.crop(rect).convert('RGB')
                require(min(pair[0] for pair in region.getextrema()) < 247,
                        f'{label}: annotation {i} {types[i]} missing')
                if i == 8:
                    color = region.getpixel((region.width // 2, region.height // 2))
                    require(max(abs(a-b) for a,b in zip(color, (26, 96, 220))) < 5,
                            f'{label}: inserted PNG color {color}')
        rect = json.loads((folder / 'crop-rect.json').read_text(encoding='utf-8'))
        expected = png.crop(rect).convert('RGB')
        with Image.open(folder / 'crop.png') as crop:
            require(crop.format == 'PNG' and crop.size == expected.size,
                    f'crop dimensions: {crop.size} != {expected.size}')
            require(abs(crop.width - 367) <= 4 and abs(crop.height - 158) <= 4,
                    f'wrong crop area: {crop.size}')
            require(expected.getextrema()[1][0] < 100, 'expected rectangle missing from crop')
            diff = ImageChops.difference(crop.convert('RGB'), expected)
            require(max(pair[1] for pair in diff.getextrema()) < 5, 'crop differs from the exported page')

    for ext, main in [('docx', 'word/document.xml'), ('xlsx', 'xl/worksheets/sheet1.xml')]:
        with ZipFile(folder / ('all.' + ext)) as archive:
            require(archive.testzip() is None and main in archive.namelist(), f'invalid {ext}')
            texts = [''.join(ElementTree.fromstring(archive.read(name)).itertext())
                     for name in archive.namelist() if name.endswith(('.xml', '.rels'))]
            joined = ''.join(''.join(texts).split())
            for i in (1, 2, 3):
                require(f'Samplepage{i}' in joined, f'{ext}: page {i} missing')
    text = (folder / 'all.txt').read_text(encoding='utf-8-sig')
    require(all(f'Sample page {i}' in text for i in (1, 2, 3)), 'incomplete TXT')
    for ext, fmt in [('png', 'PNG'), ('jpg', 'JPEG')]:
        with Image.open(folder / ('long.' + ext)) as strip:
            require(strip.format == fmt and strip.size == (612, 3 * 792), f'invalid long {fmt}')
            for top in (0, 792, 1584):
                part = strip.crop((0, top, 612, top + 792))
                require(part.convert('L').getextrema()[0] < 120, f'blank {fmt} page at {top}')
    for name, order in [('extract', [1]), ('inserted', [1, '', 2, 3]), ('removed', [1, '', 3]),
                        ('merged', [1, 4, 5, '', 3]), ('short', ['Page 7', 4, 5, '', 3]),
                        ('text', [7, 4, 5, '', 3])]:
        document = read_pdf(folder / (name + '.pdf'), order)
        require(len(document.pages[0]['/Annots']) == len(annots), f'{name}: annotations lost')
    with ZipFile(folder / 'split.zip') as archive:
        members = archive.namelist()
        require(archive.testzip() is None and len(members) == 3, 'wrong split output')
        for index, member in enumerate(members, 1):
            read_pdf(BytesIO(archive.read(member)), [index])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',nargs='?',type=Path,default=ROOT)
    parser.add_argument('--pdf-only',action='store_true')
    parser.add_argument('--png-page',type=int,choices=[1,2,3])
    parser.add_argument('--zip-pages',default='1,2,3')
    args=parser.parse_args()
    require(re.fullmatch(r'[123](,[123]){1,2}',args.zip_pages),'need two or three ZIP pages')
    result=verify(args.directory,args.pdf_only,tuple(map(int,args.zip_pages.split(','))),args.png_page)
    print(json.dumps(result,ensure_ascii=False,indent=2))
