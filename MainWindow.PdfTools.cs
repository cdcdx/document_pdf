using Avalonia.Platform.Storage;
using Desktop.Pdf;
#if PDF_PANDA
using Browser.Avalonia.I18n;
using Browser.Core.Contracts;
using Browser.Core.Utilities;
using Browser.Kernel;
namespace Browser.Avalonia;
#else
using NomadBrowser.Avalonia.I18n;
using NomadBrowser.Core.Contracts;
using NomadBrowser.Core.Utilities;
using NomadBrowser.Kernel;
namespace NomadBrowser.Avalonia;
#endif

public partial class MainWindow
{
    // True means the command was consumed, including a protected PDF refusing
    // the operation. Only an explicit NotPdf result permits the webpage path.
    private async Task<bool> RoutePdfCommandAsync(BrowserTab tab, PdfCommand command)
    {
        if (tab.Markdown is { IsActive: true } || tab.Browser is not OopKernelTransport transport ||
            !transport.Capabilities.NativePdfViewer || tab.ExtensionPartitionId != null || IsNativeExtensionPopupWindow)
            return false;

        var document = transport.Nav.DocumentGeneration;
        var navigation = transport.NavigationRequestVersion;
        bool Current() => ReferenceEquals(_active, tab) && tab.IsActive && IsVisible &&
            !tab.LifetimeCancellationToken.IsCancellationRequested && !tab.RendererCrashed &&
            transport.Nav.DocumentGeneration == document && transport.NavigationRequestVersion == navigation;
        if (!Current() || tab.IsAgentWorkTab) return true;
        PdfResult result;
        try
        {
            result = await transport.ExecutePdfCommandAsync(command, document, tab.LifetimeCancellationToken);
        }
        catch (OperationCanceledException) { return true; }
        catch (Exception error)
        {
            System.Diagnostics.Debug.WriteLine($"[pdf-command] {error.GetType().Name}");
            result = PdfResult.Denied;
        }
        if (!Current()) return true;
        if (result == PdfResult.Denied)
            ShowToast(L.T(command == PdfCommand.Print ? "print.unavailable" : "pdf.commandUnavailable"), ToastKind.Warning);
        return result != PdfResult.NotPdf;
    }

    private async Task OpenPdfToolsAsync()
    {
        if (_active is { } tab && await RoutePdfCommandAsync(tab, PdfCommand.Tools)) return;
        await OpenDesktopDocumentsAsync(pdfTools: true);
    }

    internal static string? DesktopDocumentUrl(Uri path)
        => path.IsAbsoluteUri ? DesktopFileActivation.Normalize(path.AbsoluteUri) : null;

    private async Task OpenDesktopDocumentsAsync(bool pdfTools = false)
    {
        try
        {
            var files = await StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions
            {
                Title = L.T(pdfTools ? "pdf.open" : "desktop.openFile"),
                AllowMultiple = !pdfTools,
                FileTypeFilter = [new FilePickerFileType(L.T(pdfTools ? "act.pdfType" : "desktop.documents"))
                {
                    Patterns = pdfTools ? ["*.pdf", "*.PDF"] :
                        DesktopFileActivation.DocumentExtensions.Select(extension => "*" + extension).ToArray()
                }]
            });
            foreach (var file in files)
            {
                if (!IsVisible) return;
                if (DesktopDocumentUrl(file.Path) is not { } url) continue;
                if (pdfTools && !Path.GetExtension(file.Path.LocalPath).Equals(".pdf", StringComparison.OrdinalIgnoreCase))
                    continue;
                var tab = await TryCreateTabAsync(url, activate: true);
                if (pdfTools && tab != null)
                    await ShowToolsWhenLoadedAsync(tab, file.Path);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception error) { ShowToast(L.T("desktop.openFailed", error.Message), ToastKind.Error); }
    }

    private async Task ShowToolsWhenLoadedAsync(BrowserTab tab, Uri target)
    {
        var loaded = new TaskCompletionSource<long>(TaskCreationOptions.RunContinuationsAsynchronously);
        void Observe(NavSnapshot nav)
        {
            if (!nav.IsLoading && nav.DocumentGeneration > 0 &&
                Uri.TryCreate(nav.Url, UriKind.Absolute, out var current) && target.Equals(current))
                loaded.TrySetResult(nav.NetError == 0 ? nav.DocumentGeneration : -1);
        }
        tab.Browser.NavStateChanged += Observe;
        try
        {
            Observe(tab.Browser.Nav);
            long document = await loaded.Task.WaitAsync(TimeSpan.FromSeconds(30), tab.LifetimeCancellationToken);
            if (document <= 0 || tab.Browser.Nav.DocumentGeneration != document || _active != tab) return;
            if (!await RoutePdfCommandAsync(tab, PdfCommand.Tools))
                ShowToast(L.T("pdf.commandUnavailable"), ToastKind.Warning);
        }
        catch (TimeoutException)
        {
            if (_active == tab) ShowToast(L.T("pdf.commandUnavailable"), ToastKind.Warning);
        }
        finally { tab.Browser.NavStateChanged -= Observe; }
    }
}
