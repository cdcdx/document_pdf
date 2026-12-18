using System.Runtime.InteropServices;
using Arupa;
using Desktop.Pdf;

namespace Arupa
{
    public sealed partial class ArupaWebView
    {
        [DllImport(Interop.Dll, CallingConvention = CallingConvention.Cdecl)]
        private static extern int arupa_webview_pdf_command(IntPtr view, int command);

        internal int ExecutePdfCommand(PdfCommand command) => arupa_webview_pdf_command(_handle, (int)command);
    }
}

#if PDF_PANDA
namespace Browser.KernelHost
#else
namespace NomadBrowser.KernelHost
#endif
{
    public sealed partial class OopFrameServer
    {
        // Set only by ConfigurePdfViewer on regular browser views. Previews,
        // extension partitions and DevTools never receive this grant.
        private bool _allowPdfCommands;

        private string? SuggestedSaveName(ArupaWebView view, int chooserId)
        {
            var suggestion = view.GetFileChooserSuggestedName(chooserId);
            // Chromium can omit both name and accept types for Save original.
            // Never infer the document type from a URL suffix alone.
            if (!_allowPdfCommands || !string.IsNullOrWhiteSpace(suggestion) ||
                !ArupaKernel.Supports("pdf.commands.v1") ||
                view.ExecutePdfCommand(PdfCommand.Query) != (int)PdfResult.Handled)
                return suggestion;
            return PdfProtocol.OriginalName(view.Url);
        }

        private async Task<string> PdfCommandAsync(int viewId, ArupaWebView view, string? request)
        {
            if (!PdfProtocol.TryAuthorize(request, _allowPdfCommands,
                    _nativeNavigation.GetValueOrDefault(viewId).Document, out var command))
                return "-1";

            if (!ArupaKernel.Supports("pdf.commands.v1"))
            {
                var frames = await view.SendCdpAsync("Page.getFrameTree", "{}", timeoutMs: 2500).ConfigureAwait(false);
                return PdfProtocol.LegacyFrame(frames, command) switch
                {
                    PdfResult.NotPdf => "0",
                    PdfResult.Handled => "1",
                    _ => "-1",
                };
            }

            return view.ExecutePdfCommand(command) switch
            {
                0 => "0", 1 => "1", _ => "-1",
            };
        }
    }
}
