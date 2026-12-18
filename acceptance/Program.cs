#if PANDA
using Browser.Core.Contracts;
using Browser.Kernel;
#else
using NomadBrowser.Core.Contracts;
using NomadBrowser.Kernel;
#endif
using Desktop.Pdf;
using System.Text.Json;
using System.Diagnostics;

string runtime = Path.GetFullPath(args[0]), output = Path.GetFullPath(args[2]);
Directory.CreateDirectory(output);
if (Directory.Exists(Path.Combine(output, "profile"))) throw new IOException("Requires fresh profile");
string file = Environment.GetEnvironmentVariable("PDF_URL") ?? new Uri(Path.GetFullPath(args[3])).AbsoluteUri;
bool incognito = args.Length > 4 && args[4] == "private";
bool extended = Environment.GetEnvironmentVariable("PDF_EXTENDED") == "1";
using var factory = new OopKernelTransportFactory(Path.Combine(runtime, args[1]), runtime,
    userDataRoot: Path.Combine(output, "profile"));
try
{
    bool english = Environment.GetEnvironmentVariable("PDF_EN") != null;
    factory.SetPdfUiLocale(english ? "en-US" : "zh-CN");
    using var page = (OopKernelTransport)factory.CreateView(new KernelViewOptions
    { Width = 1280, Height = 877, DeviceScaleFactor = 1, PartitionName = "main", OffTheRecord = incognito, InterceptDownloads = true, NativePdfEditing = true, NativePdfPrinting = true });
    string? checkout = null;
    string? job = null;
    int requests = 0;
    page.PermissionRequested += request =>
    {
        if (request.Kind != PermissionKind.FileChooser) return;
        var name = Interlocked.Exchange(ref checkout, null);
        Interlocked.Increment(ref requests);
        if (extended && request.FileChooserMode == KernelFileChooserMode.Open &&
            name is "external.pdf" or "image.png")
        {
            // The extended probe reads only the fixture prepared for this particular step.
            Console.WriteLine($"OPEN {name}");
            page.RespondFileChooser(request.RequestToken, [Path.Join(Path.GetDirectoryName(Path.GetFullPath(args[3])), name)]);
            return;
        }
        Console.WriteLine($"SAVE {name} {request.SuggestedFileName} {request.FileChooserMode} accepts={request.AcceptTypes}");
        var allowed = name != null && request.FileChooserMode == KernelFileChooserMode.Save &&
           (name != "clean.pdf" || request.SuggestedFileName == Path.GetFileName(args[3])) &&
           (request.SuggestedFileName?.EndsWith(Path.GetExtension(name), StringComparison.OrdinalIgnoreCase) == true);
        page.RespondFileChooser(request.RequestToken, allowed ? [Path.Combine(output, name!)] : null);
    };
    page.NativePdfPrintReady += value => Volatile.Write(ref job, value);
    await Wait(() => page.Nav.Url == "about:blank" && !page.Nav.IsLoading, "blank");
    async Task RunCmd(PdfCommand command, PdfResult expected = PdfResult.Handled, long? overrideDoc = null)
    {
        var got = await page.ExecutePdfCommandAsync(command, overrideDoc ?? page.Nav.DocumentGeneration, CancellationToken.None);
        Console.WriteLine($"COMMAND {command} {got}");
        if (got != expected) throw new Exception($"Expected {expected}");
    }
    page.Load(file);
    await Wait(() => page.Nav.Url == file && !page.Nav.IsLoading, "navigate");
    var doc = page.Nav.DocumentGeneration;
    Console.WriteLine($"LOADED {page.Nav.DocumentGeneration}");
    if (Environment.GetEnvironmentVariable("PDF_NAVIGATION") == "1")
    {
        page.SetRenderActive(true);
        page.SetFocus(true);
        for (int i = 0; i < 16; ++i)
        {
            if (i != 0)
            {
                page.Load(file);
                await Wait(() => page.Nav.Url == file && !page.Nav.IsLoading, "return to PDF");
            }
            long previous = page.Nav.DocumentGeneration;
            await RunCmd(PdfCommand.Query);
            if ((i & 1) == 0)
                await RunCmd(PdfCommand.Tools);
            // Vary the overlap with the outgoing viewer's commit. Do not
            // wait for the intermediate PDF or retry a lost destination.
            page.Load($"{file}?intermediate={i}");
            await Task.Delay(2 + 2 * i);
            string target = new Uri(new Uri(file), $"/done?round={i}").AbsoluteUri;
            page.Load(target);
            await Wait(() => page.Nav.Url == target && !page.Nav.IsLoading &&
                             page.Nav.DocumentGeneration > previous, $"target {i}");
            await RunCmd(PdfCommand.Tools, PdfResult.Denied, previous);
            await RunCmd(PdfCommand.Query, PdfResult.NotPdf);
        }
        if (requests != 0) throw new Exception("unexpected picker during navigation");
        Console.WriteLine("PASS rapid PDF navigation");
        return 0;
    }
    async Task VerifyPrint(string filename = "print.pdf")
    {
        Interlocked.Exchange(ref job, null);
        await RunCmd(PdfCommand.Print);
        await Wait(() => Volatile.Read(ref job) != null, "print callback");
        var token = Interlocked.Exchange(ref job, null) ?? throw new Exception("missing print job");
        var printed = await page.TakeNativePdfPrintAsync(token, CancellationToken.None);
        if (printed == null || !printed.AsSpan().StartsWith("%PDF-"u8)) throw new Exception("invalid print output");
        File.WriteAllBytes(Path.Combine(output, filename), printed);
        Console.WriteLine($"PRINTED {filename} {printed.Length}");
    }
    if (Environment.GetEnvironmentVariable("PDF_CLEAN") != null)
    {
        // Use the real desktop download hook and no DevTools session,
        // before the viewer has received a synthetic input gesture.
        await Task.Delay(1800);
        await RunCmd(PdfCommand.Query);
        checkout = "clean.pdf";
        await RunCmd(PdfCommand.Save);
        await Wait(() => File.Exists(Path.Combine(output, "clean.pdf")) && new FileInfo(Path.Combine(output, "clean.pdf")).Length > 1000, "clean saved PDF");
        await VerifyPrint();
        if (requests != 1) throw new Exception("expected a single PDF picker");
        Console.WriteLine("PASS clean save");
        return 0;
    }
    using (var tools = (OopKernelTransport?)await page.CreateDevToolsFrontendAsync() ?? throw new Exception("DevTools frontend not available"))
    {
        await Wait(() => tools.Nav.Url?.StartsWith("devtools://", StringComparison.Ordinal) == true &&
                         !tools.Nav.IsLoading, "frontend");
        async Task<string> Viewer(string script, bool gesture = false)
        {
            var expression = """
             (async()=>{
               const SDK=await import('./core/sdk/sdk.js');
               const tm=SDK.TargetManager.TargetManager.instance();
               const deadline=Date.now()+5000;
               let t;
               while(Date.now()<deadline){
                 t=tm.targets().find(t=>t.inspectedURL().startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'));
                 if(t)break;
                 await new Promise(r=>setTimeout(r,40));
               }
               if(!t)return 'ERR:viewer target missing';
               const result=await t.runtimeAgent().invoke_evaluate({
            """ + "expression:" + JsonSerializer.Serialize(script) + ",awaitPromise:true,returnByValue:true,userGesture:" + (gesture ? "true" : "false") + "});return result.exceptionDetails?'ERR:'+result.exceptionDetails.exception?.description:JSON.stringify(result.result?.value??result.getError()??null)})()";
            var raw = await tools.SendCdpAsync("Runtime.evaluate", JsonSerializer.Serialize(new { expression, awaitPromise = true, returnByValue = true }), 25000);
            using var response = JsonDocument.Parse(raw ?? "{}");
            if (!response.RootElement.TryGetProperty("result", out var result) || !result.TryGetProperty("value", out var val)) throw new Exception(raw);
            var msg = val.GetString()!;
            Console.WriteLine(msg);
            if (msg.StartsWith("ERR:")) throw new Exception(msg);
            return msg;
        }
        var js = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "probe.js"));
        Task<string> Step(string stage) => Viewer(js.Replace("PROBE_STAGE", stage),
            stage.StartsWith("export") || stage.StartsWith("extended-"));
        if (Environment.GetEnvironmentVariable("PDF_OVERLAP") == "1")
        {
            page.SetRenderActive(true);
            page.SetFocus(true);
            async Task Pointer(int x, int y, int dx = 0, int dy = 0)
            {
                page.SendMouse(0, x, y, 0, 0);
                await Task.Delay(60);
                page.SendMouse(1, x, y, 0, 0);
                await Task.Delay(50);
                if (dx != 0 || dy != 0)
                {
                    for (int i = 1; i <= 5; ++i)
                    {
                        page.SendMouse(0, x + dx * i / 5, y + dy * i / 5, 0, 1 << 6);
                        await Task.Delay(25);
                    }
                }
                page.SendMouse(2, x + dx, y + dy, 0, 0);
                await Task.Delay(150);
            }
            int dialogs = 0, unexpected = 0;
            page.JsDialog += dialog =>
            {
                if (dialog.Kind != JsDialogKind.BeforeUnload) Interlocked.Increment(ref unexpected);
                Interlocked.Increment(ref dialogs);
                Console.WriteLine($"DIALOG {dialog.Kind}");
                page.RespondJsDialog(dialog.DialogId, false, null);
            };
            bool nativeOnly = Environment.GetEnvironmentVariable("PDF_NATIVE_SAVE") == "1";
            if (!nativeOnly)
            {
                await Step("highlight");
                await Pointer(370, 500, 150, 30);
            }
            await Step(nativeOnly ? "native-text" : "text");
            await Pointer(420, 300);
            await Step("first");
            await Pointer(850, 430);
            if (nativeOnly)
            {
                async Task Attempt(string? path, bool dirty, bool fail = false)
                {
                    checkout = path;
                    await Step(fail ? "native-fail" : "native-start");
                    await RunCmd(PdfCommand.Save);
                    await Step(dirty ? "native-dirty" : "native-clean");
                }
                await Attempt(null, true);
                await Attempt("abort-first.pdf", true, fail: true);
                if (await page.RequestCloseAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10)) ||
                    dialogs != 1 || unexpected != 0)
                    throw new Exception("First save failure lost the pending edit");
                await Attempt("first.pdf", false);
                await Attempt("abort-repeat.pdf", false, fail: true);
                await Attempt(null, false);
                if (!await page.RequestCloseAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10)) ||
                    dialogs != 1 || unexpected != 0 || requests != 5)
                    throw new Exception("Repeated Save As blocked closing a clean document");
                Console.WriteLine("PASS native Ink2 first and repeated saves, cancellation and write failure");
                return 0;
            }
            checkout = "first.pdf";
            await Step("extended-delay");
            await Pointer(430, 380);
            using var state = JsonDocument.Parse(await Step("type-and-release"));
            bool approved = await page.RequestCloseAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10));
            Console.WriteLine($"CLOSE with later edit approved={approved} dialogs={dialogs}");
            if (approved || dialogs != 1 || unexpected != 0 || requests != 1 ||
                !state.RootElement.GetProperty("dirty").GetBoolean() ||
                !state.RootElement.GetProperty("warning").GetBoolean())
                throw new Exception("First copy incorrectly acknowledged the later edit");
            checkout = "second.pdf";
            await Step("extended-resave");
            approved = await page.RequestCloseAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10));
            if (!approved || dialogs != 1 || requests != 2)
                throw new Exception("Unexpected close or picker after saving the later edit");
            Console.WriteLine("PASS overlapping Ink2 edit, cancelled close and second copy");
            return 0;
        }
        if (Environment.GetEnvironmentVariable("PDF_LIFECYCLE") == "1")
        {
            page.SetRenderActive(true);
            page.SetFocus(true);
            await Step("ready");
            async Task ClickLink(string name)
            {
                using var coords = JsonDocument.Parse(await Step(name));
                int x = coords.RootElement.GetProperty("x").GetInt32();
                int y = coords.RootElement.GetProperty("y").GetInt32();
                page.SendMouse(0, x, y, 0, 0);
                await Task.Delay(90);
                page.SendMouse(1, x, y, 0, 0);
                await Task.Delay(55);
                page.SendMouse(2, x, y, 0, 0);
            }
            await ClickLink("inside");
            await Step("arrived");
            checkout = "original.pdf";
            await RunCmd(PdfCommand.Save);
            await Wait(() => File.Exists(Path.Combine(output, "original.pdf")), "original");
            await Step("order");
            await Step("reader");
            await VerifyPrint();
            await Step("preview");
            checkout = "menu-original.pdf";
            await Step("menu-original");
            await Wait(() => File.Exists(Path.Combine(output, "menu-original.pdf")), "menu original");
            await Step("original-unchanged");
            await Step("extended-save-cancel");
            await Wait(() => requests == 3, "cancel");
            await Step("cancelled");
            checkout = "reordered.pdf";
            await Step("extended-save");
            await Wait(() => File.Exists(Path.Combine(output, "reordered.pdf")), "copy");
            await Step("committed");
            var afterDownloads = requests;
            if (afterDownloads != 4) throw new Exception("unexpected picker count");
            await Step("link-page");
            // Click the link on its new visual sheet. Before the final current-tab
            // navigation, verify that each modified click goes to exactly one
            // browser disposition and leaves this document in place.
            string target = new Uri(new Uri(file), "/destination").AbsoluteUri;
            var routed = new System.Collections.Concurrent.ConcurrentQueue<(string Url, int Mode, long Document)>();
            int fallback = 0;
            page.NewWindowRequested += _ => Interlocked.Increment(ref fallback);
            page.NewContentsRequested += _ => Interlocked.Increment(ref fallback);
            page.PdfLinkRequested += (url, mode, id) => routed.Enqueue((url, mode, id));
            using var outside = JsonDocument.Parse(await Step("outside"));
            int x = outside.RootElement.GetProperty("x").GetInt32();
            int y = outside.RootElement.GetProperty("y").GetInt32();
            async Task OpenLink(int button, int modifiers, int expected)
            {
                page.SendMouse(0, x, y, 0, modifiers);
                await Task.Delay(100);
                page.SendMouse(1, x, y, button, modifiers);
                await Task.Delay(80);
                page.SendMouse(2, x, y, button, modifiers);
                await Wait(() => !routed.IsEmpty, $"link disposition {expected}");
                if (!routed.TryDequeue(out var result) || result != (target, expected, doc)
                    || page.Nav.Url != file)
                    throw new Exception($"Expected {expected} for {file}, got {result}, source={page.Nav.Url}");
                await Task.Delay(520);
                if (!routed.IsEmpty || fallback != 0) throw new Exception("duplicate or popup fallback");
                Console.WriteLine($"PDF link button={button} modifiers={modifiers} mode={expected}");
            }
            int command = OperatingSystem.IsMacOS() ? 8 : 2;
            await OpenLink(0, command, 4);
            await OpenLink(0, command | 1, 3);
            await OpenLink(0, 1, 6);
            await OpenLink(1, 0, 4);
            await OpenLink(1, 1, 3);
            await ClickLink("outside");
            await Wait(() => page.Nav.Url == target && !page.Nav.IsLoading, "link");
            if (!routed.IsEmpty || fallback != 0) throw new Exception("unexpected extra tab");
            await RunCmd(PdfCommand.Tools, PdfResult.Denied, doc);
            await RunCmd(PdfCommand.Query, PdfResult.NotPdf);
            if (Environment.GetEnvironmentVariable("PDF_LAN") == "1")
            {
                const string check = "document.querySelector('iframe') !== null && !window.isSecureContext && " +
                    "!window.showOpenFilePicker && !window.showSaveFilePicker && !window.__arupaPdfNavigate";
                var state = await page.SendCdpAsync("Runtime.evaluate",
                    JsonSerializer.Serialize(new { expression = check, returnByValue = true }), 5000);
                using var json = JsonDocument.Parse(state!);
                if (!json.RootElement.GetProperty("result").GetProperty("value").GetBoolean())
                    throw new Exception("insecure embedding page gained privileges");
                Console.WriteLine("PASS ordinary HTTP and embedded viewer isolation");
            }
            if (requests != afterDownloads) throw new Exception("unexpected embedded picker");
            Console.WriteLine("PASS links, original, undo, redo, thumbnails, search, print, cancel, preview, saved copy");
            return 0;
        }
        var inlineMode = Environment.GetEnvironmentVariable("PDF_INLINE");
        if (inlineMode != null)
        {
            page.SetRenderActive(true);
            page.SetFocus(true);
        }
        var initial = await Step("ready");
        if (!initial.Contains(english ? "Annotate" : "批注")) throw new Exception("unexpected viewer language");

        await RunCmd(PdfCommand.Query);
        if (inlineMode != null)
        {
            // Enter edit mode from the reader, without opening the legacy panel.
            if (inlineMode == "reopen")
            {
                await Step("extended-inline-reopen");
                if (requests != 0) throw new Exception("Unexpected picker on reopen");
                Console.WriteLine("PASS saved text reopened in fresh profile");
                return 0;
            }
            await Step("extended-inline-edit");
            await Step("extended-inline-history");
            checkout = "inline.pdf";
            await Step("extended-inline-save");
            var path = Path.Combine(output, "inline.pdf");
            await Wait(() => File.Exists(path) && new FileInfo(path).Length > 1000, "inline PDF copy");
            if (requests != 1) throw new Exception("Expected one inline save picker");
            Console.WriteLine("PASS inline text, formatting, undo, redo and save");
            return 0;
        }
        await RunCmd(PdfCommand.Tools);
        if (extended)
        {
            Task<string> Extra(string stage) => Step("extended-" + stage);
            async Task Write(string name, string stage)
            {
                int before = requests;
                checkout = name;
                await Extra(stage);
                var path = Path.Combine(output, name);
                await Wait(() => File.Exists(path) && new FileInfo(path).Length > 0, name);
                if (requests != before + 1) throw new Exception("Unexpected chooser count for " + name);
            }
            await Extra("open");
            foreach (var kind in new[] { "square", "circle", "line", "arrow", "area", "stamp",
                                         "signature", "watermark", "image", "crop" })
            {
                if (kind == "image") checkout = "image.png";
                using var points = JsonDocument.Parse(await Extra("arm-" + kind));
                if (kind == "crop")
                {
                    checkout = "crop.png";
                    File.WriteAllText(Path.Combine(output, "crop-rect.json"),
                        points.RootElement.GetProperty("rect").GetRawText());
                }
                int Read(string key) => points.RootElement.GetProperty(key).GetInt32();
                int x = Read("x"), y = Read("y"), u = Read("u"), v = Read("v");
                // Use host input so the viewer can take real pointer capture.
                page.SendMouse(0, x, y, 0, 0);
                await Task.Delay(50);
                page.SendMouse(1, x, y, 0, 0);
                await Task.Delay(40);
                for (int i = 1; i <= 4; i++)
                {
                    page.SendMouse(0, x + (u - x) * i / 4, y + (v - y) * i / 4, 0, 1 << 6);
                    await Task.Delay(20);
                }
                page.SendMouse(2, u, v, 0, 0);
                await Extra("drawn-" + kind);
            }
            await Write("shapes.pdf", "save");
            await Extra("pages");
            await Write("page.png", "export");
            await Extra("conversion");
            foreach (var ext in new[] { "docx", "xlsx", "txt" })
                await Write("all." + ext, "convert-" + ext);
            await Write("long.png", "convert-long-png");
            await Write("long.jpg", "convert-long-jpeg");
            await Extra("pages");
            await Write("extract.pdf", "extract");
            await Write("split.zip", "split");
            await Extra("insert");
            await Write("inserted.pdf", "save");
            await Extra("delete");
            await Write("removed.pdf", "save");
            checkout = "external.pdf";
            await Extra("external");
            await Write("merged.pdf", "save");
            await Extra("search");
            await Extra("text");
            await Write("short.pdf", "save");
            await Extra("equal-width");
            await Write("text.pdf", "save");
            if (requests != 17) throw new Exception("Unexpected chooser count " + requests);
            Console.WriteLine("PASS extended PDF tools");
            return 0;
        }
        if (Environment.GetEnvironmentVariable("PDF_DENIED") != null)
        {
            await Step("denied");
            if (requests != 0) throw new Exception("restricted document opened a save dialog");
            Console.WriteLine("PASS restricted");
            return 0;
        }
        await Step("open");
        await VerifyPrint();
        await Step("annotate");
        await Step("pages");
        // Cover both the open page grid and the reader with the same edits.
        if (incognito) await Step("backToReading");
        await VerifyPrint("edited-print.pdf");
        await Step("printed");
        if (requests != 0) throw new Exception("unexpected dialog");

        checkout = "edited.pdf";
        await RunCmd(PdfCommand.Save);
        await Step("saved");
        await Wait(() => File.Exists(Path.Combine(output, "edited.pdf")), "edited copy");
        if (incognito) await Step("backToPages");
        checkout = "page.png";
        await Step("exportPage");
        var includeCancel = Environment.GetEnvironmentVariable("PDF_CANCEL") != null;
        if (includeCancel)
        {
            var sentinel = new byte[] { 71, 85, 65, 82, 68 };
            File.WriteAllBytes(Path.Combine(output, "cancelled.zip"), sentinel);
            checkout = "cancelled.zip";
            await Step("exportCancel");
            string cancelled = Path.Combine(output, "cancelled.zip");
            if (!File.ReadAllBytes(cancelled).SequenceEqual(sentinel)) throw new Exception("committed partial ZIP");
            Console.WriteLine("CANCEL OK");
        }
        checkout = "pages.zip";
        await Step("exportAll");
        if (requests != (includeCancel ? 4 : 3)) throw new Exception("unexpected chooser count " + requests);
        if (!File.Exists(Path.Combine(output, "page.png")) || !File.Exists(Path.Combine(output, "pages.zip")))
            throw new Exception("images missing");
    }
    page.Load("data:text/html,<title>next</title>next");
    await Wait(() => page.Nav.DocumentGeneration > doc && !page.Nav.IsLoading, "new document");
    await RunCmd(PdfCommand.Save, PdfResult.Denied, doc);
    await RunCmd(PdfCommand.Query, PdfResult.NotPdf);
    if (requests != (Environment.GetEnvironmentVariable("PDF_CANCEL") != null ? 4 : 3)) throw new Exception("stale action");
    Console.WriteLine("PASS full PDF tools");
    return 0;
}
catch (Exception e) { Console.Error.WriteLine(e); return 1; }
finally { await factory.ShutdownAsync(); }
static async Task Wait(Func<bool> predicate, string label)
{
    var sw = Stopwatch.StartNew();
    while (sw.ElapsedMilliseconds < 18000) { if (predicate()) return; await Task.Delay(50); }
    throw new TimeoutException(label);
}
