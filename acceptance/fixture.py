"""Generate a small, deterministic three-page PDF for the native viewer."""
from io import BytesIO
from pathlib import Path
from secrets import token_hex
import sys
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
from reportlab.pdfbase.pdfmetrics import stringWidth
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject,TextStringObject

path = Path(sys.argv[1]) / 'sample.pdf'
data = BytesIO()
c = canvas.Canvas(data, pagesize=letter, invariant=1)
c.setTitle('PDF tools QA')
for n in (1, 2, 3):
    c.bookmarkPage(f'p{n}')
    c.setFont('Helvetica', 24)
    c.drawString(72, 700, f'Sample page {n}')
    if n in (1, 2):
        # The footnote and its backlink share the text baseline; no extra rows.
        x = 72 + stringWidth(f'Sample page {n}', 'Helvetica', 24) + 8
        c.setFont('Helvetica', 12)
        c.setFillColorRGB(0, 0.24, 0.85)
        c.drawString(x, 700, '[1]' if n == 1 else '[back]')
        c.linkRect('', f'p{3-n}', Rect=(x, 697, x + 36, 713), thickness=0)
    c.showPage()
c.save()
# ReportLab produces explicit page destinations. Keep the backward link
# explicit and make the forward footnote reference a named destination.
writer = PdfWriter(clone_from=PdfReader(data))
writer.add_named_destination('sample-footnote', 1)
writer.pages[0]['/Annots'][0].get_object()[NameObject('/Dest')] = TextStringObject('sample-footnote')
writer.write(path)
protected=PdfWriter(clone_from=PdfReader(path))
protected.encrypt('',owner_password=token_hex(16),permissions_flag=0)
protected.write(path.with_name('restricted.pdf'))

if '--extended' in sys.argv:
    from PIL import Image
    # Keep the additional fixture free of link annotations so the probe can verify
    # the exact sequence of annotations created via pointer input.
    for name, pages in [('extended.pdf', (1, 2, 3)), ('external.pdf', (4, 5))]:
        c = canvas.Canvas(str(path.with_name(name)), pagesize=letter, invariant=1)
        for n in pages:
            c.setFont('Helvetica', 24)
            c.drawString(72, 700, f'Sample page {n}')
            c.showPage()
        c.save()
    Image.new('RGB', (120, 60), (26, 96, 220)).save(path.with_name('image.png'))
