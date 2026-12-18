"""Run against a packaged Release, with a fresh profile and dummy PDFs."""
import argparse
from contextlib import closing
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
import os
import re
from pathlib import Path
from io import BytesIO
from ipaddress import IPv4Address
from pypdf import PdfReader
from reportlab.pdfgen import canvas
import shutil
import subprocess
import sys
import tempfile
import threading

import pypdfium2
from verify import verify, verify_extended, verify_inline

here = Path(__file__).resolve().parent
root = here.parents[1]


class Document(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if self.client_address[0] != self.server.server_address[0] or path not in self.server.documents:
            self.send_error(404)
            return
        if path == "/destination":
            self.server.visited.set()
        body = self.server.documents[path]
        self.send_response(200)
        self.send_header("Content-Type", "text/html" if path in ("/done", "/destination") else "application/pdf")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            # The navigation test deliberately interrupts PDF responses.
            pass


def verify_print(path, order):
    # Parse the print job itself, independently of the UI and the saved copy.
    with pypdfium2.PdfDocument(path) as printed:
        if len(printed) != len(order):
            raise ValueError(f"{path}: expected {len(order)} printed pages, got {len(printed)}")
        for index, expected in enumerate(order):
            with closing(printed[index]) as page, closing(page.get_textpage()) as text:
                labels = re.findall(r"Sample\s*page\s*(\d+)", text.get_text_bounded())
            if labels != [str(expected)]:
                raise ValueError(f"{path}: printed page {index + 1} expected {expected}, got {labels}")
    print(path.name, "printed order", order, "PASS", flush=True)


def check_lifecycle(address, out, build, env, dotnet, runtime, host):
    ip = str(IPv4Address(address))
    dest = out / ip
    with ThreadingHTTPServer((ip, 0), Document) as server:
        origin = f"http://{ip}:{server.server_port}"
        stream = BytesIO()
        pdf = canvas.Canvas(stream, pagesize=(612, 792), invariant=True)
        for page in (1, 2, 3):
            pdf.bookmarkPage(f"p{page}")
            pdf.addOutlineEntry(f"Sheet {page}", f"p{page}")
            pdf.setFont("Helvetica", 24)
            pdf.drawString(72, 700, f"Sample page {page}")
            if page == 1:
                pdf.linkURL(origin + "/destination", (72, 570, 290, 630))
                pdf.drawString(72, 600, "Link to webpage")
                pdf.linkRect("", "p3", Rect=(72, 470, 290, 530), thickness=0)
                pdf.drawString(72, 500, "Go to page 3")
            pdf.showPage()
        pdf.save()
        source = out / "sample.pdf"
        source.write_bytes(stream.getvalue())
        server.documents = {
            "/sample.pdf": stream.getvalue(),
            "/destination": b"<title>Arrived</title><iframe src='/sample.pdf'></iframe>",
        }
        server.visited = threading.Event()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with (out / (ip + ".log")).open("wb") as log:
                subprocess.run([str(dotnet), str(build / "Probe.dll"), str(runtime), str(host),
                                str(dest), str(source)], cwd=root,
                               env={**env, "PDF_URL": origin + "/sample.pdf", "PDF_LIFECYCLE": "1",
                                    "PDF_LAN": "0" if IPv4Address(ip).is_loopback else "1"},
                               check=True, stdout=log, stderr=subprocess.STDOUT, timeout=95)
        finally:
            server.shutdown()
        if not server.visited.is_set() or (dest / "original.pdf").read_bytes() != stream.getvalue():
            raise ValueError("external link or exact original bytes")
        if (dest / "menu-original.pdf").read_bytes() != stream.getvalue():
            raise ValueError("download menu changed the original bytes")
        pages = PdfReader(dest / "reordered.pdf").pages
        if [page.extract_text().splitlines()[0] for page in pages] != [f"Sample page {n}" for n in (2, 1, 3)]:
            raise ValueError("incorrect page order")
        verify_print(dest / "print.pdf", (2, 1, 3))
        print(ip, "links, thumbnails, undo/redo, search, outline, original/edited download menu, cancellation, preview and copy PASS", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("brand", choices=["nomad", "panda"])
    parser.add_argument("package", type=Path, help="directory containing the released browser")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--extended", action="store_true",
                       help="also exercise drawing, imports, conversion, search, replacement and inline editing")
    modes.add_argument("--inline-only", action="store_true",
                       help="only edit, save and reopen the inline text fixture")
    modes.add_argument("--overlap", action="store_true",
                       help="test overlapping Ink2 edits and native save cancellation or failure")
    parser.add_argument("--navigation", action="store_true",
                        help="also interrupt PDF navigations and check the final document and permissions")
    modes.add_argument("--lifecycle-ip", action="append", metavar="LOCAL_IP",
                       help="run link, reorder, search, print, save and preview checks on each local IPv4 address")
    args = parser.parse_args()
    app = args.package.resolve(strict=True)
    brand = "NomadBrowser" if args.brand == "nomad" else "Browser"
    dotnet = root / ".tools/dotnet" / ("dotnet.exe" if os.name == "nt" else "dotnet")
    if not dotnet.exists():
        dotnet = Path(shutil.which("dotnet") or "dotnet").resolve(strict=True)
    managed = app
    runtime = app / "arupa-desktop"
    if sys.platform == "darwin":
        bundle = next(app.glob("*.app")) / "Contents"
        managed = bundle / "MacOS"
        runtime = bundle / "Resources/arupa-mac"
        host = runtime / (brand + ".Mac.KernelHost")
    elif sys.platform == "win32":
        host = app / "arupa_kernel_host.exe"
    else:
        host = runtime / (brand + ".Linux.KernelHost")
    if not host.is_file():
        raise FileNotFoundError(host)
    (root / "out").mkdir(exist_ok=True)
    out = Path(tempfile.mkdtemp(dir=root / "out", prefix="pdf-" + args.brand + "-"))
    print("Results", out, flush=True)
    for source in ("Probe.csproj", "Program.cs"):
        shutil.copyfile(here / source, out / source)
    env = {k: v for k, v in os.environ.items() if not k.startswith("PDF_")}
    env["DOTNET_ROOT"] = str(dotnet.parent)
    subprocess.run([str(dotnet), "build", str(out / "Probe.csproj"), "-p:Brand=" + brand,
                    "-p:PackagedManagedDir=" + str(managed), "-p:UseSharedCompilation=false"],
                   cwd=root, env=env, check=True)
    build = out / "bin/Debug/net10.0"
    if args.lifecycle_ip:
        shutil.copyfile(here / "lifecycle.js", build / "probe.js")
        for ip in args.lifecycle_ip:
            check_lifecycle(ip, out, build, env, dotnet, runtime, host)
        return
    shutil.copyfile(here / ("overlap.js" if args.overlap else "probe.js"), build / "probe.js")
    subprocess.run([sys.executable, str(here / "fixture.py"), str(out)] +
                   (["--extended"] if args.extended or args.inline_only else []), check=True)
    source = out / "sample.pdf"
    originals = {source: source.read_bytes()}
    with ThreadingHTTPServer(("127.0.0.1", 0), Document) as server:
        server.documents = {"/document": originals[source], "/done": b"<title>done</title>done"}
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cases = [
            ("regular", {"PDF_CANCEL": "1"}),
            ("private", {"PDF_CANCEL": "1", "PDF_EN": "1",
                         "PDF_URL": f"http://127.0.0.1:{server.server_port}/document"}),
            ("clean", {"PDF_CLEAN": "1"}),
            ("protected", {"PDF_DENIED": "1"}),
        ]
        if args.overlap:
            cases = [("overlap", {"PDF_OVERLAP": "1"}),
                     ("native-save", {"PDF_OVERLAP": "1", "PDF_NATIVE_SAVE": "1"})]
        if args.inline_only:
            cases.clear()
        if args.extended or args.inline_only:
            originals[out / "extended.pdf"] = (out / "extended.pdf").read_bytes()
            cases.extend([("inline", {"PDF_INLINE": "edit"}),
                          ("inline-reopen", {"PDF_INLINE": "reopen", "PDF_EN": "1"})])
        if args.extended:
            for filename in ("extended.pdf", "external.pdf", "image.png"):
                originals[out / filename] = (out / filename).read_bytes()
            server.documents["/extended"] = originals[out / "extended.pdf"]
            cases.extend([
                ("extended", {"PDF_EXTENDED": "1"}),
                ("extended-private", {"PDF_EXTENDED": "1", "PDF_EN": "1",
                                      "PDF_URL": f"http://127.0.0.1:{server.server_port}/extended"}),
            ])
        if args.navigation:
            cases.append(("navigation", {"PDF_NAVIGATION": "1",
                                         "PDF_URL": f"http://127.0.0.1:{server.server_port}/document"}))
        for name, settings in cases:
            dest = out / name
            fixture = out / "restricted.pdf" if name == "protected" else source
            extended = "PDF_EXTENDED" in settings
            if extended or name == "inline":
                fixture = out / "extended.pdf"
            elif name == "inline-reopen":
                fixture = out / "inline" / "inline.pdf"
            cmd = [str(dotnet), str(build / "Probe.dll"), str(runtime), str(host), str(dest), str(fixture)]
            if name.endswith("private"):
                cmd.append("private")
            with (out / (name + ".log")).open("wb") as stream:
                subprocess.run(cmd, cwd=root, env={**env, **settings}, stdout=stream,
                               stderr=subprocess.STDOUT, check=True, timeout=120)
            if name == "native-save":
                first = PdfReader(dest / "first.pdf").pages[0]
                if "".join(first.extract_text().split()).count("InkFirst") != 1:
                    raise ValueError("first native save lost the Ink2 edit")
            elif name == "overlap":
                for filename, later in (("first.pdf", 0), ("second.pdf", 1)):
                    first = PdfReader(dest / filename).pages[0]
                    text = "".join(first.extract_text().split())
                    if text.count("InkFirst") != 1 or text.count("InkLater") != later:
                        raise ValueError(f"unexpected Ink2 revision in {filename}: {text!r}")
                    if not any(a.get_object()["/Subtype"] == "/Highlight" for a in first["/Annots"]):
                        raise ValueError(f"missing tool highlight in {filename}")
            elif name == "inline":
                verify_inline(dest / "inline.pdf")
                originals[dest / "inline.pdf"] = (dest / "inline.pdf").read_bytes()
            elif extended:
                verify_extended(dest)
            elif name in ("regular", "private"):
                verify(dest, png_page=3, source=source)
                verify_print(dest / "edited-print.pdf", (1, 3, 2))
            if name in ("regular", "private", "clean"):
                verify_print(dest / "print.pdf", (1, 2, 3))
            if name == "clean" and (dest / "clean.pdf").read_bytes() != originals[source]:
                raise ValueError("original download changed the document")
            for path, data in originals.items():
                if path.read_bytes() != data:
                    raise ValueError(f"source changed: {path.name}")
            print(name, "PASS", flush=True)
        server.shutdown()


if __name__ == "__main__":
    main()
